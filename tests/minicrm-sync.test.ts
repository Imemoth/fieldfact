/** MiniCRM Munkalap → FieldFact szinkron (docs/MINICRM-SYNC.md), hamis MiniCRM szerverrel. */
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_AUTH, demoState, startFakeMiniCrm, type FakeState } from '../scripts/fake-minicrm';
import { MINICRM_SERVICES, workOrderDocId } from '../shared/src/minicrm';
import { orderTargets } from '../server/src/minicrmSync';
import { miniCrmClient } from '../server/src/lib/minicrmClient';
import { zonedMs } from '../shared/src/time';
import { BASE_URL, EMAIL, adminDb, capacityOf, cleanupClients, client, errorCode, reseed, workday, type Client } from './helpers';

let admin: Client;
let dispatcher: Client;
let kovacs: Client;
let toth: Client;
let server: Server;
let state: FakeState;
const day = workday(3);
const WEBHOOK = `${BASE_URL}/minicrm/webhook`;
const wo = async (p: string, t: string) => (await adminDb.collection('workOrders').doc(workOrderDocId(p, t)).get()).data();
type Summary = { created: number; updated: number; unchanged: number; cancelled: number; locked: number; warnings: string[]; errors: string[]; runId: string };
const sync = (c: Client = dispatcher, data: Record<string, unknown> = {}) => c.call<Summary>('runMinicrmSync', data);

beforeAll(async () => {
  await reseed();
  state = demoState({ day });
  server = await startFakeMiniCrm(state);
  admin = await client(EMAIL.admin);
  dispatcher = await client(EMAIL.dispatcher);
  kovacs = await client(EMAIL.kovacs);
  toth = await client(EMAIL.toth);
});
afterAll(async () => {
  await cleanupClients();
  await new Promise((r) => server.close(r));
});

describe('MiniCRM szinkron', () => {
  it('párosítás: csak admin; azonos MiniCRM felhasználó nem párosítható kétszer', async () => {
    expect(await errorCode(dispatcher.call('setMinicrmPairing', { technicianId: 'u-kovacs', minicrmUserId: '149663' }))).toBe('PERMISSION_DENIED');
    await admin.call('setMinicrmPairing', { technicianId: 'u-kovacs', minicrmUserId: '149663' });
    expect(await errorCode(admin.call('setMinicrmPairing', { technicianId: 'u-toth', minicrmUserId: '149663' }))).toBe('ALREADY_EXISTS');
    expect(await errorCode(admin.call('setMinicrmPairing', { technicianId: 'u-toth', minicrmUserId: 'abc' }))).toBe('VALIDATION');
    expect((await adminDb.collection('technicians').doc('u-kovacs').get()).data()!.minicrmUserId).toBe('149663');
  });

  it('technikus nem indíthat szinkront', async () => {
    expect(await errorCode(toth.call('runMinicrmSync', {}))).toBe('PERMISSION_DENIED');
  });

  it('első futás: terepi teendők munkalappá válnak, GPS-ág és adminisztratív teendő kimarad', async () => {
    const s = await sync();
    expect(s.errors).toEqual([]);
    expect(s.created).toBe(3);
    const a = (await wo('900001', '7000001'))!;
    expect(a.status).toBe('scheduled');
    expect(a.activeTechnicianId).toBe('u-kovacs');
    expect(a.activeVisitStart.getTime()).toBe(zonedMs(day, '08:00'));
    expect(a.external).toMatchObject({ source: 'minicrm', projectId: '900001', todoId: '7000001', todoType: 'Javítás' });
    const v = (await adminDb.collection('visits').doc(a.activeVisitId).get()).data()!;
    expect(v.end.getTime() - v.start.getTime()).toBe(120 * 60_000);
    expect((await capacityOf('u-kovacs', day)).map((b) => b.visitId)).toContain(a.activeVisitId);
    // párosítatlan felhasználó + csak határnap → ütemezésre vár, figyelmeztetéssel
    const b = (await wo('900002', '7000002'))!;
    expect(b.status).toBe('unscheduled');
    expect(s.warnings.join(' ')).toContain('Párosítatlan MiniCRM felhasználó #999999');
    expect(await wo('900003', '7000003')).toBeUndefined(); // Számlázandó munkalap típus
    // terepi teendő nélkül is megjelenik, kiosztatlanként
    expect((await wo('900003', '0'))!).toMatchObject({ status: 'unscheduled', activeTechnicianId: null });
    expect(await wo('900004', '7000004')).toBeUndefined(); // GPS-ág
    const run = (await adminDb.collection('syncRuns').doc(s.runId).get()).data()!;
    expect(run).toMatchObject({ trigger: 'manual', created: 3, ok: true });
  });

  it('személyes adat nem kerül át, és ügyfélnek nem megy levél', async () => {
    const docs = [
      ...(await adminDb.collection('workOrders').where('external.source', '==', 'minicrm').get()).docs,
      ...(await adminDb.collection('visits').where('source', '==', 'minicrm').get()).docs,
      ...(await adminDb.collection('customers').where('source', '==', 'minicrm').get()).docs,
      ...(await adminDb.collection('sites').where('source', '==', 'minicrm').get()).docs,
    ];
    const all = JSON.stringify(docs.map((d) => d.data()));
    for (const bad of ['Minta Péter', '+3630', 'example.test', 'Teszt Személynév']) expect(all).not.toContain(bad);
    expect(all).toContain('Minta Oktatási Központ Kft.'); // cégnév átkerül
    expect(all).toContain('Teszt Magánszemély'); // magánszemély neve átkerül (2026-12-21 döntés)
    expect((await adminDb.collection('mail').where('workOrderId', '==', workOrderDocId('900001', '7000001')).get()).size).toBe(0);
  });

  it('ismételt futás nem duplikál (azonos azonosító, változatlan tartalom)', async () => {
    const before = (await adminDb.collection('workOrders').where('external.source', '==', 'minicrm').get()).size;
    const s = await sync();
    expect(s).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    expect((await adminDb.collection('workOrders').where('external.source', '==', 'minicrm').get()).size).toBe(before);
  });

  it('munkatípusok: mindenből egy, a beállított értéket a szinkron nem írja felül, de a várakozó munkára alkalmazza', async () => {
    const mine = (await adminDb.collection('services').where('source', '==', 'minicrm').get()).docs;
    expect(mine.map((d) => d.id).sort()).toEqual(MINICRM_SERVICES.map((x) => x.id).sort());
    const before = (await wo('900002', '7000002'))!;
    const ref = adminDb.collection('services').doc(before.serviceId);
    const orig = (await ref.get()).data()!;
    await ref.update({ durationMinutes: 75, travelBufferMinutes: 20, requiredSkillIds: ['alarm'] });
    await sync();
    expect((await ref.get()).data()).toMatchObject({ durationMinutes: 75, travelBufferMinutes: 20, requiredSkillIds: ['alarm'] });
    const after = (await wo('900002', '7000002'))!;
    expect(after.snapshot).toMatchObject({ durationMinutes: 75, travelBufferMinutes: 20, requiredSkillIds: ['alarm'] });
    await ref.update({ durationMinutes: orig.durationMinutes, travelBufferMinutes: 0, requiredSkillIds: [] });
    await sync();
  });

  it('teljes futás sorrendje: új adatlapok előre, utána a legrégebben ellenőrzöttek (körforgás)', async () => {
    const t = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
    const known = new Set(['a', 'b', 'e']);
    expect(orderTargets(t, known, { a: 3000, b: 1000, c: 2000, e: 5000 }).map((x) => x.id)).toEqual(['d', 'b', 'c', 'a', 'e']);
    expect(orderTargets(t, known, {}).map((x) => x.id)).toEqual(['c', 'd', 'a', 'b', 'e']);
    const checked = async () => (await adminDb.collection('syncState').doc('minicrm').get()).data()!.checked as Record<string, number>;
    const before = await checked();
    expect(Object.keys(before)).toEqual(expect.arrayContaining(['900001', '900002', '900003']));
    await sync();
    expect((await checked())['900001']).toBeGreaterThan(before['900001']);
    // Az előző futás óta módosult adatlap a sor elejére kerül, és ez akkor is megmarad, ha nem fér az időkeretbe.
    const { runMinicrmSyncOnce } = await import('../server/src/minicrmSync');
    for (const [id, p] of state.projects) p.UpdatedAt = id === '900002' ? '9999-01-01 00:00:00' : '2020-01-01 00:00:00';
    const asked: string[] = [];
    const real = miniCrmClient({ baseUrl: 'http://127.0.0.1:9988', ...FAKE_AUTH });
    await runMinicrmSyncOnce({ trigger: 'manual', actorName: 'teszt', api: { ...real, getProject: (id) => (asked.push(id), real.getProject(id)) } });
    expect(asked[0]).toBe('900002');
    for (const p of state.projects.values()) delete p.UpdatedAt;
    await sync(); // a helyi futás más MiniCRM-címmel képzett linkjeinek visszaállítása
  });

  it('időpont-módosítás a MiniCRM-ben → a kiszállás átkerül, a kapacitás követi', async () => {
    state.projects.get('900001')!.todos[0].Deadline = `${day} 11:00:00`;
    const s = await sync();
    expect(s.updated).toBe(1);
    const a = (await wo('900001', '7000001'))!;
    expect(a.activeVisitStart.getTime()).toBe(zonedMs(day, '11:00'));
    expect((await capacityOf('u-kovacs', day)).find((b) => b.visitId === a.activeVisitId)!.start).toBe(zonedMs(day, '11:00'));
  });

  it('párosítás után a korábban várakozó munka beütemeződik', async () => {
    await admin.call('setMinicrmPairing', { technicianId: 'u-toth', minicrmUserId: '999999' });
    state.projects.get('900002')!.todos[0].Deadline = `${day} 13:00:00`;
    await sync();
    const b = (await wo('900002', '7000002'))!;
    expect(b).toMatchObject({ status: 'scheduled', activeTechnicianId: 'u-toth' });
    const v = (await adminDb.collection('visits').doc(b.activeVisitId).get()).data()!;
    expect(v.end.getTime() - v.start.getTime()).toBe(180 * 60_000);
  });

  it('a technikus látja és elvégezheti; lezáráskor nem megy ügyféllevél; a szinkron utána nem írja felül', async () => {
    const a = (await wo('900001', '7000001'))!;
    await kovacs.call('startVisit', { visitId: a.activeVisitId });
    await kovacs.call('completeVisit', { visitId: a.activeVisitId, workDone: 'Érzékelő cserélve.', outcome: 'done' });
    expect((await wo('900001', '7000001'))!.status).toBe('completed');
    expect((await adminDb.collection('mail').where('workOrderId', '==', workOrderDocId('900001', '7000001')).get()).size).toBe(0);
    state.projects.get('900001')!.todos[0].Deadline = `${day} 14:00:00`;
    const s = await sync();
    expect(s.locked).toBe(1);
    expect((await wo('900001', '7000001'))!.status).toBe('completed');
  });

  it('foglalási link nem küldhető szinkronizált munkalaphoz', async () => {
    expect(await errorCode(dispatcher.call('sendBookingLink', { workOrderId: workOrderDocId('900002', '7000002') }))).toBe('VALIDATION');
  });

  it('teendő lezárása a MiniCRM-ben → a munkalap visszavonva, a kapacitás felszabadul', async () => {
    const b = (await wo('900002', '7000002'))!;
    state.projects.get('900002')!.todos[0].Status = 'Closed';
    const s = await sync();
    expect(s.cancelled).toBe(1);
    expect((await wo('900002', '7000002'))!.status).toBe('cancelled');
    expect((await capacityOf('u-toth', day)).map((x) => x.visitId)).not.toContain(b.activeVisitId);
    expect((await adminDb.collection('visits').doc(b.activeVisitId).get()).data()!.status).toBe('cancelled');
  });

  it('újranyitott teendő visszaállítja a munkalapot (nem hoz létre újat)', async () => {
    state.projects.get('900002')!.todos[0].Status = 'Open';
    const s = await sync();
    expect(s.created).toBe(0);
    expect((await wo('900002', '7000002'))!.status).toBe('scheduled');
  });

  it('adatlap kikerül a „Telepítőhöz rendelve” státuszból → a nem elkezdett munka visszavonva', async () => {
    state.projects.get('900002')!.StatusId = '4041';
    const s = await sync();
    expect(s.cancelled).toBe(1);
    expect((await wo('900002', '7000002'))!.cancelReason).toContain('kikerült');
  });

  it('a MiniCRM-ben befejezett munka „Befejezve” lesz, a kiszállása megmarad, és nem kerül vissza a várólistára', async () => {
    const add = (id: string, todoId: string) => {
      const p = structuredClone(state.projects.get('900001')!);
      Object.assign(p, { Id: id, IngatlanCime: `7300 Komló, Kész utca ${id}`, todos: [{ ...p.todos[0], Id: todoId, Status: 'Open', Deadline: `${day} 13:00:00` }] });
      state.projects.set(id, p);
      return p;
    };
    const finish = { AMunkaAllapota: 'Befejezett', KarbantartasKezdete: `${day} 13:30:00`, KarbantartasBefejezese: `${day} 14:00:00`, MunjkatVegzoNeve: (await wo('900001', '7000001'))!.external.minicrmUserId };
    const a = add('900021', '7000021');
    const b = add('900022', '7000022');
    await sync();
    const visitOf = async (id: string) => (await adminDb.collection('visits').where('workOrderId', '==', id).get()).docs.map((d) => d.data());
    expect((await wo('900021', '7000021'))!.status).toBe('scheduled');

    // 1. a teendő lezárása és a „Befejezett” állapot közt futott egy szinkron: a tévesen kiosztatlan munka rendeződik
    a.todos[0].Status = 'Closed';
    await sync();
    expect((await wo('900021', '0'))!.status).toBe('unscheduled');
    Object.assign(a, finish);
    // 2. egyszerre lezárva, és az adatlap már ki is került a „Telepítőhöz rendelve” státuszból
    b.todos[0].Status = 'Closed';
    Object.assign(b, finish, { AMunkaAllapota: '8894', StatusId: '4041' });
    const s = await sync();
    expect(s.errors).toEqual([]);
    expect(await wo('900021', '0')).toMatchObject({ status: 'cancelled', cancelReason: expect.stringContaining('befejeződött') });
    for (const [p, t] of [['900021', '7000021'], ['900022', '7000022']]) {
      const w = (await wo(p, t))!;
      expect(w).toMatchObject({ status: 'completed', cancelReason: null, activeVisitId: null });
      const vs = await visitOf(workOrderDocId(p, t));
      expect(vs).toHaveLength(1);
      expect(vs[0]).toMatchObject({ status: 'completed', outcome: 'done', technicianId: 'u-kovacs', localDate: day });
      expect(vs[0].start.getTime()).toBe(zonedMs(day, '13:00'));
      expect(vs[0].startedAt.getTime()).toBe(zonedMs(day, '13:30'));
      expect(vs[0].finishedAt.getTime()).toBe(zonedMs(day, '14:00'));
    }
    expect(await wo('900022', '0')).toBeUndefined();

    // 3. ismételt futás nem változtat
    const again = await sync();
    expect([again.created, again.updated, again.cancelled]).toEqual([0, 0, 0]);
    state.projects.delete('900021');
    state.projects.delete('900022');
  });

  it('a FieldFactben felvett időpontot a szinkron megtartja, amíg a MiniCRM nem ad újat', async () => {
    const add = (id: string, todos: unknown[]) => state.projects.set(id, { ...structuredClone(state.projects.get('900001')!), Id: id, StatusId: '3615', AMunkaAllapota: '', todos } as never);
    const todo = (Id: string, time: string) => ({ Id, Status: 'Open', Deadline: `${day} ${time}`, UserId: '149663', Type: '1049', Duration: '60', Comment: '' });
    const free = workday(6);
    const visitOf = async (p: string, t: string) => {
      const w = (await wo(p, t))!;
      return w.activeVisitId ? (await adminDb.collection('visits').doc(w.activeVisitId).get()).data()! : null;
    };
    add('900030', []);
    add('900031', [todo('7000031', '16:00:00')]);
    await sync();
    // kiosztatlan munka kézi időpontja; MiniCRM-időpont kézi áttétele
    await dispatcher.call('scheduleVisit', { workOrderId: workOrderDocId('900030', '0'), technicianId: 'u-toth', start: zonedMs(free, '09:00') });
    await dispatcher.call('scheduleVisit', { workOrderId: workOrderDocId('900031', '7000031'), technicianId: 'u-toth', start: zonedMs(free, '12:00') });
    for (const id of ['900030', '900031']) state.projects.get(id)!.IngatlanCime = '7621 Pécs, Új utca 5';
    await sync();
    for (const [p, t, time] of [['900030', '0', '09:00'], ['900031', '7000031', '12:00']]) {
      expect((await wo(p, t))!).toMatchObject({ status: 'scheduled', activeTechnicianId: 'u-toth' });
      const v = (await visitOf(p, t))!;
      expect(v.status).toBe('scheduled');
      expect(v.start.getTime()).toBe(zonedMs(free, time));
      expect(v.snapshot.siteAddress).toContain('Új utca 5');
    }
    // csak határnapos teendő: a kézi időpont marad, nincs második munka
    state.projects.get('900030')!.todos = [todo('7000030', '23:59:00')] as never;
    await sync();
    expect((await wo('900030', '0'))!.status).toBe('scheduled');
    expect(await wo('900030', '7000030')).toBeUndefined();
    // konkrét MiniCRM-időpont: az az irányadó
    state.projects.get('900030')!.todos = [todo('7000030', '17:00:00')] as never;
    state.projects.get('900031')!.todos = [todo('7000031', '18:00:00')] as never;
    await sync();
    expect((await wo('900030', '0'))!.status).toBe('cancelled');
    expect((await visitOf('900030', '7000030'))!.start.getTime()).toBe(zonedMs(day, '17:00'));
    expect((await visitOf('900031', '7000031'))!.start.getTime()).toBe(zonedMs(day, '18:00'));
    for (const id of ['900030', '900031']) state.projects.delete(id);
    await sync();
  });

  it('a MiniCRM-ben törölt adatlap (Deleted = 1) nem jön át, a már átvett munkája visszavonva', async () => {
    state.projects.get('900003')!.Deleted = '1';
    const before = await wo('900003', '0');
    const s = await sync();
    expect(s.created).toBe(0);
    expect(before).toBeDefined();
    expect((await wo('900003', '0'))!.status).toBe('cancelled');
    delete state.projects.get('900003')!.Deleted;
  });

  it('a FieldFactben (adminként) törölt MiniCRM-munkát a szinkron nem hozza vissza', async () => {
    const admin = await client(EMAIL.admin);
    const id = workOrderDocId('900003', '0');
    const before = await wo('900003', '0');
    expect(before).toBeDefined();
    await admin.call('deleteWorkOrder', { id });
    expect(await wo('900003', '0')).toBeUndefined();
    const s = await sync();
    expect(s.created).toBe(0);
    expect(await wo('900003', '0')).toBeUndefined();
    expect((await adminDb.collection('minicrmDeleted').doc(id).get()).exists).toBe(true);
  });

  it('webhook (Make.com / MiniCRM formátum): token nélkül 401, helyes tokennel egy adatlap szinkronja', async () => {
    state.projects.set('900005', { ...state.projects.get('900003')!, Id: '900005', StatusId: '3615', todos: [{ Id: '7000005', Status: 'Open', Deadline: `${day} 15:00:00`, UserId: '149663', Type: '1049', Duration: '240', Comment: 'x' }] });
    const payload = { Id: '900005', Type: 'Project', Data: { Id: '900005', CategoryId: '71', StatusId: '3615', ContactId: '500001', IngatlanCime: '2120 Dunakeszi, Próba utca 9', Tema7: '170005', Name: 'Személynév' } };
    const bad = await fetch(`${WEBHOOK}?token=rossz`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect(bad.status).toBe(401);
    const other = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FieldFact-Token': 'demo-webhook-token' }, body: JSON.stringify({ Id: '1', Data: { Id: '1', CategoryId: '73' } }) });
    expect((await other.json()).ignored).toBeTruthy();
    const ok = await fetch(`${WEBHOOK}?token=demo-webhook-token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.created).toBe(1);
    const w = (await wo('900005', '7000005'))!;
    expect(w).toMatchObject({ status: 'scheduled', activeTechnicianId: 'u-kovacs' });
    expect(JSON.stringify(w)).not.toContain('Személynév');
    // a MiniCRM-be semmi nem ír
    expect(state.requests.every((r) => r.startsWith('GET '))).toBe(true);
  });
});
