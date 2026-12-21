/**
 * Tranzakciós foglalás, átütemezés és lemondás (docs/ARCHITECTURE.md 5. fejezet).
 * Minden út ugyanazt a `shared/` szabályt futtatja a mentés pillanatában.
 */
import type { DocumentReference, DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import {
  bookedMinutes,
  checkAssignment,
  checkEligibility,
  checkSlot,
  pickTechnician,
  type Booking,
  type JobSpec,
  type SchedTechnician,
  type SlotOptions,
} from '../../../shared/src/scheduling';
import { customerCanChange, extendedExpiry, linkExpiry } from '../../../shared/src/links';
import { formatRangeHu, localDateOf, minutes } from '../../../shared/src/time';
import type { ErrorCode } from '../../../shared/src/errors';
import { fail } from './errors';
import { addEvent, type EventActor } from './events';
import { FieldValue, appBaseUrl, capacityId, col, db, msToTs, tsToMs } from './firebase';
import { queueMail } from './mail';
import { bookingsOf, loadAreas, loadTechnicians, toSchedTechnician } from './repo';
import { hashToken, newToken } from './tokens';

export type Channel = 'dispatcher' | 'customer';

export interface BookParams {
  workOrderId: string;
  start: number;
  /** Kézi kiosztás / szervezői foglalás technikusa; ügyfélnél üres (a szabály választ). */
  technicianId?: string;
  actor: EventActor;
  channel: Channel;
  slotOptions?: Partial<SlotOptions>;
  /** Ügyféllinkes foglalásnál a nyers token (levélhez) – a hash-t a link azonosítja. */
  customerToken?: string;
  skillNames?: Record<string, string>;
  /** Munkaszervező tudatosan, megerősítés után foglalt időpontra is kiosztja (ütközés engedve). */
  allowConflict?: boolean;
  now?: number;
}
export interface BookResult {
  visitId: string;
  technicianId: string;
  technicianName: string;
  start: number;
  end: number;
  rescheduled: boolean;
  idempotent: boolean;
}

export const jobOf = (snapshot: Record<string, unknown>): JobSpec => ({
  postalCode: String(snapshot.postalCode),
  durationMinutes: Number(snapshot.durationMinutes),
  travelBufferMinutes: Number(snapshot.travelBufferMinutes),
  requiredSkillIds: (snapshot.requiredSkillIds ?? []) as string[],
});

const capRef = (techId: string, date: string) => col.capacityDays().doc(capacityId(techId, date));
const bookingDoc = (b: Booking) => ({ visitId: b.visitId, start: msToTs(b.start), end: msToTs(b.end), bufferMinutes: b.bufferMinutes });

function writeCapacity(tx: Transaction, ref: DocumentReference, techId: string, date: string, bookings: Booking[]) {
  tx.set(ref, {
    technicianId: techId,
    localDate: date,
    bookings: bookings.sort((a, b) => a.start - b.start).map(bookingDoc),
    bookedMinutes: bookedMinutes(bookings),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

export const manageUrl = (token: string) => `${appBaseUrl()}/foglalas/${token}`;

function unique(xs: string[]): string[] {
  return [...new Set(xs.filter(Boolean))];
}

export async function bookVisit(p: BookParams): Promise<BookResult> {
  const now = p.now ?? Date.now();
  return db.runTransaction(async (tx) => {
    // ---------- olvasások ----------
    const woRef = col.workOrders().doc(p.workOrderId);
    const woSnap = await tx.get(woRef);
    if (!woSnap.exists) fail('NOT_FOUND');
    const wo = woSnap.data()!;
    const activeVisitId: string | null = wo.activeVisitId ?? null;
    const isReschedule = !!activeVisitId;
    if (isReschedule ? wo.status !== 'scheduled' : wo.status !== 'unscheduled') fail('INVALID_STATE');

    let oldVisit: DocumentSnapshot | null = null;
    if (activeVisitId) {
      oldVisit = await tx.get(col.visits().doc(activeVisitId));
      const ov = oldVisit.data();
      if (!ov || ov.status !== 'scheduled') fail('INVALID_STATE');
      // Idempotencia: ugyanarra az időpontra ismételt kérés sikeres (D-22).
      if (tsToMs(ov.start) === p.start && (!p.technicianId || p.technicianId === ov.technicianId)) {
        return {
          visitId: oldVisit.id,
          technicianId: ov.technicianId,
          technicianName: ov.technicianName,
          start: tsToMs(ov.start),
          end: tsToMs(ov.end),
          rescheduled: false,
          idempotent: true,
        };
      }
      if (p.channel === 'customer' && !customerCanChange(tsToMs(ov.start), now)) fail('TOO_LATE');
    }

    const job = jobOf(wo.snapshot);
    const areas = await loadAreas(tx);
    const date = localDateOf(p.start);

    let candidates: SchedTechnician[];
    if (p.technicianId) {
      const ts = await tx.get(col.technicians().doc(p.technicianId));
      if (!ts.exists) fail('NOT_FOUND', 'A technikus nem található.');
      candidates = [toSchedTechnician(ts)];
    } else {
      candidates = (await loadTechnicians(tx)).filter((t) => checkEligibility(t, job, areas).eligible);
    }
    const capRefs = candidates.map((t) => capRef(t.id, date));
    const capSnaps = capRefs.length ? await tx.getAll(...capRefs) : [];
    const capById = new Map(capSnaps.map((s) => [s.id, s]));

    let oldCapSnap: DocumentSnapshot | undefined;
    if (oldVisit) {
      const ov = oldVisit.data()!;
      const id = capacityId(ov.technicianId, ov.localDate);
      oldCapSnap = capById.get(id) ?? (await tx.get(col.capacityDays().doc(id)));
    }
    const prevVisits = isReschedule ? null : await tx.get(col.visits().where('workOrderId', '==', p.workOrderId));
    const linkSnaps = await tx.get(col.bookingLinks().where('workOrderId', '==', p.workOrderId).where('revokedAt', '==', null));

    // ---------- döntés (újraellenőrzés) ----------
    const opts: SlotOptions = { now, excludeVisitId: activeVisitId ?? undefined, ...p.slotOptions };
    let chosen: SchedTechnician;
    if (p.technicianId) {
      const t = candidates[0];
      const check = checkAssignment(t, job, areas, p.start, bookingsOf(capById.get(capacityId(t.id, date))), opts, p.skillNames);
      const overrideConflict = !check.ok && check.code === 'CONFLICT' && p.channel === 'dispatcher' && p.allowConflict === true;
      if (!check.ok && !overrideConflict) {
        const code = (p.channel === 'customer' && check.code === 'CONFLICT' ? 'SLOT_TAKEN' : check.code) as ErrorCode;
        fail(code, check.message, { reason: check.code });
      }
      chosen = t;
    } else {
      const valid = candidates
        .map((t) => ({ t, bookings: bookingsOf(capById.get(capacityId(t.id, date))) }))
        .filter(({ t, bookings }) => checkSlot(t, job, p.start, bookings, opts).ok)
        .map(({ t, bookings }) => ({ id: t.id, displayName: t.displayName, bookedMinutes: bookedMinutes(bookings, opts.excludeVisitId), t }));
      const pick = pickTechnician(valid);
      if (!pick) fail('SLOT_TAKEN');
      chosen = pick.t;
    }

    // ---------- írások ----------
    const end = p.start + minutes(job.durationMinutes);
    const visitRef = oldVisit ? oldVisit.ref : col.visits().doc();
    const newBooking: Booking = { visitId: visitRef.id, start: p.start, end, bufferMinutes: job.travelBufferMinutes };
    const newCapId = capacityId(chosen.id, date);
    const newCapBookings = bookingsOf(capById.get(newCapId)).filter((b) => b.visitId !== visitRef.id);
    writeCapacity(tx, capRef(chosen.id, date), chosen.id, date, [...newCapBookings, newBooking]);
    if (oldVisit && oldCapSnap && oldCapSnap.id !== newCapId) {
      const ov = oldVisit.data()!;
      writeCapacity(tx, oldCapSnap.ref, ov.technicianId, ov.localDate, bookingsOf(oldCapSnap).filter((b) => b.visitId !== visitRef.id));
    }

    if (oldVisit) {
      tx.update(visitRef, {
        technicianId: chosen.id,
        technicianName: chosen.displayName,
        start: msToTs(p.start),
        end: msToTs(end),
        localDate: date,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      const previousVisits = (prevVisits?.docs ?? [])
        .map((d) => d.data())
        .filter((v) => v.status === 'completed')
        .sort((a, b) => tsToMs(a.start) - tsToMs(b.start))
        .map((v) => ({ date: v.start, technicianName: v.technicianName, workDone: v.workDone ?? '', customerNote: v.customerNote ?? '' }));
      tx.set(visitRef, {
        workOrderId: p.workOrderId,
        workOrderNumber: wo.number,
        siteId: wo.siteId,
        customerId: wo.customerId,
        postalCode: wo.snapshot.postalCode,
        technicianId: chosen.id,
        technicianName: chosen.displayName,
        start: msToTs(p.start),
        end: msToTs(end),
        travelBufferMinutes: job.travelBufferMinutes,
        localDate: date,
        status: 'scheduled',
        outcome: null,
        startedAt: null,
        finishedAt: null,
        workDone: null,
        customerNote: null,
        internalNote: null,
        followupReason: null,
        snapshot: wo.snapshot,
        previousVisits,
        createdAt: FieldValue.serverTimestamp(),
        createdBy: p.actor,
      });
    }

    // Kezelő link: ügyfélnél a meglévő meghosszabbítva, szervezőnél új (a régi visszavonva).
    let token = p.customerToken;
    let expiresAt: number;
    if (p.channel === 'customer' && p.customerToken) {
      const own = linkSnaps.docs.find((d) => d.id === hashToken(p.customerToken!));
      expiresAt = extendedExpiry(own ? tsToMs(own.data().expiresAt) : linkExpiry(now), p.start);
      if (own) tx.update(own.ref, { expiresAt: msToTs(expiresAt) });
    } else {
      for (const l of linkSnaps.docs) tx.update(l.ref, { revokedAt: FieldValue.serverTimestamp() });
      token = newToken();
      expiresAt = extendedExpiry(linkExpiry(now), p.start);
      tx.set(col.bookingLinks().doc(hashToken(token)), {
        workOrderId: p.workOrderId,
        contactEmail: wo.snapshot.contactEmail,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: msToTs(expiresAt),
        revokedAt: null,
        createdBy: p.actor,
      });
    }

    const startedIds: string[] = wo.startedTechnicianIds ?? [];
    tx.update(woRef, {
      status: 'scheduled',
      activeVisitId: visitRef.id,
      activeVisitStart: msToTs(p.start),
      activeTechnicianId: chosen.id,
      activeTechnicianName: chosen.displayName,
      accessTechnicianIds: unique([...startedIds, chosen.id]),
      visitCount: oldVisit ? (wo.visitCount ?? 1) : (wo.visitCount ?? 0) + 1,
      bookingLinkExpiresAt: msToTs(expiresAt),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const range = formatRangeHu(p.start, end);
    const oldRange = oldVisit ? formatRangeHu(tsToMs(oldVisit.data()!.start), tsToMs(oldVisit.data()!.end)) : null;
    addEvent(tx, {
      type: oldVisit ? 'VISIT_RESCHEDULED' : 'VISIT_SCHEDULED',
      message: oldVisit
        ? `Kiszállás átütemezve: ${oldRange} → ${range}, technikus: ${chosen.displayName}`
        : `Kiszállás foglalva: ${range}, technikus: ${chosen.displayName}`,
      actor: p.actor,
      workOrderId: p.workOrderId,
      siteId: wo.siteId,
      customerId: wo.customerId,
      visitId: visitRef.id,
    });
    queueMail(tx, {
      kind: oldVisit ? 'booking_rescheduled' : 'booking_confirmation',
      to: wo.snapshot.contactEmail,
      workOrderId: p.workOrderId,
      subject: oldVisit ? `Időpont módosítva – ${wo.number}` : `Időpont visszaigazolás – ${wo.number}`,
      paragraphs: [
        `Kedves ${wo.snapshot.contactName}!`,
        oldVisit
          ? `A(z) ${wo.number} számú munka időpontja módosult. Az új időpont: ${range}.`
          : `Visszaigazoljuk a(z) ${wo.number} számú munka időpontját: ${range}.`,
        'Az időpontot az alábbi linken módosíthatja vagy mondhatja le (a kezdés előtt legkésőbb 24 órával).',
      ],
      facts: [
        ['Szolgáltatás', wo.snapshot.serviceName],
        ['Helyszín', `${wo.snapshot.siteName}, ${wo.snapshot.siteAddress}`],
        ['Időpont', range],
        ...(oldRange ? ([['Korábbi időpont', oldRange]] as [string, string][]) : []),
      ],
      action: token ? { label: 'Időpont kezelése', url: manageUrl(token) } : undefined,
    });

    return {
      visitId: visitRef.id,
      technicianId: chosen.id,
      technicianName: chosen.displayName,
      start: p.start,
      end,
      rescheduled: !!oldVisit,
      idempotent: false,
    };
  });
}

export async function cancelActiveVisit(p: { workOrderId: string; actor: EventActor; channel: Channel; now?: number }): Promise<void> {
  const now = p.now ?? Date.now();
  await db.runTransaction(async (tx) => {
    const woRef = col.workOrders().doc(p.workOrderId);
    const woSnap = await tx.get(woRef);
    if (!woSnap.exists) fail('NOT_FOUND');
    const wo = woSnap.data()!;
    if (wo.status !== 'scheduled' || !wo.activeVisitId) fail('INVALID_STATE');
    const vRef = col.visits().doc(wo.activeVisitId);
    const v = (await tx.get(vRef)).data();
    if (!v || v.status !== 'scheduled') fail('INVALID_STATE');
    if (p.channel === 'customer' && !customerCanChange(tsToMs(v.start), now)) fail('TOO_LATE');
    const cRef = capRef(v.technicianId, v.localDate);
    const cap = await tx.get(cRef);

    writeCapacity(tx, cRef, v.technicianId, v.localDate, bookingsOf(cap).filter((b) => b.visitId !== vRef.id));
    tx.update(vRef, { status: 'cancelled', cancelledAt: FieldValue.serverTimestamp(), cancelledBy: p.actor, updatedAt: FieldValue.serverTimestamp() });
    tx.update(woRef, {
      status: 'unscheduled',
      activeVisitId: null,
      activeVisitStart: null,
      activeTechnicianId: null,
      activeTechnicianName: null,
      accessTechnicianIds: unique(wo.startedTechnicianIds ?? []),
      updatedAt: FieldValue.serverTimestamp(),
    });
    const range = formatRangeHu(tsToMs(v.start), tsToMs(v.end));
    addEvent(tx, {
      type: 'VISIT_CANCELLED',
      message: `Kiszállás lemondva: ${range} (${v.technicianName})`,
      actor: p.actor,
      workOrderId: p.workOrderId,
      siteId: wo.siteId,
      customerId: wo.customerId,
      visitId: vRef.id,
    });
    queueMail(tx, {
      kind: 'booking_cancelled',
      to: wo.snapshot.contactEmail,
      workOrderId: p.workOrderId,
      subject: `Időpont lemondva – ${wo.number}`,
      paragraphs: [
        `Kedves ${wo.snapshot.contactName}!`,
        `A(z) ${wo.number} számú munka ${range} időpontja le lett mondva.`,
        p.channel === 'customer'
          ? 'Ha új időpontot szeretne, a korábban kapott linken választhat.'
          : 'Munkaszervezőnk hamarosan új időpontot egyeztet Önnel.',
      ],
      facts: [
        ['Szolgáltatás', wo.snapshot.serviceName],
        ['Helyszín', `${wo.snapshot.siteName}, ${wo.snapshot.siteAddress}`],
      ],
    });
  });
}
