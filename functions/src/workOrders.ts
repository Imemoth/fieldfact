import type { Transaction } from 'firebase-admin/firestore';
import { linkExpiry } from '../../shared/src/links';
import { canPerform } from '../../shared/src/status';
import { formatDateTimeHu } from '../../shared/src/time';
import { callable, optString, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, userActor } from './lib/events';
import { FieldValue, capacityId, col, db, msToTs, tsToMs } from './lib/firebase';
import { bookedMinutes } from '../../shared/src/scheduling';
import { queueMail } from './lib/mail';
import { removeFromIndex } from './lib/listIndex';
import { manageUrl } from './lib/booking';
import { hashToken, newToken } from './lib/tokens';

export const createWorkOrder = callable<{ siteId: string; serviceId: string; contactId: string; description?: string }, { id: string; number: string }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const siteId = reqString(req.data?.siteId, 'objektum', 128);
  const serviceId = reqString(req.data?.serviceId, 'szolgáltatás', 128);
  const contactId = reqString(req.data?.contactId, 'kapcsolattartó', 128);
  const description = optString(req.data?.description, 'leírás', 4000) ?? '';
  const ref = col.workOrders().doc();
  const number = await db.runTransaction(async (tx) => {
    const [site, service, contact, counter] = await tx.getAll(
      col.sites().doc(siteId),
      col.services().doc(serviceId),
      col.contacts().doc(contactId),
      col.counters().doc('workOrders'),
    );
    if (!site.exists || !service.exists || !contact.exists) fail('NOT_FOUND', 'Az objektum, a szolgáltatás vagy a kapcsolattartó nem található.');
    const s = site.data()!;
    const sv = service.data()!;
    const c = contact.data()!;
    if (c.customerId !== s.customerId) fail('VALIDATION', 'A kapcsolattartó nem az objektum ügyfeléhez tartozik.');
    if (sv.active !== true) fail('VALIDATION', 'A szolgáltatás nem aktív.');
    const customer = await tx.get(col.customers().doc(s.customerId));
    if (!customer.exists) fail('NOT_FOUND', 'Az ügyfél nem található.');
    const year = new Date().getFullYear();
    const cur = counter.data();
    const next = cur && cur.year === year ? Number(cur.next) : 1;
    const num = `FF-${year}-${String(next).padStart(4, '0')}`;
    tx.set(counter.ref, { year, next: next + 1 });
    tx.set(ref, {
      number: num,
      status: 'unscheduled',
      customerId: s.customerId,
      siteId,
      serviceId,
      contactId,
      description,
      snapshot: {
        customerName: customer.data()!.name,
        siteName: s.name,
        siteAddress: `${s.postalCode} ${s.city}, ${s.street}`,
        postalCode: s.postalCode,
        accessNotes: s.accessNotes ?? '',
        serviceName: sv.name,
        durationMinutes: sv.durationMinutes,
        travelBufferMinutes: sv.travelBufferMinutes,
        requiredSkillIds: sv.requiredSkillIds ?? [],
        contactName: c.name,
        contactEmail: c.email,
        contactPhone: c.phone ?? '',
        description,
      },
      activeVisitId: null,
      activeVisitStart: null,
      activeTechnicianId: null,
      activeTechnicianName: null,
      accessTechnicianIds: [],
      startedTechnicianIds: [],
      visitCount: 0,
      bookingLinkExpiresAt: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid,
      createdByName: actor.name,
      completedAt: null,
    });
    addEvent(tx, {
      type: 'WORK_ORDER_CREATED',
      message: `Munkalap létrehozva: ${num} – ${sv.name}, ${s.name}; címzett: ${c.name}`,
      actor: userActor(actor),
      workOrderId: ref.id,
      siteId,
      customerId: s.customerId,
    });
    return num;
  });
  return { id: ref.id, number };
});

export const updateWorkOrder = callable<{ id: string; contactId?: string; description?: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const id = reqString(req.data?.id, 'munkalap', 128);
  await db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(id);
    const wo = (await tx.get(ref)).data();
    if (!wo) fail('NOT_FOUND');
    if (!canPerform(wo.status, 'edit')) fail('INVALID_STATE');
    const snapshot = { ...wo.snapshot };
    const patch: Record<string, unknown> = {};
    const changes: string[] = [];
    let revoke: (() => void) | null = null;
    if (req.data.contactId && req.data.contactId !== wo.contactId) {
      const c = (await tx.get(col.contacts().doc(req.data.contactId))).data();
      if (!c || c.customerId !== wo.customerId) fail('VALIDATION', 'A kapcsolattartó nem az ügyfélhez tartozik.');
      Object.assign(snapshot, { contactName: c.name, contactEmail: c.email, contactPhone: c.phone ?? '' });
      patch.contactId = req.data.contactId;
      // A korábbi címzett linkje nem maradhat érvényes (audit #1): új linket a munkaszervező küld.
      revoke = await revokeLinks(tx, id);
      patch.bookingLinkExpiresAt = null;
      changes.push(`címzett: ${wo.snapshot.contactName} → ${c.name} (a korábbi foglalási link visszavonva)`);
    }
    if (req.data.description !== undefined) {
      const d = optString(req.data.description, 'leírás', 4000) ?? '';
      if (d !== (wo.snapshot.description ?? '')) changes.push('leírás');
      snapshot.description = d;
      patch.description = d;
    }
    const visitRef = wo.activeVisitId ? col.visits().doc(wo.activeVisitId) : null;
    revoke?.();
    tx.update(ref, { ...patch, snapshot, updatedAt: FieldValue.serverTimestamp() });
    if (visitRef) tx.update(visitRef, { snapshot });
    addEvent(tx, { type: 'WORK_ORDER_UPDATED', message: `Munkalap módosítva: ${wo.number}${changes.length ? ' – ' + changes.join('; ') : ''}`, actor: userActor(actor), workOrderId: id, siteId: wo.siteId, customerId: wo.customerId });
  });
  return { ok: true };
});

async function revokeLinks(tx: Transaction, workOrderId: string) {
  const links = await tx.get(col.bookingLinks().where('workOrderId', '==', workOrderId).where('revokedAt', '==', null));
  return () => links.docs.forEach((d) => tx.update(d.ref, { revokedAt: FieldValue.serverTimestamp() }));
}

export const cancelWorkOrder = callable<{ id: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const id = reqString(req.data?.id, 'munkalap', 128);
  await db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(id);
    const wo = (await tx.get(ref)).data();
    if (!wo) fail('NOT_FOUND');
    if (!canPerform(wo.status, 'cancelWorkOrder')) fail('INVALID_STATE', 'Csak ütemezésre váró munkalap vonható vissza (előbb mondd le a kiszállást).');
    const doRevoke = await revokeLinks(tx, id);
    doRevoke();
    tx.update(ref, { status: 'cancelled', bookingLinkExpiresAt: null, updatedAt: FieldValue.serverTimestamp() });
    addEvent(tx, { type: 'WORK_ORDER_CANCELLED', message: `Munkalap visszavonva: ${wo.number}`, actor: userActor(actor), workOrderId: id, siteId: wo.siteId, customerId: wo.customerId });
  });
  return { ok: true };
});

/**
 * Munkalap végleges törlése (csak admin): a kiszállásai, foglalásai és foglalási linkjei is törlődnek.
 * Folyamatban lévő terepi munka nem törölhető. A MiniCRM-ből jött munkát a szinkron sem hozza vissza.
 */
export const deleteWorkOrder = callable<{ id: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'admin');
  const id = reqString(req.data?.id, 'munkalap', 128);
  await db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(id);
    const wo = (await tx.get(ref)).data();
    if (!wo) fail('NOT_FOUND');
    if (wo.status === 'in_progress') fail('INVALID_STATE', 'Folyamatban lévő munka nem törölhető: előbb a terepen le kell zárni.');
    const visits = await tx.get(col.visits().where('workOrderId', '==', id));
    if (visits.docs.some((v) => v.data().status === 'in_progress')) fail('INVALID_STATE', 'Folyamatban lévő kiszállás nem törölhető.');
    const links = await tx.get(col.bookingLinks().where('workOrderId', '==', id));
    const capIds = [...new Set(visits.docs.map((v) => capacityId(String(v.data().technicianId), String(v.data().localDate))))];
    const caps = capIds.length ? await tx.getAll(...capIds.map((c) => col.capacityDays().doc(c))) : [];
    const visitIds = new Set(visits.docs.map((v) => v.id));
    for (const c of caps) {
      if (!c.exists) continue;
      const raw = (c.data()!.bookings ?? []) as { visitId: string; start: FirebaseFirestore.Timestamp; end: FirebaseFirestore.Timestamp; bufferMinutes: number }[];
      const rest = raw.filter((b) => !visitIds.has(b.visitId));
      if (rest.length === raw.length) continue;
      tx.update(c.ref, {
        bookings: rest,
        bookedMinutes: bookedMinutes(rest.map((b) => ({ visitId: b.visitId, start: tsToMs(b.start), end: tsToMs(b.end), bufferMinutes: b.bufferMinutes }))),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    for (const v of visits.docs) tx.delete(v.ref);
    for (const l of links.docs) tx.delete(l.ref);
    if (wo.external?.source === 'minicrm') {
      tx.set(col.minicrmDeleted().doc(id), { projectId: String(wo.external.projectId ?? ''), number: wo.number, deletedAt: FieldValue.serverTimestamp(), deletedBy: { uid: actor.uid, name: actor.name } });
    }
    tx.delete(ref);
    addEvent(tx, { type: 'WORK_ORDER_DELETED', message: `Munkalap törölve: ${wo.number}`, actor: userActor(actor), workOrderId: id, siteId: wo.siteId, customerId: wo.customerId });
  });
  await removeFromIndex('workOrders', id);
  return { ok: true };
});

export const sendBookingLink = callable<{ workOrderId: string }, { expiresAt: number }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const id = reqString(req.data?.workOrderId, 'munkalap', 128);
  const token = newToken();
  const expiresAt = await db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(id);
    const wo = (await tx.get(ref)).data();
    if (!wo) fail('NOT_FOUND');
    if (!canPerform(wo.status, 'sendLink')) fail('INVALID_STATE');
    if (wo.external?.source === 'minicrm' || !wo.snapshot?.contactEmail) fail('VALIDATION', 'Ehhez a munkalaphoz nincs ügyfél e-mail-cím (MiniCRM-ből szinkronizálva), foglalási link nem küldhető.');
    const activeStart = wo.activeVisitStart ? wo.activeVisitStart.toMillis() : 0;
    const exp = Math.max(linkExpiry(Date.now()), activeStart);
    const doRevoke = await revokeLinks(tx, id);
    doRevoke();
    tx.set(col.bookingLinks().doc(hashToken(token)), {
      workOrderId: id,
      contactEmail: wo.snapshot.contactEmail,
      contactName: wo.snapshot.contactName,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: msToTs(exp),
      revokedAt: null,
      createdBy: { type: 'user', uid: actor.uid, name: actor.name },
    });
    tx.update(ref, { bookingLinkExpiresAt: msToTs(exp), updatedAt: FieldValue.serverTimestamp() });
    queueMail(tx, {
      kind: 'booking_link',
      to: wo.snapshot.contactEmail,
      workOrderId: id,
      subject: `Időpontfoglalás – ${wo.snapshot.serviceName} (${wo.number})`,
      paragraphs: [
        `Kedves ${wo.snapshot.contactName}!`,
        wo.status === 'scheduled'
          ? `A(z) ${wo.number} számú munka időpontját az alábbi linken tekintheti meg, módosíthatja vagy mondhatja le.`
          : `A(z) ${wo.snapshot.siteName} objektumban esedékes munkához kérjük, válasszon időpontot az alábbi linken. Csak olyan időpontokat mutatunk, amelyekre szakképzett kollégánk biztosan rendelkezésre áll.`,
        `A link ${formatDateTimeHu(exp)}-ig érvényes.`,
      ],
      facts: [
        ['Munkalap', wo.number],
        ['Szolgáltatás', `${wo.snapshot.serviceName} (kb. ${wo.snapshot.durationMinutes} perc)`],
        ['Helyszín', `${wo.snapshot.siteName}, ${wo.snapshot.siteAddress}`],
      ],
      action: { label: wo.status === 'scheduled' ? 'Időpont kezelése' : 'Időpont választása', url: manageUrl(token) },
    });
    addEvent(tx, { type: 'BOOKING_LINK_SENT', message: `Foglalási link elküldve: ${wo.snapshot.contactName} <${wo.snapshot.contactEmail}>, érvényes: ${formatDateTimeHu(exp)}-ig`, actor: userActor(actor), workOrderId: id, siteId: wo.siteId, customerId: wo.customerId });
    return exp;
  });
  return { expiresAt };
});

export const revokeBookingLinks = callable<{ workOrderId: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const id = reqString(req.data?.workOrderId, 'munkalap', 128);
  await db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(id);
    const wo = (await tx.get(ref)).data();
    if (!wo) fail('NOT_FOUND');
    const doRevoke = await revokeLinks(tx, id);
    doRevoke();
    tx.update(ref, { bookingLinkExpiresAt: null });
    addEvent(tx, { type: 'BOOKING_LINKS_REVOKED', message: 'Foglalási link visszavonva', actor: userActor(actor), workOrderId: id, siteId: wo.siteId, customerId: wo.customerId });
  });
  return { ok: true };
});
