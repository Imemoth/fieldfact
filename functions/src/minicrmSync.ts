/**
 * MiniCRM Munkalap → FieldFact szinkron (docs/MINICRM-SYNC.md).
 * Belépési pontok: ütemezett futás, kézi indítás (callable), webhook (Make.com / MiniCRM).
 * A MiniCRM-be semmit nem ír. Ügyfélnek nem megy levél a szinkronizált munkákról.
 */
import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { freshIndex, invalidatePairings, pairingsRef, refreshIndex } from './lib/listIndex';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { timingSafeEqual } from 'node:crypto';
import {
  MINICRM_STATUS_LABELS,
  MINICRM_CATEGORY_ID,
  MINICRM_SYNC_STATUS_IDS,
  inSyncScope,
  mapTodo,
  planClose,
  planUpsert,
  projectUrl,
  fieldTodoType,
  isOpenTodo,
  mapProjectWithoutTodo,
  NO_TODO_ID,
  pairingNameKey,
  type MiniCrmContact,
  type MiniCrmProject,
  type SyncedJob,
  type TechnicianRef,
  isDeletedProject,
} from '../../shared/src/minicrm';
import { normalizeSearch } from '../../shared/src/text';
import { formatRangeHu, localDateOf } from '../../shared/src/time';
import type { Booking } from '../../shared/src/scheduling';
import { bookedMinutes } from '../../shared/src/scheduling';
import { callable, optString, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, userActor, type EventActor } from './lib/events';
import { FieldValue, REGION, Timestamp, capacityId, col, db, msToTs, tsToMs } from './lib/firebase';
import { miniCrmClient, type MiniCrmApi } from './lib/minicrmClient';
import { bookingsOf } from './lib/repo';

export const minicrmActor: EventActor = { type: 'system', name: 'MiniCRM szinkron' };
const SOURCE = 'minicrm';
const LEASE_MS = 9 * 60_000;

export function minicrmConfig() {
  return {
    baseUrl: process.env.MINICRM_BASE_URL ?? 'https://r3.minicrm.hu',
    systemId: process.env.MINICRM_SYSTEM_ID ?? '',
    apiKey: process.env.MINICRM_API_KEY ?? '',
    minIntervalMs: Number(process.env.MINICRM_MIN_INTERVAL_MS ?? 1100) || 0,
    webhookToken: process.env.MINICRM_WEBHOOK_TOKEN ?? '',
    scheduleEnabled: process.env.MINICRM_SYNC_ENABLED === 'true',
    /** Netlify: a teljes futás háttérfüggvényben fut (docs/NETLIFY.md); a kézi indítás ezt hívja. */
    backgroundUrl: process.env.MINICRM_BACKGROUND_URL ?? '',
    internalToken: process.env.MINICRM_INTERNAL_TOKEN ?? '',
  };
}

export interface SyncSummary {
  created: number;
  updated: number;
  unchanged: number;
  cancelled: number;
  locked: number;
  projects: number;
  warnings: string[];
  errors: string[];
}
const emptySummary = (): SyncSummary => ({ created: 0, updated: 0, unchanged: 0, cancelled: 0, locked: 0, projects: 0, warnings: [], errors: [] });

interface Ctx {
  api: MiniCrmApi;
  techByMinicrmId: Map<string, TechnicianRef>;
  contacts: Map<string, MiniCrmContact | null>;
  summary: SyncSummary;
  baseUrl: string;
  systemId: string;
}

/** A párosítások gyorsítótára (1 olvasás a ~70 technikus-dokumentum helyett minden webhooknál). */
const PAIRINGS_TTL_MS = 60 * 60_000;
async function loadPairings(): Promise<Map<string, TechnicianRef>> {
  const cached = (await pairingsRef().get()).data();
  let rows: { minicrmUserId: string; id: string; name: string }[];
  if (cached && Date.now() - Number(cached.builtAt ?? 0) < PAIRINGS_TTL_MS && Array.isArray(cached.rows)) {
    rows = cached.rows;
  } else {
    const snap = await col.technicians().get();
    rows = snap.docs
      .filter((d) => String(d.data().minicrmUserId ?? '').trim() && d.data().active === true)
      .map((d) => ({ minicrmUserId: String(d.data().minicrmUserId).trim(), id: d.id, name: String(d.data().displayName ?? '') }));
    await pairingsRef().set({ rows, builtAt: Date.now() });
  }
  const map = new Map<string, TechnicianRef>();
  for (const r of rows) {
    const ref = { id: r.id, name: r.name };
    map.set(r.minicrmUserId, ref);
    if (ref.name) map.set(pairingNameKey(ref.name), ref);
  }
  return map;
}

async function contactOf(ctx: Ctx, contactId: string): Promise<MiniCrmContact | null> {
  if (!contactId) return null;
  if (!ctx.contacts.has(contactId)) {
    try {
      ctx.contacts.set(contactId, await ctx.api.getContact(contactId));
    } catch {
      ctx.contacts.set(contactId, null); // név nélkül is szinkronizálunk („Magánszemély/ismeretlen”)
    }
  }
  return ctx.contacts.get(contactId) ?? null;
}

/** Egy adatlap teljes szinkronja: nyitott terepi teendők → munkalapok, a többi lezárása. */
async function syncProject(ctx: Ctx, projectId: string, statusId: string, given?: MiniCrmProject): Promise<void> {
  ctx.summary.projects++;
  const existing = await col.workOrders().where('external.projectId', '==', projectId).get();
  const keep = new Set<string>();
  const inScope = inSyncScope({ CategoryId: MINICRM_CATEGORY_ID, StatusId: statusId });
  const project = inScope ? (given && given.IngatlanCime !== undefined ? given : await ctx.api.getProject(projectId)) : null;
  // A MiniCRM API a törölt adatlapokat is visszaadja (Deleted = 1): ezek nem valós munkák.
  const deleted = !!project && isDeletedProject(project);
  if (project && !deleted) {
    const todos = (await ctx.api.listOpenTodos(projectId)).filter((t) => isOpenTodo(t) && fieldTodoType(t.Type));
    const contact = await contactOf(ctx, String(project.ContactId ?? ''));
    const mapCtx = {
      contact,
      technicianFor: (id: string) => ctx.techByMinicrmId.get(id) ?? ctx.techByMinicrmId.get(pairingNameKey(id)) ?? null,
      minicrmUrl: projectUrl(ctx.baseUrl, ctx.systemId, projectId),
    };
    const jobs: SyncedJob[] = [];
    for (const listed of todos) {
      // A lista nem mindig adja az időtartamot és a numerikus felhasználó-azonosítót: részletek lekérése.
      let todo = listed;
      try {
        todo = { ...listed, ...(await ctx.api.getTodo(String(listed.Id))) };
      } catch {
        ctx.summary.warnings.push(`Teendő #${listed.Id}: részletek nem érhetők el, alapértelmezett időtartammal szinkronizálva.`);
      }
      const job = mapTodo({ ...project, Id: projectId }, todo, mapCtx);
      if (job) jobs.push(job);
    }
    // Nyitott terepi teendő nélkül is látszódjon, kiosztatlanként.
    if (!jobs.length) {
      const job = mapProjectWithoutTodo({ ...project, Id: projectId }, mapCtx);
      if (job) jobs.push(job);
    }
    for (const job of jobs) {
      keep.add(job.workOrderId);
      if (!job.technician && job.minicrmUserId) {
        ctx.summary.warnings.push(`Párosítatlan MiniCRM felhasználó #${job.minicrmUserId} (munkalap #${projectId}) – ütemezésre vár.`);
      }
      // Változatlan / zárolt munkánál a már beolvasott dokumentum elég: nincs tranzakció (olvasástakarékosság).
      const ex = existing.docs.find((d) => d.id === job.workOrderId)?.data();
      const pre = ex ? planUpsert({ status: ex.status, hash: String(ex.external?.hash ?? '') }, job) : null;
      if (pre === 'unchanged' || pre === 'locked') {
        ctx.summary[pre]++;
        continue;
      }
      const res = await upsertJob(job);
      ctx.summary[res.action === 'create' ? 'created' : res.action === 'update' ? 'updated' : res.action === 'locked' ? 'locked' : 'unchanged']++;
      ctx.summary.warnings.push(...res.warnings);
    }
  }
  for (const d of existing.docs) {
    if (keep.has(d.id)) continue;
    const r = await closeWorkOrder(d.id, deleted ? 'a MiniCRM munkalapot törölték' : inScope ? (d.id.endsWith(`_${NO_TODO_ID}`) ? 'a MiniCRM-ben terepi teendőt kapott' : 'a MiniCRM teendő lezárult') : 'a MiniCRM munkalap kikerült a „Telepítőhöz rendelve” státuszból');
    if (r === 'cancel') ctx.summary.cancelled++;
    if (r === 'locked') {
      ctx.summary.locked++;
      ctx.summary.warnings.push(`${d.data().number}: a MiniCRM-ben lezárult, de a terepen folyamatban van – nem módosítva.`);
    }
  }
}

function capRef(techId: string, date: string) {
  return col.capacityDays().doc(capacityId(techId, date));
}
function writeCap(tx: Transaction, techId: string, date: string, bookings: Booking[]) {
  tx.set(capRef(techId, date), {
    technicianId: techId,
    localDate: date,
    bookings: bookings.sort((a, b) => a.start - b.start).map((b) => ({ visitId: b.visitId, start: msToTs(b.start), end: msToTs(b.end), bufferMinutes: b.bufferMinutes })),
    bookedMinutes: bookedMinutes(bookings),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

function snapshotOf(job: SyncedJob) {
  const addr = [job.site.postalCode, job.site.city].filter(Boolean).join(' ');
  return {
    customerName: job.customer.name,
    siteName: job.site.name,
    siteAddress: [addr, job.site.street].filter(Boolean).join(', ') || 'Cím nélkül (lásd MiniCRM)',
    postalCode: job.site.postalCode,
    accessNotes: job.site.accessNotes,
    serviceName: job.service.name,
    durationMinutes: job.service.durationMinutes,
    travelBufferMinutes: 0,
    requiredSkillIds: [] as string[],
    // Személyes adat nem kerül át (felhasználói döntés): nincs kapcsolattartó.
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    description: job.description,
  };
}

export async function upsertJob(job: SyncedJob): Promise<{ action: ReturnType<typeof planUpsert>; warnings: string[] }> {
  return db.runTransaction(async (tx) => {
    const woRef = col.workOrders().doc(job.workOrderId);
    const woSnap = await tx.get(woRef);
    const wo = woSnap.data();
    // A FieldFactben (adminként) törölt munkát nem hozzuk létre újra.
    if (!wo && (await tx.get(col.minicrmDeleted().doc(job.workOrderId))).exists) return { action: 'unchanged' as const, warnings: [] };
    const action = planUpsert(wo ? { status: wo.status, hash: String(wo.external?.hash ?? '') } : null, job);
    if (action === 'unchanged' || action === 'locked') return { action, warnings: [] };
    const warnings: string[] = [];

    // ---------- olvasások ----------
    const counter = action === 'create' ? await tx.get(col.counters().doc('workOrders')) : null;
    let oldVisit: DocumentSnapshot | null = null;
    if (wo?.activeVisitId && wo.status === 'scheduled') {
      oldVisit = await tx.get(col.visits().doc(wo.activeVisitId));
      if (oldVisit.data()?.status !== 'scheduled') oldVisit = null;
    }
    const ov = oldVisit?.data();
    const oldCapId = ov ? capacityId(ov.technicianId, ov.localDate) : null;
    const newDate = job.schedule ? localDateOf(job.schedule.start) : null;
    const newCapId = job.schedule && job.technician ? capacityId(job.technician.id, newDate!) : null;
    const capIds = [...new Set([oldCapId, newCapId].filter((x): x is string => !!x))];
    const capSnaps = new Map((capIds.length ? await tx.getAll(...capIds.map((id) => col.capacityDays().doc(id))) : []).map((s) => [s.id, s]));
    const prevVisits = !oldVisit && job.schedule ? await tx.get(col.visits().where('workOrderId', '==', job.workOrderId)) : null;

    // ---------- írások ----------
    const now = FieldValue.serverTimestamp();
    tx.set(col.customers().doc(job.customer.id), { name: job.customer.name, searchText: normalizeSearch(job.customer.name), source: SOURCE, updatedAt: now }, { merge: true });
    tx.set(
      col.sites().doc(job.site.id),
      {
        customerId: job.customer.id,
        customerName: job.customer.name,
        name: job.site.name,
        postalCode: job.site.postalCode,
        city: job.site.city,
        street: job.site.street,
        accessNotes: job.site.accessNotes,
        searchText: normalizeSearch(`${job.site.name} ${job.customer.name}`),
        source: SOURCE,
        updatedAt: now,
      },
      { merge: true },
    );
    // Inaktív szolgáltatás: kézi munkalap-felvételnél nem jelenik meg választhatóként.
    tx.set(col.services().doc(job.service.id), { name: job.service.name, durationMinutes: 120, travelBufferMinutes: 0, requiredSkillIds: [], active: false, source: SOURCE }, { merge: true });

    const snapshot = snapshotOf(job);
    const external = {
      source: SOURCE,
      projectId: job.projectId,
      todoId: job.todoId,
      todoType: job.todoType.name,
      minicrmUserId: job.minicrmUserId,
      deadlineDate: job.deadlineDate,
      url: projectUrl(minicrmConfig().baseUrl, minicrmConfig().systemId, job.projectId),
      hash: job.hash,
      syncedAt: now,
    };
    const base = {
      customerId: job.customer.id,
      siteId: job.site.id,
      serviceId: job.service.id,
      contactId: null,
      description: job.description,
      snapshot,
      external,
      updatedAt: now,
    };

    let number = String(wo?.number ?? '');
    if (action === 'create') {
      const year = new Date().getFullYear();
      const cur = counter!.data();
      const next = cur && cur.year === year ? Number(cur.next) : 1;
      number = `FF-${year}-${String(next).padStart(4, '0')}`;
      tx.set(counter!.ref, { year, next: next + 1 });
    }

    const visitRef = oldVisit ? oldVisit.ref : col.visits().doc();
    let woState: Record<string, unknown>;
    let eventMsg: string;
    if (job.schedule && job.technician) {
      const t = job.technician;
      const { start, end } = job.schedule;
      const booking: Booking = { visitId: visitRef.id, start, end, bufferMinutes: 0 };
      const others = bookingsOf(capSnaps.get(newCapId!)).filter((b) => b.visitId !== visitRef.id);
      if (others.some((b) => b.start < end && start < b.end)) warnings.push(`${number}: ütközés ${t.name} naptárában (${formatRangeHu(start, end)}) – a MiniCRM szerinti időpont megtartva.`);
      writeCap(tx, t.id, newDate!, [...others, booking]);
      if (oldCapId && oldCapId !== newCapId) writeCap(tx, ov!.technicianId, ov!.localDate, bookingsOf(capSnaps.get(oldCapId)).filter((b) => b.visitId !== visitRef.id));
      if (oldVisit) {
        tx.update(visitRef, { technicianId: t.id, technicianName: t.name, start: msToTs(start), end: msToTs(end), localDate: newDate, travelBufferMinutes: 0, postalCode: job.site.postalCode, snapshot, updatedAt: now });
      } else {
        const previousVisits = (prevVisits?.docs ?? [])
          .map((d) => d.data())
          .filter((v) => v.status === 'completed')
          .sort((a, b) => tsToMs(a.start) - tsToMs(b.start))
          .map((v) => ({ date: v.start, technicianName: v.technicianName, workDone: v.workDone ?? '', customerNote: v.customerNote ?? '' }));
        tx.set(visitRef, {
          workOrderId: job.workOrderId,
          workOrderNumber: number,
          siteId: job.site.id,
          customerId: job.customer.id,
          postalCode: job.site.postalCode,
          technicianId: t.id,
          technicianName: t.name,
          start: msToTs(start),
          end: msToTs(end),
          travelBufferMinutes: 0,
          localDate: newDate,
          status: 'scheduled',
          outcome: null,
          startedAt: null,
          finishedAt: null,
          workDone: null,
          customerNote: null,
          internalNote: null,
          followupReason: null,
          snapshot,
          previousVisits,
          source: SOURCE,
          createdAt: now,
          createdBy: minicrmActor,
        });
      }
      const started: string[] = wo?.startedTechnicianIds ?? [];
      woState = {
        status: 'scheduled',
        activeVisitId: visitRef.id,
        activeVisitStart: msToTs(start),
        activeTechnicianId: t.id,
        activeTechnicianName: t.name,
        accessTechnicianIds: [...new Set([...started, t.id])],
        visitCount: oldVisit ? (wo?.visitCount ?? 1) : (wo?.visitCount ?? 0) + 1,
      };
      eventMsg = `${formatRangeHu(start, end)}, technikus: ${t.name}`;
    } else {
      if (oldVisit && ov) {
        writeCap(tx, ov.technicianId, ov.localDate, bookingsOf(capSnaps.get(oldCapId!)).filter((b) => b.visitId !== visitRef.id));
        tx.update(visitRef, { status: 'cancelled', cancelledAt: now, cancelledBy: minicrmActor, updatedAt: now });
      }
      woState = {
        status: 'unscheduled',
        activeVisitId: null,
        activeVisitStart: null,
        activeTechnicianId: null,
        activeTechnicianName: null,
        accessTechnicianIds: [...new Set((wo?.startedTechnicianIds ?? []) as string[])],
      };
      eventMsg = job.technician ? 'ütemezésre vár (a MiniCRM-ben csak határnap van)' : 'ütemezésre vár (nincs párosított telepítő)';
    }

    if (action === 'create') {
      tx.set(woRef, {
        number,
        ...base,
        ...woState,
        startedTechnicianIds: [],
        visitCount: (woState.visitCount as number | undefined) ?? 0,
        bookingLinkExpiresAt: null,
        createdAt: now,
        createdBy: 'minicrm-sync',
        createdByName: minicrmActor.name,
        completedAt: null,
        cancelledAt: null,
      });
    } else {
      tx.update(woRef, { ...base, ...woState, cancelledAt: null, cancelReason: null });
    }
    addEvent(tx, {
      type: action === 'create' ? 'MINICRM_SYNC_CREATED' : 'MINICRM_SYNC_UPDATED',
      message: `${action === 'create' ? 'Munkalap átvéve a MiniCRM-ből' : 'Munkalap frissítve a MiniCRM alapján'}: ${number} – ${job.title}; ${eventMsg}`,
      actor: minicrmActor,
      workOrderId: job.workOrderId,
      siteId: job.site.id,
      customerId: job.customer.id,
      visitId: job.schedule && job.technician ? visitRef.id : undefined,
    });
    return { action, warnings };
  });
}

export async function closeWorkOrder(workOrderId: string, reason: string): Promise<ReturnType<typeof planClose>> {
  return db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(workOrderId);
    const wo = (await tx.get(ref)).data();
    if (!wo) return 'noop';
    const action = planClose({ status: wo.status });
    if (action !== 'cancel') return action;
    let visit: DocumentSnapshot | null = null;
    if (wo.activeVisitId) visit = await tx.get(col.visits().doc(wo.activeVisitId));
    const v = visit?.data();
    const cap = v && v.status === 'scheduled' ? await tx.get(capRef(v.technicianId, v.localDate)) : null;
    const now = FieldValue.serverTimestamp();
    if (v && cap) {
      writeCap(tx, v.technicianId, v.localDate, bookingsOf(cap).filter((b) => b.visitId !== visit!.id));
      tx.update(visit!.ref, { status: 'cancelled', cancelledAt: now, cancelledBy: minicrmActor, updatedAt: now });
    }
    tx.update(ref, {
      status: 'cancelled',
      activeVisitId: null,
      activeVisitStart: null,
      activeTechnicianId: null,
      activeTechnicianName: null,
      accessTechnicianIds: [...new Set((wo.startedTechnicianIds ?? []) as string[])],
      cancelledAt: now,
      cancelReason: `MiniCRM: ${reason}`,
      'external.hash': '',
      updatedAt: now,
    });
    addEvent(tx, { type: 'MINICRM_SYNC_CLOSED', message: `Munkalap visszavonva, mert ${reason}: ${wo.number}`, actor: minicrmActor, workOrderId, siteId: wo.siteId, customerId: wo.customerId });
    return action;
  });
}

// ---------- futtatás ----------
async function acquireLease(trigger: string, leaseMs = LEASE_MS): Promise<boolean> {
  const ref = db.collection('syncState').doc('minicrm');
  return db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data();
    if (cur?.runningUntil && tsToMs(cur.runningUntil) > Date.now()) return false;
    tx.set(ref, { runningUntil: Timestamp.fromMillis(Date.now() + leaseMs), trigger }, { merge: true });
    return true;
  });
}
const releaseLease = () => db.collection('syncState').doc('minicrm').set({ runningUntil: null, lastFinishedAt: FieldValue.serverTimestamp() }, { merge: true });

export interface RunOptions {
  trigger: 'schedule' | 'manual' | 'webhook' | 'initial' | 'open';
  actorName: string;
  api?: MiniCrmApi;
  /** Csak ezt az adatlapot (webhook / kézi egy adatlap). */
  project?: { id: string; statusId: string; data?: MiniCrmProject };
  /** Egyszerre feldolgozott adatlapok száma a teljes futásban (alap: 1). */
  concurrency?: number;
  /** Időkeret ms-ban: utána nem kezd új adatlapot (Netlify háttérfüggvény: 15 perc). */
  budgetMs?: number;
}

/** Korlátozott párhuzamosságú feldolgozás; a határidő után nem indít új elemet. */
/** A teljes futás ellenőrzési sorrendjének tárolója (adatlap-azonosító → utolsó ellenőrzés, ms). */
const checkedRef = () => db.collection('syncState').doc('minicrmChecked');

/**
 * A teljes futás célpontjainak sorrendje (helyben rendez): előbb a soha nem ellenőrzött adatlapok
 * (közülük a még át nem vettek), utána a legrégebben ellenőrzöttek.
 */
export function orderTargets<T extends { id: string }>(targets: T[], known: Set<string>, checked: Record<string, number>): T[] {
  return targets.sort((a, b) => (checked[a.id] ?? 0) - (checked[b.id] ?? 0) || Number(known.has(a.id)) - Number(known.has(b.id)));
}

export async function forEachLimited<T>(items: T[], limit: number, deadline: number, fn: (item: T) => Promise<void>): Promise<number> {
  let next = 0;
  let skipped = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      if (Date.now() > deadline) {
        skipped++;
        continue;
      }
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, worker));
  return skipped;
}

export async function runMinicrmSyncOnce(opts: RunOptions): Promise<SyncSummary & { runId: string; skipped?: boolean }> {
  const cfg = minicrmConfig();
  const runRef = db.collection('syncRuns').doc();
  const summary = emptySummary();
  const full = !opts.project;
  const startedAt = Date.now();
  const deadline = opts.budgetMs ? startedAt + opts.budgetMs : Number.POSITIVE_INFINITY;
  const leaseMs = opts.budgetMs ? opts.budgetMs + 2 * 60_000 : LEASE_MS;
  if (full && !(await acquireLease(opts.trigger, leaseMs))) return { ...summary, runId: '', skipped: true };
  let checked: Record<string, number> | null = null;
  try {
    const api = opts.api ?? miniCrmClient(cfg);
    const ctx: Ctx = { api, techByMinicrmId: await loadPairings(), contacts: new Map(), summary, baseUrl: cfg.baseUrl, systemId: cfg.systemId };
    const targets: { id: string; statusId: string; data?: MiniCrmProject }[] = [];
    if (opts.project) targets.push(opts.project);
    else {
      for (const st of MINICRM_SYNC_STATUS_IDS) targets.push(...(await api.listProjects(st)).map((p) => ({ id: p.Id, statusId: p.StatusId || st })));
      // Korábban átvett, még nyitott munkalapok, amelyek adatlapja kikerült a listából → újraellenőrzés.
      const listed = new Set(targets.map((t) => t.id));
      // A munkalapok listaindexéből (néhány olvasás a teljes gyűjtemény helyett, lib/listIndex.ts).
      const synced = (await freshIndex('workOrders', true)).filter((e) => e.data.external?.source === SOURCE);
      const open = synced.filter((e) => ['unscheduled', 'scheduled', 'in_progress'].includes(String(e.data.status)));
      const gone = [...new Set(open.map((e) => String(e.data.external.projectId)))].filter((id) => !listed.has(id));
      for (const id of gone) targets.push({ id, statusId: 'out_of_scope' });
      // Egy futás időkerete nem mindig elég az összesre: előbb a még át nem vett adatlapok jönnek,
      // így az egymást követő futások folytatják a betöltést (a MiniCRM-hívások száma korlátozott).
      const known = new Set(synced.map((e) => String(e.data.external.projectId)));
      // Körforgás: a soha nem ellenőrzött adatlapok előre, utána a legrégebben ellenőrzöttek. Enélkül a munka
      // nélküli (terepi teendő nélküli) adatlapok minden futásban elöl maradnának, és a többire nem jutna idő.
      checked = ((await checkedRef().get()).data()?.items ?? {}) as Record<string, number>;
      orderTargets(targets, known, checked);
      // Egy adatlap csak egyszer (a lista lapozása átfedhet, és a „kikerült” lista is tartalmazhatja).
      const seen = new Set<string>();
      const unique = targets.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
      targets.splice(0, targets.length, ...unique);
    }
    const done: string[] = [];
    const skipped = await forEachLimited(targets, opts.concurrency ?? 1, deadline, async (t) => {
      try {
        await syncProject(ctx, t.id, t.statusId, t.data);
        done.push(t.id);
      } catch (e) {
        summary.errors.push(`Munkalap #${t.id}: ${(e as Error).message}`);
      }
    });
    if (checked) {
      try {
        const live = new Set(targets.map((t) => t.id));
        const items: Record<string, number> = Object.fromEntries(Object.entries(checked).filter(([id]) => live.has(id)));
        const now = Date.now();
        for (const id of done) items[id] = now;
        await checkedRef().set({ items, updatedAt: FieldValue.serverTimestamp() });
      } catch (e) {
        summary.warnings.push(`Ellenőrzési sorrend mentése sikertelen: ${(e as Error).message}`);
      }
    }
    if (skipped) summary.errors.push(`Lejárt az időkeret: ${skipped} adatlap kimaradt, a következő futás pótolja.`);
  } catch (e) {
    summary.errors.push((e as Error).message);
  } finally {
    if (full) await releaseLease();
  }
  // A listák indexe a változások árán frissül (a felület és a térkép ebből olvas).
  for (const kind of ['workOrders', 'sites', 'customers'] as const) {
    try {
      await refreshIndex(kind, { force: true });
    } catch (e) {
      summary.warnings.push(`Listaindex (${kind}) frissítése sikertelen: ${(e as Error).message}`);
    }
  }
  summary.warnings = [...new Set(summary.warnings)].slice(0, 200);
  summary.errors = summary.errors.slice(0, 200);
  await runRef.set({
    trigger: opts.trigger,
    actorName: opts.actorName,
    projectId: opts.project?.id ?? null,
    startedAt: Timestamp.fromMillis(startedAt),
    finishedAt: FieldValue.serverTimestamp(),
    durationMs: Date.now() - startedAt,
    ...summary,
    ok: summary.errors.length === 0,
  });
  return { ...summary, runId: runRef.id };
}

/** Egy adatlap csendes frissítése (munkalap megnyitásakor): futásnapló csak tényleges változásnál. */
export async function refreshProjectQuiet(projectId: string, actorName: string, api?: MiniCrmApi): Promise<SyncSummary> {
  const cfg = minicrmConfig();
  const summary = emptySummary();
  const client = api ?? miniCrmClient(cfg);
  const ctx: Ctx = { api: client, techByMinicrmId: await loadPairings(), contacts: new Map(), summary, baseUrl: cfg.baseUrl, systemId: cfg.systemId };
  const startedAt = Date.now();
  const project = await client.getProject(projectId);
  // Az egy adatlapos lekérés a státusz NEVÉT adja (pl. „Telepítőhöz rendelve”), a lista az azonosítóját.
  const raw = String(project.StatusId ?? '');
  const statusId = /^\d+$/.test(raw) ? raw : (Object.entries(MINICRM_STATUS_LABELS).find(([, label]) => label === raw)?.[0] ?? 'out_of_scope');
  // Biztonsági korlát: megnyitáskor csak frissítünk, visszavonni nem (az a webhook / teljes futás dolga,
  // amely a státusz-azonosítót biztosan ismeri).
  if (!(MINICRM_SYNC_STATUS_IDS as readonly string[]).includes(statusId) || isDeletedProject(project)) return summary;
  await syncProject(ctx, projectId, statusId, project);
  if (summary.created + summary.updated + summary.cancelled > 0 || summary.errors.length) {
    await db.collection('syncRuns').doc().set({
      trigger: 'open',
      actorName,
      projectId,
      startedAt: Timestamp.fromMillis(startedAt),
      finishedAt: FieldValue.serverTimestamp(),
      durationMs: Date.now() - startedAt,
      ...summary,
      warnings: [...new Set(summary.warnings)].slice(0, 50),
      ok: summary.errors.length === 0,
    });
    await refreshIndex('workOrders', { force: true }).catch(() => undefined);
  }
  return summary;
}

/** Munkalap megnyitásakor: legfeljebb 5 percenként egyszer megnézzük a MiniCRM-ben, változott-e az adatlap. */
export const OPEN_REFRESH_MS = 5 * 60_000;
export const refreshFromMinicrm = callable<{ workOrderId: string }, { status: 'skip' | 'recent' | 'checked'; changed?: boolean; error?: string }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher', 'viewer');
  const id = reqString(req.data?.workOrderId, 'munkalap', 128);
  const ref = col.workOrders().doc(id);
  const wo = (await ref.get()).data();
  if (!wo || wo.external?.source !== SOURCE || !wo.external?.projectId || wo.status === 'completed') return { status: 'skip' };
  const last = wo.external?.checkedAt instanceof Timestamp ? wo.external.checkedAt.toMillis() : 0;
  if (Date.now() - last < OPEN_REFRESH_MS) return { status: 'recent' };
  const sum = await refreshProjectQuiet(String(wo.external.projectId), actor.name);
  // A szinkron az `external` mezőt egészében írja, ezért az ellenőrzés idejét utána rögzítjük;
  // updatedAt nélkül, hogy a puszta ellenőrzés ne számítson változásnak (listaindex).
  await ref.update({ 'external.checkedAt': Timestamp.now() }).catch(() => undefined);
  return { status: 'checked', changed: sum.created + sum.updated + sum.cancelled > 0, error: sum.errors[0] };
});

// ---------- Cloud Functions ----------
export const runMinicrmSync = callable<{ projectId?: string }, SyncSummary & { runId: string; skipped?: boolean; queued?: boolean }>(async (req) => {
  const actor = await requireUser(req, 'admin', 'dispatcher');
  const projectId = optString(req.data?.projectId, 'munkalap', 32);
  if (projectId && !/^\d+$/.test(projectId)) fail('VALIDATION', 'A MiniCRM munkalap azonosítója szám.');
  if (projectId) {
    // Egy adatlapnál a státuszt a listából nem ismerjük: a teljes adatlapot kérjük le.
    const api = miniCrmClient(minicrmConfig());
    const list = await api.listProjects(MINICRM_SYNC_STATUS_IDS[0]);
    const statusId = list.some((p) => p.Id === projectId) ? MINICRM_SYNC_STATUS_IDS[0] : 'out_of_scope';
    return runMinicrmSyncOnce({ trigger: 'manual', actorName: actor.name, api, project: { id: projectId, statusId } });
  }
  const cfg = minicrmConfig();
  if (cfg.backgroundUrl) {
    // Netlify: a teljes futás nem fér a 60 mp-es keretbe → háttérfüggvény indul, az eredmény a futásnaplóban.
    await triggerBackgroundSync('manual', actor.name);
    return { ...emptySummary(), runId: '', queued: true };
  }
  return runMinicrmSyncOnce({ trigger: 'manual', actorName: actor.name });
});

/** A teljes szinkron háttérfüggvényének indítása (Netlify). */
export async function triggerBackgroundSync(trigger: 'manual' | 'schedule', actorName: string): Promise<void> {
  const cfg = minicrmConfig();
  if (!cfg.backgroundUrl || !cfg.internalToken) fail('INTERNAL', 'Hiányzó MINICRM_BACKGROUND_URL / MINICRM_INTERNAL_TOKEN beállítás.');
  const res = await fetch(cfg.backgroundUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-fieldfact-token': cfg.internalToken },
    body: JSON.stringify({ trigger, actorName }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status !== 202 && !res.ok) throw new Error(`A háttérszinkron nem indult el (HTTP ${res.status}).`);
}

export const minicrmScheduledSync = onSchedule({ schedule: 'every 10 minutes', timeZone: 'Europe/Budapest', region: REGION }, async () => {
  if (!minicrmConfig().scheduleEnabled) return; // élesítésig kikapcsolva (MINICRM_SYNC_ENABLED=true kapcsolja be)
  await runMinicrmSyncOnce({ trigger: 'schedule', actorName: 'Ütemezett szinkron' });
});

export function tokenOk(given: string, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Webhook: a MiniCRM (vagy a meglévő Make.com „MiniCRM munkalap” forgatókönyv) adatlap-eseménye.
 * Formátum: { Id, Type: "Project", Data: { Id, CategoryId, StatusId, ... } }.
 * Hitelesítés: ?token= vagy X-FieldFact-Token fejléc (MINICRM_WEBHOOK_TOKEN).
 */
export interface WebhookInput {
  method: string;
  token: string;
  /** Feldolgozott JSON törzs vagy nyers szöveg. */
  body: unknown;
}

/** Webhook feldolgozása futtatókörnyezettől függetlenül (Firebase onRequest és Netlify közös magja). */
export async function handleMinicrmWebhook(input: WebhookInput): Promise<{ status: number; body: Record<string, unknown> }> {
  if (input.method !== 'POST') return { status: 405, body: { ok: false, error: 'Csak POST.' } };
  if (!tokenOk(input.token, minicrmConfig().webhookToken)) return { status: 401, body: { ok: false, error: 'Érvénytelen token.' } };
  const raw = typeof input.body === 'string' ? safeJson(input.body) : input.body;
  const body = raw as { Id?: unknown; Data?: MiniCrmProject } | null;
  const data = (body?.Data ?? body) as MiniCrmProject | null;
  const id = String(data?.Id ?? body?.Id ?? '');
  if (!/^\d+$/.test(id)) return { status: 400, body: { ok: false, error: 'Hiányzó vagy hibás adatlap-azonosító.' } };
  if (String(data?.CategoryId ?? MINICRM_CATEGORY_ID) !== MINICRM_CATEGORY_ID) return { status: 200, body: { ok: true, ignored: 'nem Munkalap modul' } };
  let statusId = String(data?.StatusId ?? '');
  if (!/^\d+$/.test(statusId)) {
    // Státusz nélküli esemény: a listából döntjük el, hatókörben van-e (különben tévesen lezárnánk).
    const list = await miniCrmClient(minicrmConfig()).listProjects(MINICRM_SYNC_STATUS_IDS[0]);
    statusId = list.some((p) => p.Id === id) ? MINICRM_SYNC_STATUS_IDS[0] : 'out_of_scope';
  }
  const result = await runMinicrmSyncOnce({ trigger: 'webhook', actorName: 'Webhook', project: { id, statusId, data: data ?? undefined } });
  return { status: result.errors.length ? 502 : 200, body: { ok: result.errors.length === 0, ...result } };
}

/**
 * Webhook: a MiniCRM (vagy a meglévő Make.com „MiniCRM munkalap” forgatókönyv) adatlap-eseménye.
 * Formátum: { Id, Type: "Project", Data: { Id, CategoryId, StatusId, ... } }.
 * Hitelesítés: ?token= vagy X-FieldFact-Token fejléc (MINICRM_WEBHOOK_TOKEN).
 */
export const minicrmWebhook = onRequest({ region: REGION, cors: false }, async (req, res) => {
  const r = await handleMinicrmWebhook({ method: req.method, token: String(req.get('x-fieldfact-token') ?? req.query.token ?? ''), body: req.body });
  res.status(r.status).json(r.body);
});

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// ---------- párosítás ----------
export const setMinicrmPairing = callable<{ technicianId: string; minicrmUserId: string | null }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'admin');
  const technicianId = reqString(req.data?.technicianId, 'technikus', 128);
  const minicrmUserId = optString(req.data?.minicrmUserId, 'MiniCRM azonosító', 16) ?? '';
  if (minicrmUserId && !/^\d+$/.test(minicrmUserId)) fail('VALIDATION', 'A MiniCRM felhasználó-azonosító szám.');
  await db.runTransaction(async (tx) => {
    const ref = col.technicians().doc(technicianId);
    const t = await tx.get(ref);
    if (!t.exists) fail('NOT_FOUND', 'A technikus nem található.');
    if (minicrmUserId) {
      const dup = await tx.get(col.technicians().where('minicrmUserId', '==', minicrmUserId));
      const other = dup.docs.find((d) => d.id !== technicianId);
      if (other) fail('ALREADY_EXISTS', `Ez a MiniCRM felhasználó már párosítva van: ${other.data().displayName}.`);
    }
    tx.update(ref, { minicrmUserId, updatedAt: FieldValue.serverTimestamp() });
    addEvent(tx, {
      type: 'MINICRM_PAIRING',
      message: minicrmUserId ? `MiniCRM párosítás: ${t.data()!.displayName} ↔ MiniCRM #${minicrmUserId}` : `MiniCRM párosítás törölve: ${t.data()!.displayName}`,
      actor: userActor(actor),
    });
  });
  await invalidatePairings();
  return { ok: true };
});
