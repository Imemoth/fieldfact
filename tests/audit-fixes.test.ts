/**
 * A záró audit megállapításainak regressziós tesztjei (docs/FINAL-REPORT.md) és az ügyfél saját
 * sikeres átütemezése/lemondása (R-12, A-06 ügyféloldali ága).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore';
import { EMAIL, adminDb, at, capacityOf, cleanupClients, client, errorCode, newPecsWorkOrder, reseed, sendLinkAndGetToken, workday, type Client } from './helpers';

let dispatcher: Client;
let admin: Client;
let pub: Client;

beforeAll(async () => {
  await reseed();
  dispatcher = await client(EMAIL.dispatcher);
  admin = await client(EMAIL.admin);
  pub = await client();
});
afterAll(cleanupClients);

describe('Ügyfél saját módosítása a linken (R-12, A-06)', () => {
  it('24 órán túl az ügyfél átütemez, majd lemond; a régi kapacitás mindkét esetben felszabadul', async () => {
    const d1 = workday(4);
    const d2 = workday(5);
    const w = await newPecsWorkOrder(dispatcher);
    const token = await sendLinkAndGetToken(dispatcher, w.id);
    const first = await pub.call<{ rescheduled: boolean }>('publicLinkBook', { token, start: at(d1, '09:00') });
    expect(first.rescheduled).toBe(false);
    const visitId = (await adminDb.collection('workOrders').doc(w.id).get()).data()!.activeVisitId;
    expect((await capacityOf('u-toth', d1)).map((b) => b.visitId)).toContain(visitId);

    const moved = await pub.call<{ rescheduled: boolean; start: number }>('publicLinkBook', { token, start: at(d2, '10:00') });
    expect(moved.rescheduled).toBe(true);
    expect((await capacityOf('u-toth', d1)).map((b) => b.visitId)).not.toContain(visitId);
    expect((await capacityOf('u-toth', d2)).some((b) => b.start === at(d2, '10:00'))).toBe(true);

    await pub.call('publicLinkCancel', { token });
    expect((await capacityOf('u-toth', d2)).some((b) => b.start === at(d2, '10:00'))).toBe(false);
    expect((await adminDb.collection('workOrders').doc(w.id).get()).data()!.status).toBe('unscheduled');
    const ev = await adminDb.collection('events').where('workOrderId', '==', w.id).get();
    const actors = ev.docs.map((e) => e.data()).filter((e) => e.actor.type === 'customer').map((e) => e.actor.name);
    expect(actors.length).toBeGreaterThanOrEqual(3);
    expect(actors.every((n) => n === 'Kiss Katalin (ügyféllink)')).toBe(true);
  });

  it('(audit #5) a legkorábbi felkínált időpont is több mint 24 órával később kezdődik, így módosítható marad', async () => {
    const w = await newPecsWorkOrder(dispatcher);
    const token = await sendLinkAndGetToken(dispatcher, w.id);
    const slots = await pub.call<{ slots: { start: number }[] }>('publicLinkSlots', { token });
    expect(slots.slots.length).toBeGreaterThan(0);
    expect(Math.min(...slots.slots.map((s) => s.start)) - Date.now()).toBeGreaterThan(24 * 3600_000);
  });
});

describe('Audit-javítások', () => {
  it('(#1) címzettváltáskor a korábbi kapcsolattartó linkje visszavonódik, a napló rögzíti a változást', async () => {
    const w = await newPecsWorkOrder(dispatcher);
    const oldToken = await sendLinkAndGetToken(dispatcher, w.id);
    await dispatcher.call('updateWorkOrder', { id: w.id, contactId: 'k-fekete' });
    expect((await pub.call<{ state: string }>('publicLinkContext', { token: oldToken })).state).toBe('revoked');
    expect(await errorCode(pub.call('publicLinkBook', { token: oldToken, start: at(workday(6), '09:00') }))).toBe('LINK_REVOKED');
    const links = await adminDb.collection('bookingLinks').where('workOrderId', '==', w.id).get();
    expect(links.docs.every((l) => l.data().revokedAt !== null)).toBe(true);
    const ev = await adminDb.collection('events').where('workOrderId', '==', w.id).where('type', '==', 'WORK_ORDER_UPDATED').get();
    expect(ev.docs[0].data().message).toContain('Kiss Katalin → Fekete Ferenc');
    // Az új címzett új linket kap, és azzal foglalhat
    const newToken = await sendLinkAndGetToken(dispatcher, w.id);
    expect((await pub.call<{ state: string }>('publicLinkContext', { token: newToken })).state).toBe('active');
  });

  it('(#2) a szerepkör elvétele a Security Rulesban azonnal hat, a régi ID tokennel is', async () => {
    const kovacs = await client(EMAIL.kovacs);
    expect((await getDocs(collection(kovacs.db, 'customers'))).size).toBeGreaterThan(0);
    await admin.call('updateStaff', { uid: 'u-kovacs', roles: ['technician'] });
    await expect(getDocs(collection(kovacs.db, 'customers'))).rejects.toMatchObject({ code: 'permission-denied' });
    await admin.call('updateStaff', { uid: 'u-kovacs', roles: ['dispatcher', 'technician'] });
  });

  it('(#7) hivatkozott kompetencia és terület kliensről nem törölhető', async () => {
    await expect(deleteDoc(doc(admin.db, 'skills', 'fire'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteDoc(doc(admin.db, 'areas', 'pecs'))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('(#8) a technikusi profil nem szűkíthető úgy, hogy meglévő jövőbeli foglalás szabálytalanná váljon', async () => {
    const t = (await adminDb.collection('technicians').doc('u-kovacs').get()).data()!;
    const base = { uid: 'u-kovacs', areaIds: t.areaIds, skillIds: t.skillIds, workingHours: t.workingHours };
    const err = (await dispatcher.call('saveTechnicianProfile', { ...base, skillIds: ['fire'] }).catch((e: unknown) => e)) as { details?: { code?: string }; message?: string };
    expect(err.details?.code).toBe('VALIDATION');
    expect(String(err.message)).toMatch(/FF-\d{4}-0002/);
    expect((await adminDb.collection('technicians').doc('u-kovacs').get()).data()!.skillIds).toEqual(t.skillIds);
    // változatlan / bővített profil menthető
    await dispatcher.call('saveTechnicianProfile', { ...base, skillIds: [...t.skillIds, 'cctv'] });
  });

  it('(#9) objektum nem rögzíthető hamis ügyfélnévvel', async () => {
    const site = { customerId: 'c-pelda', customerName: 'HAMIS Kft.', name: 'Teszt objektum', postalCode: '7622', city: 'Pécs', street: 'Teszt u. 1.', accessNotes: '', searchText: 'teszt' };
    await expect(setDoc(doc(dispatcher.db, 'sites', 's-hamis'), site)).rejects.toMatchObject({ code: 'permission-denied' });
    await setDoc(doc(dispatcher.db, 'sites', 's-valodi'), { ...site, customerName: 'Példa Üzletlánc Kft.' });
  });
});
