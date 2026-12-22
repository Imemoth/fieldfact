/**
 * MiniCRM Munkalap → FieldFact szinkron (docs/MINICRM-SYNC.md).
 * Belépési pontok: ütemezett futás, kézi indítás (callable), webhook (Make.com / MiniCRM).
 * A MiniCRM-be semmit nem ír. Ügyfélnek nem megy levél a szinkronizált munkákról.
 */
import type { DocumentSnapshot } from './lib/db';
import { timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_SERVICE_RULES,
  MINICRM_SERVICES,
  MINICRM_STATUS_LABELS,
  MINICRM_CATEGORY_ID,
  MINICRM_SYNC_STATUS_IDS,
  inSyncScope,
  mapTodo,
  planClose,
  planUpsert,
  projectUrl,
  customerContactId,
  fieldTodoType,
  finishedWork,
  isOpenTodo,
  mapProjectWithoutTodo,
  NO_TODO_ID,
  pairingNameKey,
  type FinishedWork,
  type MiniCrmContact,
  type MiniCrmProject,
  type ServiceRules,
  type SyncedJob,
  type TechnicianRef,
  isDeletedProject,
} from '../../shared/src/minicrm';
import { normalizeSearch } from '../../shared/src/text';
import { formatRangeHu, localDateOf } from '../../shared/src/time';
import { callable, optString, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, userActor, type EventActor } from './lib/events';
import { FieldValue, capacityId, col, db, getPool, msToTs, tsToMs } from './lib/db';
import { MiniCrmError, miniCrmClient, type MiniCrmApi } from './lib/minicrmClient';
import { runInBackground } from './lib/background';
import { loadBookings, lockTechnicians } from './lib/repo';
import { geocodePendingSites } from './travel';

export const minicrmActor: EventActor = { type: 'system', name: 'MiniCRM szinkron' };
const SOURCE = 'minicrm';
const LEASE_MS = 9 * 60_000;
/** Átfedés az egymást követő „mi módosult” lekérdezések közt (óraeltérés, futás közbeni módosítás). */
const UPDATED_MARGIN_MS = 5 * 60_000;

export function minicrmConfig() {
  return {
    baseUrl: process.env.MINICRM_BASE_URL ?? 'https://r3.minicrm.hu',
    systemId: process.env.MINICRM_SYSTEM_ID ?? '',
    apiKey: process.env.MINICRM_API_KEY ?? '',
    minIntervalMs: Number(process.env.MINICRM_MIN_INTERVAL_MS ?? 1100) || 0,
    webhookToken: process.env.MINICRM_WEBHOOK_TOKEN ?? '',
    scheduleEnabled: process.env.MINICRM_SYNC_ENABLED === 'true',
    /** Az ütemezett futást indító hívás titka (POST /api/cron/minicrm-sync). */
    cronToken: process.env.CRON_TOKEN ?? '',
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
  rules: Map<string, ServiceRules>;
  contacts: Map<string, MiniCrmContact | null>;
  summary: SyncSummary;
  baseUrl: string;
  systemId: string;
}

/** Aktív technikusok MiniCRM-azonosító és név szerint. */
async function loadPairings(): Promise<Map<string, TechnicianRef>> {
  const snap = await col.technicians().where('active', '==', true).get();
  const map = new Map<string, TechnicianRef>();
  for (const d of snap.docs) {
    const minicrmUserId = String(d.data().minicrmUserId ?? '').trim();
    if (!minicrmUserId) continue;
    const ref = { id: d.id, name: String(d.data().displayName ?? '') };
    map.set(minicrmUserId, ref);
    if (ref.name) map.set(pairingNameKey(ref.name), ref);
  }
  return map;
}

/** A MiniCRM munkatípusainak szabályai. A hiányzó típust alapértékkel felveszi; a beállított értékeket sosem írja felül. */
async function loadServiceRules(): Promise<Map<string, ServiceRules>> {
  const docs = new Map((await col.services().where('source', '==', SOURCE).get()).docs.map((d) => [d.id, d.data()]));
  const map = new Map<string, ServiceRules>();
  for (const sv of MINICRM_SERVICES) {
    const d = docs.get(sv.id);
    if (!d) await col.services().doc(sv.id).set({ name: sv.name, ...DEFAULT_SERVICE_RULES, active: true, source: SOURCE });
    map.set(sv.id, d ? { durationMinutes: Number(d.durationMinutes), travelBufferMinutes: Number(d.travelBufferMinutes), requiredSkillIds: (d.requiredSkillIds ?? []) as string[] } : DEFAULT_SERVICE_RULES);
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
  // A hatókörből kikerült adatlapot is megnézzük, ha van nyitott munkája: a kész munka befejezett, nem visszavont.
  const hasOpen = existing.docs.some((d) => ['unscheduled', 'scheduled'].includes(String(d.data().status)));
  let project: MiniCrmProject | null = null;
  if (inScope || hasOpen) {
    if (inScope && given && given.IngatlanCime !== undefined) project = given;
    else {
      try {
        project = await ctx.api.getProject(projectId);
      } catch (e) {
        if (inScope || !(e instanceof MiniCrmError) || e.status !== 404) throw e;
      }
    }
  }
  // A MiniCRM API a törölt adatlapokat is visszaadja (Deleted = 1): ezek nem valós munkák.
  const deleted = !!project && isDeletedProject(project);
  const finished = project && !deleted ? finishedWork(project) : null;
  const todos = project && !deleted && (inScope || finished) ? (await ctx.api.listOpenTodos(projectId)).filter((t) => isOpenTodo(t) && fieldTodoType(t.Type)) : [];
  if (finished && !todos.length) {
    const technician = ctx.techByMinicrmId.get(finished.worker) ?? ctx.techByMinicrmId.get(pairingNameKey(finished.worker)) ?? null;
    const target = pickFinished(existing.docs.map((d) => ({ id: d.id, data: d.data() })));
    if (target) {
      keep.add(target);
      if (await completeFromMinicrm(target, finished, technician)) ctx.summary.updated++;
    }
  } else if (inScope && project && !deleted) {
    let contact = await contactOf(ctx, customerContactId(project));
    // Cég kapcsolattartója esetén az ügyfél a cég, nem a személy.
    const business = String(contact?.BusinessId ?? '');
    if (/^[1-9]\d*$/.test(business)) contact = (await contactOf(ctx, business)) ?? contact;
    const mapCtx = {
      contact,
      technicianFor: (id: string) => ctx.techByMinicrmId.get(id) ?? ctx.techByMinicrmId.get(pairingNameKey(id)) ?? null,
      rulesFor: (id: string) => ctx.rules.get(id),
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
    // A FieldFactben felvett időpont nem vész el, ha a MiniCRM-teendő lezárul vagy cserélődik: a munka megmarad,
    // amíg a MiniCRM nem ad konkrét időpontot és technikust. Ugyanarra a munkára addig nem készül második munkarendelés.
    const jobIds = new Set(jobs.map((j) => j.workOrderId));
    const planned = jobs.some((j) => j.schedule && j.technician);
    const booked = planned ? [] : await manuallyBooked(existing.docs.filter((d) => !jobIds.has(d.id)));
    for (const id of booked) keep.add(id);
    if (booked.length && jobs.length === 1 && !existing.docs.some((d) => d.id === jobs[0].workOrderId && d.data().status === 'scheduled')) jobs.length = 0;
    for (const job of jobs) {
      keep.add(job.workOrderId);
      if (!job.technician && job.minicrmUserId) {
        ctx.summary.warnings.push(`Párosítatlan MiniCRM felhasználó #${job.minicrmUserId} (munkalap #${projectId}) – ütemezésre vár.`);
      }
      // Változatlan / zárolt munkánál a már beolvasott dokumentum elég: nincs tranzakció.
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
    const r = await closeWorkOrder(d.id, deleted ? 'a MiniCRM munkalapot törölték' : finished && !todos.length ? 'a munka a MiniCRM-ben befejeződött, másik munkarendelésen szerepel' : inScope ? (d.id.endsWith(`_${NO_TODO_ID}`) ? 'a MiniCRM-ben terepi teendőt kapott' : 'a MiniCRM teendő lezárult') : 'a MiniCRM munkalap kikerült a „Telepítőhöz rendelve” státuszból');
    if (r === 'cancel') ctx.summary.cancelled++;
    if (r === 'locked') {
      ctx.summary.locked++;
      ctx.summary.warnings.push(`${d.data().number}: a MiniCRM-ben lezárult, de a terepen folyamatban van – nem módosítva.`);
    }
  }
}

/** A FieldFactben (nem a szinkronból) kapott, még érvényes időpontú munkák. */
async function manuallyBooked(docs: { id: string; data(): Record<string, any> }[]): Promise<string[]> {
  const out: string[] = [];
  for (const d of docs) {
    const w = d.data();
    if (w.status !== 'scheduled' || !w.activeVisitId) continue;
    const v = (await col.visits().doc(w.activeVisitId).get()).data();
    if (v?.status === 'scheduled' && v.source !== SOURCE) out.push(d.id);
  }
  return out;
}

/** A befejezett adatlap melyik munkája készült el: a nyitott, különben a teendő lezárásakor visszavont, végül a teendő nélküli. */
export function pickFinished(docs: { id: string; data: Record<string, any> }[]): string | null {
  if (docs.some((d) => d.data.status === 'in_progress')) return null;
  const noTodo = (d: { id: string }) => d.id.endsWith(`_${NO_TODO_ID}`);
  const rank = (d: { id: string; data: Record<string, any> }) =>
    noTodo(d) ? (d.data.status === 'unscheduled' ? 1 : 0) : d.data.status === 'scheduled' ? 4 : d.data.status === 'unscheduled' ? 3 : String(d.data.cancelReason ?? '').includes('teendő lezárult') ? 2 : 0;
  const best = docs
    .filter((d) => rank(d) > 0)
    .sort((a, b) => rank(b) - rank(a) || tsToMs(b.data.updatedAt) - tsToMs(a.data.updatedAt))[0];
  // Már lezárt munka mellett csak egy valódi, nyitott teendő munkája számít újabb kész munkának.
  if (best && rank(best) <= 2 && docs.some((d) => d.data.status === 'completed')) return null;
  return best?.id ?? null;
}

/** A MiniCRM-ben befejezett munka lezárása: a kiszállás megmarad (napi lista, térkép), a tényleges érkezéssel és távozással. */
async function completeFromMinicrm(workOrderId: string, done: FinishedWork, technician: TechnicianRef | null): Promise<boolean> {
  return db.runTransaction(async (tx) => {
    const ref = col.workOrders().doc(workOrderId);
    const wo = (await tx.get(ref)).data();
    if (!wo || wo.status === 'completed' || wo.status === 'in_progress') return false;
    const visits = (await tx.get(col.visits().where('workOrderId', '==', workOrderId))).docs;
    const byTime = (a: DocumentSnapshot, b: DocumentSnapshot) => tsToMs(b.data()!.updatedAt) - tsToMs(a.data()!.updatedAt);
    const visit = visits.find((v) => v.id === wo.activeVisitId) ?? visits.filter((v) => v.data()!.status === 'cancelled' && v.data()!.source === SOURCE).sort(byTime)[0];
    const now = FieldValue.serverTimestamp();
    const actual = done.start !== null && done.end !== null ? { start: done.start, end: done.end } : null;
    const result = {
      status: 'completed',
      outcome: 'done',
      workDone: 'A MiniCRM-ben befejezettként rögzítve.',
      startedAt: actual ? msToTs(actual.start) : null,
      finishedAt: actual ? msToTs(actual.end) : null,
      cancelledAt: null,
      cancelledBy: null,
      updatedAt: now,
    };
    let visitId: string | undefined;
    const v = visit?.data();
    if (visit && v) {
      visitId = visit.id;
      // Más napon végzett munka a tényleges napjára kerül; azonos napon a tervezett idősáv marad.
      const moved = actual && localDateOf(actual.start) !== v.localDate;
      tx.update(visit.ref, {
        ...result,
        ...(moved ? { start: msToTs(actual.start), end: msToTs(actual.end), localDate: localDateOf(actual.start) } : {}),
        ...(technician ? { technicianId: technician.id, technicianName: technician.name } : {}),
      });
    } else if (actual && technician) {
      const vRef = col.visits().doc();
      visitId = vRef.id;
      tx.set(vRef, {
        ...result,
        workOrderId,
        workOrderNumber: wo.number,
        siteId: wo.siteId,
        customerId: wo.customerId,
        postalCode: wo.snapshot?.postalCode ?? '',
        technicianId: technician.id,
        technicianName: technician.name,
        start: msToTs(actual.start),
        end: msToTs(actual.end),
        travelBufferMinutes: 0,
        localDate: localDateOf(actual.start),
        customerNote: null,
        internalNote: null,
        followupReason: null,
        snapshot: wo.snapshot,
        previousVisits: [],
        source: SOURCE,
        createdAt: now,
        createdBy: minicrmActor,
      });
    }
    tx.update(ref, {
      status: 'completed',
      activeVisitId: null,
      activeVisitStart: null,
      activeTechnicianId: null,
      activeTechnicianName: null,
      visitCount: Math.max(Number(wo.visitCount ?? 0), visitId ? 1 : 0),
      completedAt: actual ? msToTs(actual.end) : now,
      cancelledAt: null,
      cancelReason: null,
      updatedAt: now,
    });
    addEvent(tx, {
      type: 'MINICRM_SYNC_COMPLETED',
      message: `Munkalap lezárva, mert a MiniCRM-ben befejezett: ${wo.number}${actual ? `; ${formatRangeHu(actual.start, actual.end)}` : ''}`,
      actor: minicrmActor,
      workOrderId,
      siteId: wo.siteId,
      customerId: wo.customerId,
      visitId,
    });
    return true;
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
    travelBufferMinutes: job.service.travelBufferMinutes,
    requiredSkillIds: job.service.requiredSkillIds,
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
    const newDate = job.schedule ? localDateOf(job.schedule.start) : null;
    // A technikus zárolása: egyidejű foglalás ne csússzon az ütközésvizsgálat és a mentés közé.
    if (job.schedule && job.technician) await lockTechnicians(tx, [job.technician.id]);
    const booked = job.schedule && job.technician ? ((await loadBookings([job.technician.id], [newDate!], tx)).get(capacityId(job.technician.id, newDate!)) ?? []) : [];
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

    const snapshot = snapshotOf(job);
    // A MiniCRM szerinti időpont és technikus. A FieldFactben felvett vagy áttett időpontot csak ennek változása írja felül.
    const plan = job.schedule && job.technician ? `${job.schedule.start}-${job.schedule.end}-${job.technician.id}` : '';
    const keepManual = !!ov && ov.source !== SOURCE && (!plan || plan === String(wo?.external?.plan ?? plan));
    const external = {
      source: SOURCE,
      projectId: job.projectId,
      todoId: job.todoId,
      todoType: job.todoType.name,
      minicrmUserId: job.minicrmUserId,
      deadlineDate: job.deadlineDate,
      url: projectUrl(minicrmConfig().baseUrl, minicrmConfig().systemId, job.projectId),
      hash: job.hash,
      plan,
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
    if (keepManual && ov) {
      tx.update(visitRef, { postalCode: job.site.postalCode, snapshot, updatedAt: now });
      woState = {};
      eventMsg = `a FieldFactben felvett időpont megmaradt (${formatRangeHu(tsToMs(ov.start), tsToMs(ov.end))}, technikus: ${ov.technicianName})`;
    } else if (job.schedule && job.technician) {
      const t = job.technician;
      const { start, end } = job.schedule;
      const others = booked.filter((b) => b.visitId !== visitRef.id);
      if (others.some((b) => b.start < end && start < b.end)) warnings.push(`${number}: ütközés ${t.name} naptárában (${formatRangeHu(start, end)}) – a MiniCRM szerinti időpont megtartva.`);
      if (oldVisit) {
        tx.update(visitRef, { technicianId: t.id, technicianName: t.name, source: SOURCE, start: msToTs(start), end: msToTs(end), localDate: newDate, travelBufferMinutes: job.service.travelBufferMinutes, postalCode: job.site.postalCode, snapshot, updatedAt: now });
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
          travelBufferMinutes: job.service.travelBufferMinutes,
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
      visitId: keepManual || (job.schedule && job.technician) ? visitRef.id : undefined,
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
    const now = FieldValue.serverTimestamp();
    if (v?.status === 'scheduled') {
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
  const ref = col.syncState().doc('minicrm');
  return db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data();
    if (cur?.runningUntil && tsToMs(cur.runningUntil) > Date.now()) return false;
    tx.set(ref, { runningUntil: msToTs(Date.now() + leaseMs), trigger }, { merge: true });
    return true;
  });
}
const releaseLease = () => col.syncState().doc('minicrm').set({ runningUntil: null, lastFinishedAt: FieldValue.serverTimestamp() }, { merge: true });

export interface RunOptions {
  trigger: 'schedule' | 'manual' | 'webhook' | 'initial' | 'open';
  actorName: string;
  api?: MiniCrmApi;
  /** Csak ezt az adatlapot (webhook / kézi egy adatlap). */
  project?: { id: string; statusId: string; data?: MiniCrmProject };
  /** Egyszerre feldolgozott adatlapok száma a teljes futásban (alap: 1). */
  concurrency?: number;
  /** Időkeret ms-ban: utána nem kezd új adatlapot (a Vercel-függvény 5 percig futhat). */
  budgetMs?: number;
}

/**
 * A teljes futás célpontjainak sorrendje: előbb a soha nem ellenőrzött adatlapok (közülük a még át nem vettek),
 * utána a legrégebben ellenőrzöttek. Így az időkeretbe nem férő futások körbeérnek.
 */
export function orderTargets<T extends { id: string }>(targets: T[], known: Set<string>, checked: Record<string, number>): T[] {
  return [...targets].sort((a, b) => (checked[a.id] ?? 0) - (checked[b.id] ?? 0) || Number(known.has(a.id)) - Number(known.has(b.id)));
}

/** Korlátozott párhuzamosságú feldolgozás; a határidő után nem indít új elemet. */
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
  const runRef = col.syncRuns().doc();
  const summary = emptySummary();
  const full = !opts.project;
  const startedAt = Date.now();
  const deadline = opts.budgetMs ? startedAt + opts.budgetMs : Number.POSITIVE_INFINITY;
  const leaseMs = opts.budgetMs ? opts.budgetMs + 2 * 60_000 : LEASE_MS;
  if (full && !(await acquireLease(opts.trigger, leaseMs))) return { ...summary, runId: '', skipped: true };
  let checked: Record<string, number> | null = null;
  let updatedSince: number | null = null;
  try {
    const api = opts.api ?? miniCrmClient(cfg);
    const ctx: Ctx = { api, techByMinicrmId: await loadPairings(), rules: await loadServiceRules(), contacts: new Map(), summary, baseUrl: cfg.baseUrl, systemId: cfg.systemId };
    const targets: { id: string; statusId: string; data?: MiniCrmProject }[] = [];
    if (opts.project) targets.push(opts.project);
    else {
      for (const st of MINICRM_SYNC_STATUS_IDS) targets.push(...(await api.listProjects(st)).map((p) => ({ id: p.Id, statusId: p.StatusId || st })));
      // Korábban átvett, még nyitott munkalapok, amelyek adatlapja kikerült a listából → újraellenőrzés.
      const listed = new Set(targets.map((t) => t.id));
      const synced = (await col.workOrders().where('external.source', '==', SOURCE).get()).docs.map((d) => ({ id: d.id, data: d.data() }));
      const open = synced.filter((e) => ['unscheduled', 'scheduled', 'in_progress'].includes(String(e.data.status)));
      const gone = [...new Set(open.map((e) => String(e.data.external.projectId)))].filter((id) => !listed.has(id));
      for (const id of gone) targets.push({ id, statusId: 'out_of_scope' });
      // Egy futás időkerete nem elég az összesre (a MiniCRM-hívások száma korlátozott): a futások körforgásban haladnak.
      const known = new Set(synced.map((e) => String(e.data.external.projectId)));
      const st = (await col.syncState().doc('minicrm').get()).data();
      checked = { ...((st?.checked ?? {}) as Record<string, number>) };
      // A listából kikerültek (visszavonás, MiniCRM-hívás nélkül) és az előző futás óta módosultak a sor elejére kerülnek.
      const front = new Set(gone);
      if (st?.updatedSince) {
        try {
          const since = tsToMs(st.updatedSince) - UPDATED_MARGIN_MS;
          const changed: string[] = [];
          for (const statusId of MINICRM_SYNC_STATUS_IDS) changed.push(...(await api.listProjects(statusId, since)).map((p) => p.Id));
          // Ha a szűrő szinte mindent visszaad (tömeges módosítás), marad a körforgás.
          if (changed.length <= Math.max(50, targets.length / 2)) for (const id of changed) front.add(id);
        } catch (e) {
          summary.warnings.push(`A módosult adatlapok lekérdezése sikertelen: ${(e as Error).message}`);
        }
      }
      // Mentve is előre kerülnek: ami most nem fér bele az időkeretbe, a következő futást kezdi.
      for (const id of front) if (known.has(id)) checked[id] = 1;
      updatedSince = startedAt;
      // Egy adatlap csak egyszer (a lista lapozása átfedhet, és a „kikerült” lista is tartalmazhatja).
      const seen = new Set<string>();
      const unique = orderTargets(targets, known, checked).filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
      targets.splice(0, targets.length, ...unique);
    }
    const done: string[] = [];
    const skipped = await forEachLimited(targets, opts.concurrency ?? 1, deadline, async (t) => {
      try {
        await syncProject(ctx, t.id, t.statusId, t.data);
      } catch (e) {
        summary.errors.push(`Munkalap #${t.id}: ${(e as Error).message}`);
      }
      // Hiba után is a sor végére kerül: egy tartósan hibás adatlap nem foghatja le a futások elejét.
      done.push(t.id);
    });
    if (checked) {
      const now = Date.now();
      const next: Record<string, number> = {};
      for (const t of targets) if (checked[t.id]) next[t.id] = checked[t.id];
      for (const id of done) next[id] = now;
      await col.syncState().doc('minicrm').set({ checked: next, updatedSince: msToTs(updatedSince ?? startedAt) }, { merge: true });
    }
    if (skipped) summary.errors.push(`Lejárt az időkeret: ${skipped} adatlap kimaradt, a következő futás pótolja.`);
  } catch (e) {
    summary.errors.push((e as Error).message);
  } finally {
    if (full) await releaseLease();
  }
  summary.warnings = [...new Set(summary.warnings)].slice(0, 200);
  summary.errors = summary.errors.slice(0, 200);
  await runRef.set({
    trigger: opts.trigger,
    actorName: opts.actorName,
    projectId: opts.project?.id ?? null,
    startedAt: msToTs(startedAt),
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
  const ctx: Ctx = { api: client, techByMinicrmId: await loadPairings(), rules: await loadServiceRules(), contacts: new Map(), summary, baseUrl: cfg.baseUrl, systemId: cfg.systemId };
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
    await col.syncRuns().doc().set({
      trigger: 'open',
      actorName,
      projectId,
      startedAt: msToTs(startedAt),
      finishedAt: FieldValue.serverTimestamp(),
      durationMs: Date.now() - startedAt,
      ...summary,
      warnings: [...new Set(summary.warnings)].slice(0, 50),
      ok: summary.errors.length === 0,
    });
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
  const last = wo.external?.checkedAt ? tsToMs(wo.external.checkedAt) : 0;
  if (Date.now() - last < OPEN_REFRESH_MS) return { status: 'recent' };
  const sum = await refreshProjectQuiet(String(wo.external.projectId), actor.name);
  // A szinkron az `external` mezőt egészében írja, ezért az ellenőrzés idejét utána rögzítjük.
  await ref.update({ 'external.checkedAt': FieldValue.serverTimestamp() }).catch(() => undefined);
  return { status: 'checked', changed: sum.created + sum.updated + sum.cancelled > 0, error: sum.errors[0] };
});

// ---------- belépési pontok ----------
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
  // A teljes futás percekig tart: a háttérben fut tovább, az eredmény a futásnaplóban jelenik meg.
  if (runInBackground('MiniCRM teljes szinkron', () => fullSync('manual', actor.name))) return { ...emptySummary(), runId: '', queued: true };
  return runMinicrmSyncOnce({ trigger: 'manual', actorName: actor.name });
});

/** Teljes futás a Vercel-függvény 5 perces keretén belül; a kimaradt adatlapokat a következő futás pótolja. */
const FULL_SYNC_BUDGET_MS = 230_000;
async function fullSync(trigger: 'manual' | 'schedule', actorName: string): Promise<void> {
  const started = Date.now();
  const r = await runMinicrmSyncOnce({ trigger, actorName, concurrency: Number(process.env.MINICRM_CONCURRENCY ?? 4) || 4, budgetMs: FULL_SYNC_BUDGET_MS });
  console.log('MiniCRM teljes szinkron kész', JSON.stringify({ ...r, warnings: r.warnings.length }));
  // A maradék időben az új / megváltozott című helyszínek koordinátái (menetidős segéd).
  const left = FULL_SYNC_BUDGET_MS + 30_000 - (Date.now() - started);
  if (left > 20_000) console.log('helyszín-geokódolás', JSON.stringify(await geocodePendingSites({ budgetMs: left, max: 300 })));
}

/** A pg_cron egyszer használható, 5 percig érvényes jegyének beváltása (cron_tickets). */
async function redeemCronTicket(ticket: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ticket)) return false;
  const r = await getPool().query<{ fresh: boolean }>(
    `delete from public.cron_tickets where id = $1 or created_at < now() - interval '1 day' returning id = $1 and created_at > now() - interval '5 minutes' as fresh`,
    [ticket],
  );
  return r.rows.some((x) => x.fresh);
}

/** Ütemezett futás (POST /api/cron/minicrm-sync; CRON_TOKEN vagy pg_cron-jegy): elindítja a háttérfutást. */
export async function handleCronSync(token: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const cfg = minicrmConfig();
  if (!tokenOk(token, cfg.cronToken) && !(await redeemCronTicket(token))) return { status: 401, body: { ok: false, error: 'Érvénytelen token.' } };
  if (!cfg.scheduleEnabled) return { status: 200, body: { ok: true, skipped: 'MINICRM_SYNC_ENABLED nincs bekapcsolva' } };
  if (!runInBackground('Ütemezett MiniCRM-szinkron', () => fullSync('schedule', 'Ütemezett szinkron'))) await fullSync('schedule', 'Ütemezett szinkron');
  return { status: 202, body: { ok: true, queued: true } };
}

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

/** Webhook feldolgozása: POST /minicrm/webhook (server/src/http/handler.ts). */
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
  return { ok: true };
});
