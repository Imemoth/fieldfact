/** Menetidős kiosztási segéd (functions/src/travel.ts), hamis openrouteservice-szel (scripts/fake-minicrm.ts). */
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptyState, startFakeMiniCrm } from '../scripts/fake-minicrm';
import { zonedMs } from '../shared/src/time';
import type { TravelOption } from '../shared/src/travel';
import { EMAIL, adminDb, cleanupClients, client, errorCode, reseed, workday, type Client } from './helpers';

let dispatcher: Client;
let toth: Client;
let server: Server;
const day = workday(19);
type Opts = { options: TravelOption[]; siteGeo: { lat: number; lng: number } | null; travelAvailable: boolean; notes: string[] };

beforeAll(async () => {
  await reseed();
  server = await startFakeMiniCrm(emptyState());
  dispatcher = await client(EMAIL.dispatcher);
  toth = await client(EMAIL.toth);
});
afterAll(async () => {
  await cleanupClients();
  await new Promise((r) => server.close(r));
});

describe('Menetidős kiosztási segéd', () => {
  it('lakhely: csak település; geokódolva mentődik, törölhető', async () => {
    expect(await errorCode(dispatcher.call('setTechnicianHome', { uid: 'u-kovacs', homeTown: 'Fő utca 3' }))).toBe('VALIDATION');
    expect(await errorCode(toth.call('setTechnicianHome', { uid: 'u-kovacs', homeTown: 'Érd' }))).toBe('PERMISSION_DENIED');
    const r = await dispatcher.call<{ found: boolean }>('setTechnicianHome', { uid: 'u-kovacs', homeTown: 'Érd' });
    expect(r.found).toBe(true);
    const t = (await adminDb.collection('technicians').doc('u-kovacs').get()).data()!;
    expect(t.homeTown).toBe('Érd');
    expect(t.homeGeo.lat).toBeCloseTo(47.39, 1);
    await dispatcher.call('setTechnicianHome', { uid: 'u-szabo', homeTown: 'Budapest' });
  });

  it('jelöltek: a helyszín koordinátát kap, menetidő lakhelyről, területen kívüli jelölve', async () => {
    const wo = await dispatcher.call<{ id: string }>('createWorkOrder', { siteId: 's-minta', serviceId: 'hvac-service', contactId: 'k-varga' });
    const r = await dispatcher.call<Opts>('travelOptions', { workOrderId: wo.id, date: day });
    expect(r.travelAvailable).toBe(true);
    expect(r.siteGeo).not.toBeNull();
    expect((await adminDb.collection('sites').doc('s-minta').get()).data()!.geoStatus).toBe('ok');
    const kov = r.options.find((o) => o.technicianId === 'u-kovacs')!;
    expect(kov.eligible).toBe(true);
    expect(kov.origin.kind).toBe('home');
    expect(kov.travelMinutes).toBeGreaterThan(0);
    expect(kov.earliestArrival).toBe(zonedMs(day, '08:00') + kov.travelMinutes! * 60_000);
    const tot = r.options.find((o) => o.technicianId === 'u-toth')!;
    expect(tot.eligible).toBe(false);
    expect(tot.ineligibleReason).toBeTruthy();
    expect(tot.origin.kind).toBe('none');
    expect(tot.travelMinutes).toBeNull();
    // A menetidő gyorsítótárba kerül.
    expect((await adminDb.collection('travelCache').get()).size).toBeGreaterThan(0);
  });

  it('aznapi előző munka a kiindulópont; napi menetidők a kiszállások között', async () => {
    const a = await dispatcher.call<{ id: string }>('createWorkOrder', { siteId: 's-budapest', serviceId: 'hvac-service', contactId: 'k-kiss' });
    await dispatcher.call('scheduleVisit', { workOrderId: a.id, technicianId: 'u-kovacs', start: zonedMs(day, '09:00') });
    const b = await dispatcher.call<{ id: string }>('createWorkOrder', { siteId: 's-minta', serviceId: 'hvac-service', contactId: 'k-varga' });
    const r = await dispatcher.call<Opts>('travelOptions', { workOrderId: b.id, date: day, start: zonedMs(day, '13:00') });
    const kov = r.options.find((o) => o.technicianId === 'u-kovacs')!;
    expect(kov.origin.kind).toBe('visit');
    expect(kov.visitsToday).toBe(1);
    expect(kov.earliestArrival).toBeGreaterThan(zonedMs(day, '10:00'));
    await dispatcher.call('scheduleVisit', { workOrderId: b.id, technicianId: 'u-kovacs', start: zonedMs(day, '13:00') });
    const d = await dispatcher.call<{ legs: { technicianId: string; fromVisitId: string | null; minutes: number | null; gapMinutes: number | null }[] }>('dayTravel', { date: day });
    const legs = d.legs.filter((l) => l.technicianId === 'u-kovacs');
    expect(legs).toHaveLength(2);
    expect(legs[0].fromVisitId).toBeNull();
    expect(legs[1].gapMinutes).toBeGreaterThan(0);
    expect(legs[1].minutes).not.toBeNull();
  });

  it('kézi koordináta: csak Magyarország területén; technikus nem kérhet jelöltlistát', async () => {
    expect(await errorCode(dispatcher.call('setSiteLocation', { siteId: 's-gyor', lat: 52.5, lng: 13.4 }))).toBe('VALIDATION');
    await dispatcher.call('setSiteLocation', { siteId: 's-gyor', lat: 47.68, lng: 17.63 });
    const s = (await adminDb.collection('sites').doc('s-gyor').get()).data()!;
    expect(s.geoStatus).toBe('manual');
    expect(await errorCode(toth.call('travelOptions', { workOrderId: 'wo-minta', date: day }))).toBe('PERMISSION_DENIED');
  });

  it('koordináta-összesítő és tömeges feldolgozás', async () => {
    const before = await dispatcher.call<{ total: number; pending: number; manual: number }>('geocodeStatus', {});
    expect(before.manual).toBe(1);
    expect(before.pending).toBeGreaterThan(0);
    const run = await dispatcher.call<{ geocoded: number; remaining: number }>('geocodeSites', {});
    expect(run.geocoded).toBe(before.pending);
    expect(run.remaining).toBe(0);
    expect((await dispatcher.call<{ pending: number }>('geocodeStatus', {})).pending).toBe(0);
  });
});
