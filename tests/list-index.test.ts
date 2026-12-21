/** Olvasástakarékos listaindex (functions/src/lib/listIndex.ts) és a munkalap megnyitásakori MiniCRM-ellenőrzés. */
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoState, startFakeMiniCrm, type FakeState } from '../scripts/fake-minicrm';
import { workOrderDocId } from '../shared/src/minicrm';
import { INDEX_SHARDS } from '../shared/src/list-index';
import { zonedMs } from '../shared/src/time';
import { EMAIL, adminDb, cleanupClients, client, errorCode, newPecsWorkOrder, reseed, workday, type Client } from './helpers';

let admin: Client;
let dispatcher: Client;
let viewerLike: Client;
let tech: Client;
let server: Server;
let state: FakeState;
const day = workday(3);

async function indexItems(kind: 'workOrders' | 'sites' | 'customers' | 'technicians') {
  const out: Record<string, Record<string, unknown>> = {};
  for (let s = 0; s < INDEX_SHARDS[kind]; s++) Object.assign(out, (await adminDb.collection('listIndex').doc(`${kind}_${s}`).get()).data()?.items ?? {});
  return out;
}

beforeAll(async () => {
  await reseed();
  state = demoState({ day });
  server = await startFakeMiniCrm(state);
  admin = await client(EMAIL.admin);
  dispatcher = await client(EMAIL.dispatcher);
  viewerLike = dispatcher;
  tech = await client(EMAIL.toth);
});
afterAll(async () => {
  await cleanupClients();
  await new Promise((r) => server.close(r));
});

describe('Listaindex', () => {
  it('első felépítés: a teljes gyűjtemény bekerül a szilánkokba; technikus nem frissítheti', async () => {
    expect(await errorCode(tech.call('refreshLists', {}))).toBe('PERMISSION_DENIED');
    const r = await viewerLike.call<{ results: { kind: string; full: boolean; changed: number }[] }>('refreshLists', {});
    expect(r.results.every((x) => x.full)).toBe(true);
    for (const kind of ['workOrders', 'sites', 'customers', 'technicians'] as const) {
      const n = (await adminDb.collection(kind).get()).size;
      expect(Object.keys(await indexItems(kind))).toHaveLength(n);
    }
  });

  it('változás után csak a módosult dokumentum olvasódik be; 30 mp-en belül korlátozva, saját módosítás után kényszerítve', async () => {
    const { id } = await newPecsWorkOrder(dispatcher);
    const skipped = await dispatcher.call<{ results: { skipped: boolean }[] }>('refreshLists', { kinds: ['workOrders'] });
    expect(skipped.results[0].skipped).toBe(true);
    const forced = await dispatcher.call<{ results: { changed: number; full: boolean }[] }>('refreshLists', { kinds: ['workOrders'], force: true });
    expect(forced.results[0].full).toBe(false);
    expect(forced.results[0].changed).toBeGreaterThanOrEqual(1);
    expect(forced.results[0].changed).toBeLessThan(5);
    expect((await indexItems('workOrders'))[id]).toMatchObject({ status: 'unscheduled' });

    await admin.call('deleteWorkOrder', { id });
    expect((await indexItems('workOrders'))[id]).toBeUndefined();
  });

  it('technikus-módosítás: az index frissül, a párosítás-gyorsítótár törlődik', async () => {
    await adminDb.collection('syncState').doc('pairings').set({ rows: [], builtAt: Date.now() });
    await admin.call('setMinicrmPairing', { technicianId: 'u-toth', minicrmUserId: '149700' });
    expect((await adminDb.collection('syncState').doc('pairings').get()).exists).toBe(false);
    await dispatcher.call('refreshLists', { kinds: ['technicians'], force: true });
    expect((await indexItems('technicians'))['u-toth']).toMatchObject({ minicrmUserId: '149700' });
    await admin.call('setMinicrmPairing', { technicianId: 'u-toth', minicrmUserId: null });
  });

  it('a szinkron futás után az index a MiniCRM-munkákat is tartalmazza', async () => {
    await admin.call('setMinicrmPairing', { technicianId: 'u-kovacs', minicrmUserId: '149663' });
    const s = await dispatcher.call<{ errors: string[]; created: number }>('runMinicrmSync', {});
    expect(s.errors).toEqual([]);
    expect((await indexItems('workOrders'))[workOrderDocId('900001', '7000001')]).toMatchObject({ status: 'scheduled' });
  });
});

describe('Munkalap megnyitásakor MiniCRM-ellenőrzés', () => {
  const id = workOrderDocId('900001', '7000001');
  it('változott időpont átjön, futásnapló „Megnyitáskor”; 5 percen belül nem kérdez újra', async () => {
    state.projects.get('900001')!.todos[0].Deadline = `${day} 11:00:00`;
    const before = state.requests.length;
    const r = await dispatcher.call<{ status: string; changed: boolean }>('refreshFromMinicrm', { workOrderId: id });
    expect(r).toMatchObject({ status: 'checked', changed: true });
    expect(state.requests.length).toBeGreaterThan(before);
    const wo = (await adminDb.collection('workOrders').doc(id).get()).data()!;
    expect(wo.activeVisitStart.toMillis()).toBe(zonedMs(day, '11:00'));
    const run = (await adminDb.collection('syncRuns').where('trigger', '==', 'open').get()).docs[0]?.data();
    expect(run).toMatchObject({ projectId: '900001', updated: 1 });

    const again = state.requests.length;
    expect((await dispatcher.call<{ status: string }>('refreshFromMinicrm', { workOrderId: id })).status).toBe('recent');
    expect(state.requests.length).toBe(again);
  });

  it('nem MiniCRM-munkánál nem kérdez; technikus nem hívhatja', async () => {
    const { id: own } = await newPecsWorkOrder(dispatcher);
    expect((await dispatcher.call<{ status: string }>('refreshFromMinicrm', { workOrderId: own })).status).toBe('skip');
    expect(await errorCode(tech.call('refreshFromMinicrm', { workOrderId: id }))).toBe('PERMISSION_DENIED');
  });

  it('változatlan adatlapnál nincs írás és nincs futásnapló-sor', async () => {
    await adminDb.collection('workOrders').doc(id).update({ 'external.checkedAt': null });
    const runsBefore = (await adminDb.collection('syncRuns').get()).size;
    const r = await dispatcher.call<{ status: string; changed: boolean }>('refreshFromMinicrm', { workOrderId: id });
    expect(r).toMatchObject({ status: 'checked', changed: false });
    expect((await adminDb.collection('syncRuns').get()).size).toBe(runsBefore);
  });
});
