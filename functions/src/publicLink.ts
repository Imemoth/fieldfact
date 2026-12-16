/** Ügyféllinkes végpontok (fiók nélkül, tokennel). Csak a linkhez tartozó munkalapot érik el. */
import { customerBookingWindow, customerCanChange, linkState, type LinkState } from '../../shared/src/links';
import { suggestSlots } from '../../shared/src/scheduling';
import { eachDate } from '../../shared/src/time';
import { callable, reqNumber, reqString } from './lib/callable';
import { fail } from './lib/errors';
import { customerActor } from './lib/events';
import { capacityId, col, tsToMs } from './lib/firebase';
import { bookVisit, cancelActiveVisit, jobOf } from './lib/booking';
import { loadAreas, loadCapacity, loadTechnicians } from './lib/repo';
import { hashToken } from './lib/tokens';

async function resolve(tokenRaw: unknown) {
  const token = reqString(tokenRaw, 'token', 200);
  const linkSnap = await col.bookingLinks().doc(hashToken(token)).get();
  if (!linkSnap.exists) fail('LINK_NOT_FOUND');
  const link = linkSnap.data()!;
  const woSnap = await col.workOrders().doc(link.workOrderId).get();
  if (!woSnap.exists) fail('LINK_NOT_FOUND');
  const wo = woSnap.data()!;
  const now = Date.now();
  let state = linkState({ expiresAt: tsToMs(link.expiresAt), revokedAt: link.revokedAt ? tsToMs(link.revokedAt) : null }, wo.status, now);
  // Védelem mélységben: ha a munkalap címzettje azóta megváltozott, a régi címzett linkje nem használható.
  if (state === 'active' && link.contactEmail !== wo.snapshot.contactEmail) state = 'revoked';
  return { token, link, wo, workOrderId: woSnap.id, state, now };
}

function requireActive(state: LinkState) {
  if (state === 'expired') fail('LINK_EXPIRED');
  if (state === 'revoked') fail('LINK_REVOKED');
  if (state === 'closed') fail('INVALID_STATE', 'Ehhez a munkához már nem lehet időpontot módosítani.');
}

export interface PublicContext {
  state: LinkState;
  workOrder?: {
    number: string;
    serviceName: string;
    durationMinutes: number;
    customerName: string;
    siteName: string;
    siteAddress: string;
    contactName: string;
    status: string;
  };
  currentVisit?: { start: number; end: number } | null;
  canChange?: boolean;
  expiresAt?: number;
  window?: { fromDate: string; toDate: string };
}

export const publicLinkContext = callable<{ token: string }, PublicContext>(async (req) => {
  const r = await resolve(req.data?.token);
  if (r.state === 'expired' || r.state === 'revoked') return { state: r.state };
  const s = r.wo.snapshot;
  const current = r.wo.activeVisitStart ? { start: tsToMs(r.wo.activeVisitStart), end: tsToMs(r.wo.activeVisitStart) + s.durationMinutes * 60_000 } : null;
  const w = customerBookingWindow(r.now);
  return {
    state: r.state,
    workOrder: {
      number: r.wo.number,
      serviceName: s.serviceName,
      durationMinutes: s.durationMinutes,
      customerName: s.customerName,
      siteName: s.siteName,
      siteAddress: s.siteAddress,
      contactName: s.contactName,
      status: r.wo.status,
    },
    currentVisit: current,
    canChange: r.state === 'active' && (!current || customerCanChange(current.start, r.now)),
    expiresAt: tsToMs(r.link.expiresAt),
    window: { fromDate: w.fromDate, toDate: w.toDate },
  };
});

export const publicLinkSlots = callable<{ token: string }, { slots: { start: number; end: number }[] }>(async (req) => {
  const r = await resolve(req.data?.token);
  requireActive(r.state);
  const w = customerBookingWindow(r.now);
  const [areas, techs] = await Promise.all([loadAreas(), loadTechnicians()]);
  const cap = await loadCapacity(techs.map((t) => t.id), eachDate(w.fromDate, w.toDate));
  const res = suggestSlots({
    technicians: techs,
    areas,
    job: jobOf(r.wo.snapshot),
    fromDate: w.fromDate,
    toDate: w.toDate,
    bookingsFor: (t, d) => cap.get(capacityId(t, d)) ?? [],
    options: { now: r.now, earliest: w.earliest, latest: w.latest, excludeVisitId: r.wo.activeVisitId ?? undefined },
  });
  // Technikus neve szándékosan nem kerül ki (F-03).
  return { slots: res.slots.map((s) => ({ start: s.start, end: s.end })) };
});

export const publicLinkBook = callable<{ token: string; start: number }, { start: number; end: number; rescheduled: boolean }>(async (req) => {
  const r = await resolve(req.data?.token);
  requireActive(r.state);
  const start = reqNumber(req.data?.start, 'időpont');
  const w = customerBookingWindow(r.now);
  const res = await bookVisit({
    workOrderId: r.workOrderId,
    start,
    actor: customerActor(r.link.contactName ?? r.wo.snapshot.contactName),
    channel: 'customer',
    customerToken: r.token,
    slotOptions: { earliest: w.earliest, latest: w.latest },
    now: r.now,
  });
  return { start: res.start, end: res.end, rescheduled: res.rescheduled };
});

export const publicLinkCancel = callable<{ token: string }, { ok: true }>(async (req) => {
  const r = await resolve(req.data?.token);
  requireActive(r.state);
  await cancelActiveVisit({ workOrderId: r.workOrderId, actor: customerActor(r.link.contactName ?? r.wo.snapshot.contactName), channel: 'customer', now: r.now });
  return { ok: true };
});
