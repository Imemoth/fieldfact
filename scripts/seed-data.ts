/**
 * Demóadatok betöltése a HELYI EMULÁTORBA (szintetikus adatok, D-21).
 *   npm run seed            – törli az emulátor adatait és újratölti
 * Minden demófiók jelszava: Demo1234!
 */
import { Timestamp } from 'firebase-admin/firestore';
import { PROJECT_ID, USE_EMULATOR, createStaff, db } from './admin-env';
import { addDays, localDateOf, zonedMs, isoWeekday } from '../shared/src/time';
import { normalizeSearch } from '../shared/src/text';

const PASSWORD = 'Demo1234!';
const FS = process.env.FIRESTORE_EMULATOR_HOST!;
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST!;

async function clear() {
  const r1 = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  const r2 = await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!r1.ok || !r2.ok) throw new Error(`Emulátor törlés sikertelen (${r1.status}/${r2.status}). Fut az emulátor?`);
}

const ts = (ms: number) => Timestamp.fromMillis(ms);
/** A következő munkanap (hétfő–péntek) a megadott naptól. */
function nextWeekday(from: string): string {
  let d = from;
  while (isoWeekday(d) > 5) d = addDays(d, 1);
  return d;
}

export async function seedDemo(opts: { quiet?: boolean } = {}) {
  if (!USE_EMULATOR) throw new Error('A seed csak emulátorra futtatható.');
  await clear();
  const now = Date.now();
  const today = localDateOf(now);

  // ---- Beállítások ----
  const skills = { fire: 'Tűzjelző rendszer', hvac: 'Klíma és szellőzés', cctv: 'Kamerarendszer', access: 'Beléptető rendszer' };
  for (const [id, name] of Object.entries(skills)) await db.collection('skills').doc(id).set({ name });
  const areas = {
    pecs: { name: 'Pécs és környéke', postalCodes: Array.from({ length: 15 }, (_, i) => String(7621 + i)) },
    budapest: { name: 'Budapest', postalCodes: ['1011', '1051', '1052', '1055', '1061', '1071', '1082', '1095', '1117', '1133', '1138', '1145'] },
    gyor: { name: 'Győr', postalCodes: Array.from({ length: 10 }, (_, i) => String(9021 + i)) },
  };
  for (const [id, a] of Object.entries(areas)) await db.collection('areas').doc(id).set(a);
  const services = {
    'fire-maintenance': { name: 'Tűzjelző rendszer éves karbantartása', durationMinutes: 60, travelBufferMinutes: 30, requiredSkillIds: ['fire'], active: true },
    'hvac-service': { name: 'Klímaberendezés szervize', durationMinutes: 90, travelBufferMinutes: 30, requiredSkillIds: ['hvac'], active: true },
    'cctv-extension': { name: 'Kamerarendszer bővítése beléptetővel', durationMinutes: 120, travelBufferMinutes: 45, requiredSkillIds: ['cctv', 'access'], active: true },
  };
  for (const [id, s] of Object.entries(services)) await db.collection('services').doc(id).set(s);

  // ---- Munkatársak ----
  const mk = (local: string) => `${local}@fieldfact-demo.example.test`;
  const staff = [
    { uid: 'u-admin', email: mk('admin'), displayName: 'Admin Anna', roles: ['admin'] },
    { uid: 'u-dispatcher', email: mk('szervezo'), displayName: 'Szervező Szilvia', roles: ['dispatcher'] },
    { uid: 'u-kovacs', email: mk('kovacs.kristof'), displayName: 'Kovács Kristóf', roles: ['dispatcher', 'technician'] },
    { uid: 'u-toth', email: mk('toth.tamas'), displayName: 'Tóth Tamás', roles: ['technician'] },
    { uid: 'u-nagy', email: mk('nagy.noemi'), displayName: 'Nagy Noémi', roles: ['technician'] },
    { uid: 'u-szabo', email: mk('szabo.sandor'), displayName: 'Szabó Sándor', roles: ['technician'] },
  ];
  for (const s of staff) await createStaff({ ...s, password: PASSWORD });
  const profiles: Record<string, { areaIds: string[]; skillIds: string[] }> = {
    'u-kovacs': { areaIds: ['budapest'], skillIds: ['fire', 'hvac'] },
    'u-toth': { areaIds: ['pecs'], skillIds: ['fire', 'hvac'] },
    'u-nagy': { areaIds: ['pecs'], skillIds: ['cctv', 'access'] },
    'u-szabo': { areaIds: ['budapest', 'gyor'], skillIds: ['fire', 'cctv', 'access'] },
  };
  for (const [uid, p] of Object.entries(profiles)) await db.collection('technicians').doc(uid).update(p);

  // ---- Ügyfelek ----
  const customers = [
    { id: 'c-pelda', name: 'Példa Üzletlánc Kft.', taxNumber: '12345678-2-02', notes: 'Szerződött ügyfél, országos üzlethálózat (fiktív).' },
    { id: 'c-minta', name: 'Minta Irodaház Zrt.', taxNumber: '87654321-2-41', notes: 'Fiktív irodaház-üzemeltető.' },
  ];
  for (const c of customers) {
    await db.collection('customers').doc(c.id).set({ name: c.name, taxNumber: c.taxNumber, notes: c.notes, searchText: normalizeSearch(`${c.name} ${c.taxNumber}`) });
  }
  const sites = [
    { id: 's-pecs', customerId: 'c-pelda', customerName: 'Példa Üzletlánc Kft.', name: 'Példa Üzletlánc – Pécs, Belváros', postalCode: '7621', city: 'Pécs', street: 'Minta utca 1.', accessNotes: 'Szervizbejárat az udvar felől, a portán kell jelentkezni.' },
    { id: 's-budapest', customerId: 'c-pelda', customerName: 'Példa Üzletlánc Kft.', name: 'Példa Üzletlánc – Budapest, Újlipótváros', postalCode: '1133', city: 'Budapest', street: 'Teszt sugárút 12.', accessNotes: '' },
    { id: 's-gyor', customerId: 'c-pelda', customerName: 'Példa Üzletlánc Kft.', name: 'Példa Üzletlánc – Győr, Pláza', postalCode: '9024', city: 'Győr', street: 'Próba körút 5.', accessNotes: '' },
    { id: 's-minta', customerId: 'c-minta', customerName: 'Minta Irodaház Zrt.', name: 'Minta Irodaház – Budapest', postalCode: '1117', city: 'Budapest', street: 'Demo út 3.', accessNotes: 'Mélygarázs, B szint.' },
  ];
  for (const s of sites) {
    const { id, ...data } = s;
    await db.collection('sites').doc(id).set({ ...data, searchText: normalizeSearch(`${s.name} ${s.customerName} ${s.postalCode} ${s.city} ${s.street}`) });
  }
  const contacts = [
    { id: 'k-kiss', customerId: 'c-pelda', name: 'Kiss Katalin', email: 'kiss.katalin@pelda-uzletlanc.example.test', phone: '+36 30 000 0001', role: 'Üzletvezető (Pécs)' },
    { id: 'k-fekete', customerId: 'c-pelda', name: 'Fekete Ferenc', email: 'fekete.ferenc@pelda-uzletlanc.example.test', phone: '+36 30 000 0002', role: 'Karbantartási vezető' },
    { id: 'k-varga', customerId: 'c-minta', name: 'Varga Vilma', email: 'varga.vilma@minta-irodahaz.example.test', phone: '+36 30 000 0003', role: 'Létesítményüzemeltető' },
  ];
  for (const k of contacts) {
    const { id, ...data } = k;
    await db.collection('contacts').doc(id).set(data);
  }

  // ---- Előzmény: egy korábban lezárt munka a pécsi objektumon + egy ütemezett budapesti kiszállás ----
  const year = new Date(now).getFullYear();
  const pastDate = addDays(today, -30);
  const pastStart = zonedMs(pastDate, '09:00');
  const snapshotPecs = {
    customerName: 'Példa Üzletlánc Kft.', siteName: sites[0].name, siteAddress: '7621 Pécs, Minta utca 1.', postalCode: '7621', accessNotes: sites[0].accessNotes,
    serviceName: services['fire-maintenance'].name, durationMinutes: 60, travelBufferMinutes: 30, requiredSkillIds: ['fire'],
    contactName: 'Kiss Katalin', contactEmail: contacts[0].email, contactPhone: contacts[0].phone, description: 'Negyedéves szemle (előzmény).',
  };
  await db.collection('workOrders').doc('wo-history').set({
    number: `FF-${year}-0001`, status: 'completed', customerId: 'c-pelda', siteId: 's-pecs', serviceId: 'fire-maintenance', contactId: 'k-kiss',
    description: snapshotPecs.description, snapshot: snapshotPecs, activeVisitId: null, activeVisitStart: null, activeTechnicianId: null, activeTechnicianName: null,
    accessTechnicianIds: ['u-toth'], startedTechnicianIds: ['u-toth'], visitCount: 1, bookingLinkExpiresAt: null,
    createdAt: ts(pastStart - 7 * 86400_000), createdBy: 'u-dispatcher', createdByName: 'Szervező Szilvia', completedAt: ts(pastStart + 3600_000),
  });
  await db.collection('visits').doc('v-history').set({
    workOrderId: 'wo-history', workOrderNumber: `FF-${year}-0001`, siteId: 's-pecs', customerId: 'c-pelda', postalCode: '7621',
    technicianId: 'u-toth', technicianName: 'Tóth Tamás', start: ts(pastStart), end: ts(pastStart + 3600_000), travelBufferMinutes: 30, localDate: pastDate,
    status: 'completed', outcome: 'done', startedAt: ts(pastStart), finishedAt: ts(pastStart + 3600_000),
    workDone: 'Érzékelők tesztelése, központ naplójának ellenőrzése. Hiba nem volt.', customerNote: 'Minden rendben.', internalNote: 'A 3. zóna akkuja fél éven belül cserélendő.',
    followupReason: null, snapshot: snapshotPecs, previousVisits: [], createdAt: ts(pastStart - 5 * 86400_000),
  });
  await db.collection('capacityDays').doc(`u-toth_${pastDate}`).set({ technicianId: 'u-toth', localDate: pastDate, bookings: [{ visitId: 'v-history', start: ts(pastStart), end: ts(pastStart + 3600_000), bufferMinutes: 30 }], bookedMinutes: 60 });

  const futDate = nextWeekday(addDays(today, 2));
  const futStart = zonedMs(futDate, '10:00');
  const futEnd = futStart + 90 * 60_000;
  const snapshotMinta = {
    customerName: 'Minta Irodaház Zrt.', siteName: sites[3].name, siteAddress: '1117 Budapest, Demo út 3.', postalCode: '1117', accessNotes: sites[3].accessNotes,
    serviceName: services['hvac-service'].name, durationMinutes: 90, travelBufferMinutes: 30, requiredSkillIds: ['hvac'],
    contactName: 'Varga Vilma', contactEmail: contacts[2].email, contactPhone: contacts[2].phone, description: 'Tárgyaló klíma zajos.',
  };
  await db.collection('workOrders').doc('wo-minta').set({
    number: `FF-${year}-0002`, status: 'scheduled', customerId: 'c-minta', siteId: 's-minta', serviceId: 'hvac-service', contactId: 'k-varga',
    description: snapshotMinta.description, snapshot: snapshotMinta, activeVisitId: 'v-minta', activeVisitStart: ts(futStart), activeTechnicianId: 'u-kovacs', activeTechnicianName: 'Kovács Kristóf',
    accessTechnicianIds: ['u-kovacs'], startedTechnicianIds: [], visitCount: 1, bookingLinkExpiresAt: null,
    createdAt: ts(now - 86400_000), createdBy: 'u-dispatcher', createdByName: 'Szervező Szilvia', completedAt: null,
  });
  await db.collection('visits').doc('v-minta').set({
    workOrderId: 'wo-minta', workOrderNumber: `FF-${year}-0002`, siteId: 's-minta', customerId: 'c-minta', postalCode: '1117',
    technicianId: 'u-kovacs', technicianName: 'Kovács Kristóf', start: ts(futStart), end: ts(futEnd), travelBufferMinutes: 30, localDate: futDate,
    status: 'scheduled', outcome: null, startedAt: null, finishedAt: null, workDone: null, customerNote: null, internalNote: null, followupReason: null,
    snapshot: snapshotMinta, previousVisits: [], createdAt: ts(now - 86400_000),
  });
  await db.collection('capacityDays').doc(`u-kovacs_${futDate}`).set({ technicianId: 'u-kovacs', localDate: futDate, bookings: [{ visitId: 'v-minta', start: ts(futStart), end: ts(futEnd), bufferMinutes: 30 }], bookedMinutes: 90 });
  await db.collection('counters').doc('workOrders').set({ year, next: 3 });
  const ev = (workOrderId: string, siteId: string, customerId: string, type: string, message: string, at: number, name = 'Szervező Szilvia', uid = 'u-dispatcher') =>
    db.collection('events').add({ workOrderId, siteId, customerId, type, message, at: ts(at), actor: { type: 'user', uid, name } });
  await ev('wo-history', 's-pecs', 'c-pelda', 'WORK_ORDER_CREATED', `Munkalap létrehozva: FF-${year}-0001`, pastStart - 7 * 86400_000);
  await ev('wo-history', 's-pecs', 'c-pelda', 'VISIT_COMPLETED', 'Kiszállás befejezve (Tóth Tamás): elvégezve', pastStart + 3600_000, 'Tóth Tamás', 'u-toth');
  await ev('wo-minta', 's-minta', 'c-minta', 'WORK_ORDER_CREATED', `Munkalap létrehozva: FF-${year}-0002`, now - 86400_000);
  await ev('wo-minta', 's-minta', 'c-minta', 'VISIT_SCHEDULED', 'Kiszállás foglalva (demó előzmény), technikus: Kovács Kristóf', now - 86400_000);

  if (!opts.quiet) {
    console.log('Demóadatok betöltve. Belépés (jelszó mindenkinek: Demo1234!):');
    for (const s of staff) console.log(`  ${s.displayName.padEnd(18)} ${s.roles.join('+').padEnd(22)} ${s.email}`);
  }
  return { staff, password: PASSWORD };
}
