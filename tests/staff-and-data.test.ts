/** R-01, R-02, R-03, R-23: munkatársak, törzsadat-szabályok. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDoc, collection, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { EMAIL, adminDb, cleanupClients, client, errorCode, reseed, type Client } from './helpers';
import { auth as adminAuth } from '../scripts/admin-env';

let admin: Client;
let dispatcher: Client;
let toth: Client;

beforeAll(async () => {
  await reseed();
  admin = await client(EMAIL.admin);
  dispatcher = await client(EMAIL.dispatcher);
  toth = await client(EMAIL.toth);
});
afterAll(cleanupClients);

describe('Munkatársak (R-01, R-02)', () => {
  it('admin meghív munkatársat több szerepkörrel; meghívó levél jelszóbeállító linkkel', async () => {
    const r = await admin.call<{ uid: string }>('inviteStaff', { email: 'uj.kollega@fieldfact-demo.example.test', displayName: 'Új Kolléga', roles: ['dispatcher', 'technician'] });
    const u = (await adminDb.collection('users').doc(r.uid).get()).data()!;
    expect(u.roles).toEqual(['dispatcher', 'technician']);
    expect((await adminDb.collection('technicians').doc(r.uid).get()).exists).toBe(true);
    const mail = (await adminDb.collection('mail').where('to', '==', 'uj.kollega@fieldfact-demo.example.test').get()).docs[0].data();
    expect(mail.kind).toBe('staff_invite');
    expect(mail.text).toMatch(/\/jelszo-beallitas\?oobCode=/);
    expect(await errorCode(admin.call('inviteStaff', { email: 'uj.kollega@fieldfact-demo.example.test', displayName: 'X', roles: ['technician'] }))).toBe('ALREADY_EXISTS');
  });
  it('Megtekintő: mindent olvas, semmit nem ír; az e-mail-cím utólag megadható, levél nélkül', async () => {
    const r = await admin.call<{ uid: string }>('inviteStaff', { email: 'megtekinto@fieldfact-demo.example.test', displayName: 'Manager', roles: ['viewer'] });
    await adminAuth.updateUser(r.uid, { password: 'Demo1234!' });
    const viewer = await client('megtekinto@fieldfact-demo.example.test');
    expect((await getDoc(doc(viewer.db, 'workOrders', 'wo-minta'))).exists()).toBe(true);
    expect(await errorCode(addDoc(collection(viewer.db, 'customers'), { name: 'Nem írhat', searchText: '' }))).toBe('permission-denied');
    expect(await errorCode(viewer.call('updateStaff', { uid: r.uid, roles: ['admin'] }))).toBe('PERMISSION_DENIED');
    // e-mail-cím módosítása (pl. e-mail nélkül felvett technikusnál): levél nem megy
    const before = (await adminDb.collection('mail').get()).size;
    await admin.call('updateStaff', { uid: r.uid, email: 'uj.cim@fieldfact-demo.example.test' });
    expect((await adminAuth.getUser(r.uid)).email).toBe('uj.cim@fieldfact-demo.example.test');
    expect((await adminDb.collection('users').doc(r.uid).get()).data()!.email).toBe('uj.cim@fieldfact-demo.example.test');
    expect((await adminDb.collection('mail').get()).size).toBe(before);
    expect(await errorCode(admin.call('updateStaff', { uid: r.uid, email: EMAIL.dispatcher }))).toBe('ALREADY_EXISTS');
  });
  it('nem admin nem hívhat meg és nem módosíthat szerepkört', async () => {
    expect(await errorCode(dispatcher.call('inviteStaff', { email: 'x@fieldfact-demo.example.test', displayName: 'X', roles: ['admin'] }))).toBe('PERMISSION_DENIED');
    expect(await errorCode(toth.call('updateStaff', { uid: 'u-toth', roles: ['admin'] }))).toBe('PERMISSION_DENIED');
  });
  it('jövőbeli kiszállással rendelkező technikus nem tiltható le; a letiltott felhasználó nem fér hozzá', async () => {
    expect(await errorCode(admin.call('updateStaff', { uid: 'u-kovacs', active: false }))).toBe('HAS_FUTURE_VISITS');
    await admin.call('updateStaff', { uid: 'u-nagy', active: false });
    expect(await errorCode(client(EMAIL.nagy))).toMatch(/user-disabled/);
    const ev = (await adminDb.collection('events').where('type', '==', 'STAFF_UPDATED').get()).docs.map((d) => d.data().message);
    expect(ev.join(' ')).toContain('hozzáférés letiltva');
  });
  it('admin a saját admin jogát nem veheti el', async () => {
    expect(await errorCode(admin.call('updateStaff', { uid: 'u-admin', roles: ['dispatcher'] }))).toBe('VALIDATION');
  });
});

describe('Törzsadatok és Security Rules (R-03, R-23)', () => {
  it('munkaszervező ügyfelet, objektumot, kapcsolattartót hoz létre; technikus nem', async () => {
    const c = await addDoc(collection(dispatcher.db, 'customers'), { name: 'Teszt Kft.', searchText: 'teszt kft.' });
    await addDoc(collection(dispatcher.db, 'sites'), { customerId: c.id, customerName: 'Teszt Kft.', name: 'Teszt telephely', postalCode: '7622', city: 'Pécs', street: 'Próba u. 2.', searchText: 'teszt' });
    await addDoc(collection(dispatcher.db, 'contacts'), { customerId: c.id, name: 'Teszt Elek', email: 'teszt.elek@pelda.example.test' });
    expect(await errorCode(addDoc(collection(toth.db, 'customers'), { name: 'Rossz', searchText: '' }))).toBe('permission-denied');
  });
  it('validáció: hibás irányítószám és nem létező ügyfél elutasítva', async () => {
    expect(await errorCode(addDoc(collection(dispatcher.db, 'sites'), { customerId: 'c-pelda', customerName: 'x', name: 'x', postalCode: '762', city: 'Pécs', street: 'x', searchText: '' }))).toBe('permission-denied');
    expect(await errorCode(addDoc(collection(dispatcher.db, 'contacts'), { customerId: 'nincs', name: 'x', email: 'a@b.hu' }))).toBe('permission-denied');
  });
  it('a kapcsolattartónak az objektum ügyfeléhez kell tartoznia', async () => {
    expect(await errorCode(dispatcher.call('createWorkOrder', { siteId: 's-pecs', serviceId: 'fire-maintenance', contactId: 'k-varga' }))).toBe('VALIDATION');
  });
  it('munkalap és kiszállás kliensről nem írható; beállítást csak admin módosít', async () => {
    expect(await errorCode(updateDoc(doc(dispatcher.db, 'workOrders', 'wo-minta'), { status: 'completed' }))).toBe('permission-denied');
    expect(await errorCode(setDoc(doc(dispatcher.db, 'skills', 'x'), { name: 'X' }))).toBe('permission-denied');
    await setDoc(doc(admin.db, 'skills', 'x'), { name: 'Új kompetencia' });
    expect((await getDoc(doc(toth.db, 'skills', 'x'))).data()?.name).toBe('Új kompetencia');
  });
  it('munkalap-sorszám folytonos', async () => {
    const a = await dispatcher.call<{ number: string }>('createWorkOrder', { siteId: 's-pecs', serviceId: 'fire-maintenance', contactId: 'k-kiss' });
    const b = await dispatcher.call<{ number: string }>('createWorkOrder', { siteId: 's-pecs', serviceId: 'fire-maintenance', contactId: 'k-kiss' });
    expect(Number(b.number.slice(-4))).toBe(Number(a.number.slice(-4)) + 1);
  });
});
