/**
 * TERHELÉSI adathalmaz betöltése a HELYI EMULÁTORBA (szintetikus adatok, determinisztikus).
 *   npm run seed:load   – törli az emulátort, betölti a normál demót (seedDemo), majd ráteszi a terhelési adatokat.
 * Minden fiók jelszava: Demo1234!
 *
 * - Rögzített seedű PRNG (mulberry32): ugyanarra a "mai naphoz" ugyanazt az adathalmazt adja.
 * - A foglalásokat kizárólag a közös `checkEligibility` + `checkSlot` szabály engedi (munkaidő, távollét, puffer).
 * - A múltbeli / folyamatban lévő kiszállások érvényességét `now = -∞`-nel ellenőrizzük (különben a "múltban van" szabály
 *   elutasítaná őket); az időpontok hétre-azonos elosztása így nem függ a nap pillanatnyi órájától.
 */
import { Timestamp } from 'firebase-admin/firestore';
import { USE_EMULATOR, createStaff, db } from './admin-env';
import { seedDemo } from './seed-data';
import { addDays, eachDate, isoWeekday, localDateOf, startOfLocalDay, startOfWeek, zonedMs, minutes } from '../shared/src/time';
import { normalizeSearch } from '../shared/src/text';
import {
  bookedMinutes,
  checkEligibility,
  checkSlot,
  daySlots,
  type Booking,
  type JobSpec,
  type SchedArea,
  type SchedTechnician,
} from '../shared/src/scheduling';
import type { WeeklyHours } from '../shared/src/model';

const PASSWORD = 'Demo1234!';
const SEED = 20260101;
const TECH_COUNT = 36;
const VISIT_TARGET = 200;
const UNSCHEDULED_COUNT = 24;

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const ts = (ms: number) => Timestamp.fromMillis(ms);
const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const AREAS: Record<string, { name: string; postalCodes: string[]; city: string }> = {
  pecs: { name: 'Pécs és környéke', postalCodes: Array.from({ length: 15 }, (_, i) => String(7621 + i)), city: 'Pécs' },
  budapest: { name: 'Budapest', postalCodes: ['1011', '1051', '1052', '1055', '1061', '1071', '1082', '1095', '1117', '1133', '1138', '1145'], city: 'Budapest' },
  gyor: { name: 'Győr', postalCodes: Array.from({ length: 10 }, (_, i) => String(9021 + i)), city: 'Győr' },
  debrecen: { name: 'Debrecen', postalCodes: Array.from({ length: 11 }, (_, i) => String(4024 + i)), city: 'Debrecen' },
  szeged: { name: 'Szeged', postalCodes: Array.from({ length: 10 }, (_, i) => String(6720 + i)), city: 'Szeged' },
  miskolc: { name: 'Miskolc', postalCodes: Array.from({ length: 11 }, (_, i) => String(3525 + i)), city: 'Miskolc' },
};
const AREA_IDS = Object.keys(AREAS);

const SERVICES: Record<string, { name: string; durationMinutes: number; travelBufferMinutes: number; requiredSkillIds: string[]; active: boolean; weight: number }> = {
  'fire-maintenance': { name: 'Tűzjelző rendszer éves karbantartása', durationMinutes: 60, travelBufferMinutes: 30, requiredSkillIds: ['fire'], active: true, weight: 18 },
  'hvac-service': { name: 'Klímaberendezés szervize', durationMinutes: 90, travelBufferMinutes: 30, requiredSkillIds: ['hvac'], active: true, weight: 20 },
  'cctv-extension': { name: 'Kamerarendszer bővítése beléptetővel', durationMinutes: 120, travelBufferMinutes: 45, requiredSkillIds: ['cctv', 'access'], active: true, weight: 15 },
  'short-check': { name: 'Rövid ellenőrzés', durationMinutes: 15, travelBufferMinutes: 15, requiredSkillIds: ['fire'], active: true, weight: 22 },
  'hvac-install': { name: 'Klíma telepítés', durationMinutes: 240, travelBufferMinutes: 45, requiredSkillIds: ['hvac'], active: true, weight: 8 },
  'fire-commissioning': { name: 'Tűzjelző rendszer átvétele', durationMinutes: 180, travelBufferMinutes: 60, requiredSkillIds: ['fire'], active: true, weight: 7 },
};
const SERVICE_IDS = Object.keys(SERVICES);
const WEIGHT_SUM = SERVICE_IDS.reduce((s, id) => s + SERVICES[id].weight, 0);
function pickService(): string {
  let r = rand() * WEIGHT_SUM;
  for (const id of SERVICE_IDS) {
    r -= SERVICES[id].weight;
    if (r < 0) return id;
  }
  return SERVICE_IDS[0];
}

const SKILL_COMBOS = [['fire'], ['hvac'], ['fire', 'hvac'], ['cctv', 'access'], ['fire', 'cctv', 'access'], ['hvac', 'cctv', 'access'], ['fire', 'hvac', 'cctv', 'access'], ['access', 'cctv', 'fire']];

const wk = (ranges: { start: string; end: string }[], days = [1, 2, 3, 4, 5]): WeeklyHours => Object.fromEntries(days.map((d) => [String(d), ranges])) as WeeklyHours;
const HOURS_PROFILES: WeeklyHours[] = [
  wk([{ start: '08:00', end: '16:00' }]),
  wk([{ start: '06:00', end: '14:00' }]),
  wk([{ start: '10:00', end: '18:00' }]),
  wk([{ start: '06:00', end: '12:00' }, { start: '12:30', end: '18:00' }]),
  { ...wk([{ start: '08:00', end: '16:00' }]), '6': [{ start: '08:00', end: '12:00' }] },
  wk([{ start: '09:00', end: '17:00' }], [2, 3, 4, 5, 6]),
  wk([{ start: '08:00', end: '14:00' }], [1, 3, 5]),
  wk([{ start: '07:00', end: '18:00' }]),
];

const FIRST = ['Bence', 'Zoltán', 'Réka', 'Gergő', 'Eszter', 'Máté', 'Dóra', 'Levente', 'Fanni', 'Ádám', 'Orsolya', 'Dániel', 'Petra', 'Balázs', 'Hanna', 'Márton', 'Zsófia', 'Attila', 'Boglárka', 'Csaba', 'Lilla', 'Gábor', 'Viktória', 'Richárd', 'Nóra', 'Milán', 'Kinga', 'Tibor', 'Anikó', 'László', 'Edina', 'Péter'];
const LAST = ['Horváth', 'Farkas', 'Molnár', 'Takács', 'Juhász', 'Lakatos', 'Mészáros', 'Oláh', 'Simon', 'Rácz', 'Fekete', 'Szilágyi', 'Török', 'Budai', 'Gál', 'Kelemen', 'Barta', 'Pintér', 'Bogdán', 'Katona', 'Boros', 'Szűcs', 'Sipos', 'Vincze', 'Antal', 'Orbán', 'Hegedűs', 'Bálint', 'Jakab', 'Papp', 'Deák', 'Lukács'];
const LONG_NAMES: Record<number, string> = {
  3: 'Szentgyörgyváry-Kovács Benedek Zsigmond',
  11: 'Almásy-Tarnóczy Mária Magdolna Johanna',
  19: 'Kisfaludy-Szentpétery Gyula Aurél',
  27: 'Nemesszeghy-Vásárhelyi Katalin Villő Eszter',
};
const CUSTOMERS = [
  'Mintakert Zrt.', 'Tesztvár Kft.', 'Példa Logisztikai Kft.', 'Kékfény Irodaház Zrt.', 'Demóhíd Élelmiszer Kft.', 'Zöldmező Szálloda Zrt.', 'Fiktív Gyógyszertár Kft.', 'Szimuláció Ipari Park Zrt.',
  'Próbamalom Kft.', 'Álomváros Bevásárlóközpont Kft.', 'Minta Egyetemi Központ', 'Teszt Városi Kórház', 'Kamuház Ingatlankezelő Kft.', 'Papírsas Nyomda Kft.', 'Naplemente Panzió Kft.', 'Vaskapu Raktárbázis Kft.',
  'Hídfő Autószalon Zrt.', 'Tisztavíz Művek Zrt.', 'Délibáb Iskola Alapítvány', 'Csillagszem Mozi Kft.',
];
const SITE_LABELS = ['Központ', 'Telephely', 'Raktár', 'Iroda', 'Üzlet', 'Fiók', 'Műhely', 'Szálláshely', 'Rendelő', 'Csarnok'];
const STREETS = ['Minta utca', 'Teszt sugárút', 'Próba körút', 'Demo út', 'Példa tér', 'Fiktív köz', 'Kamu sétány'];
const DESCRIPTIONS = ['Esedékes időszakos szemle.', 'Az ügyfél zajt jelzett.', 'Éves karbantartás a szerződés szerint.', 'Hibajelzés a központon, ellenőrzés kérve.', 'Bővítés előtti felmérés és ellenőrzés.', 'Utóellenőrzés korábbi javítás után.', 'Átvételi bejárás.'];
const WORK_DONE = ['Elvégeztük a szemlét, hiba nem volt.', 'Érzékelők tesztelése, központ naplójának ellenőrzése.', 'Szűrők tisztítása, hűtőközeg-nyomás ellenőrzése, működés rendben.', 'Kamerák beállítása, beléptető olvasók tesztelése.', 'Alkatrészcsere nélkül, a rendszer üzemképes.', 'Mérési jegyzőkönyv elkészült, az ügyfél átvette.'];
const ABSENCE_REASONS = ['Szabadság', 'Orvosi vizsgálat', 'Továbbképzés', 'Hivatalos ügyintézés', 'Autószerviz'];

interface LoadTech extends SchedTechnician {
  email: string;
}
type BookingMap = Map<string, Booking[]>;
const capKey = (techId: string, date: string) => `${techId}_${date}`;

export async function seedLoad() {
  if (!USE_EMULATOR) throw new Error('A seed csak emulátorra futtatható.');
  const t0 = Date.now();
  const base = await seedDemo({ quiet: true }); // törlés + normál demó
  const now = Date.now();
  const today = localDateOf(now);
  const monday = startOfWeek(today);
  const weekDates = eachDate(monday, addDays(monday, 6));
  const year = new Date(now).getFullYear();
  const todayStart = startOfLocalDay(today);
  const writer = db.bulkWriter();
  writer.onWriteError((e) => {
    if (e.failedAttempts < 5) return true;
    console.error('Írási hiba:', e.documentRef.path, e.message);
    return false;
  });

  // ---- Területek, szolgáltatások ----
  const areaDocs: SchedArea[] = AREA_IDS.map((id) => ({ id, name: AREAS[id].name, postalCodes: AREAS[id].postalCodes }));
  for (const a of areaDocs) writer.set(db.collection('areas').doc(a.id), { name: a.name, postalCodes: a.postalCodes });
  for (const [id, { weight: _w, ...s }] of Object.entries(SERVICES)) writer.set(db.collection('services').doc(id), s);

  // ---- Technikusok ----
  const techs: LoadTech[] = [];
  const perAreaCount: Record<string, number> = {};
  const usedEmails = new Set<string>();
  for (let i = 0; i < TECH_COUNT; i++) {
    const primary = AREA_IDS[i % AREA_IDS.length];
    const j = perAreaCount[primary] ?? 0;
    perAreaCount[primary] = j + 1;
    const combo = SKILL_COMBOS[(j + AREA_IDS.indexOf(primary) * 3) % SKILL_COMBOS.length];
    const areaIds = [primary];
    if (i % 4 === 1) areaIds.push(AREA_IDS[(i + 2) % AREA_IDS.length]);
    if (i % 9 === 4) areaIds.push(AREA_IDS[(i + 4) % AREA_IDS.length]);
    const displayName = LONG_NAMES[i] ?? `${LAST[i % LAST.length]} ${FIRST[(i * 5 + 3) % FIRST.length]}`;
    const [ln, ...rest] = displayName.split(' ');
    let email = `${slug(ln)}.${slug(rest[0])}@fieldfact-demo.example.test`;
    if (usedEmails.has(email)) email = `${slug(ln)}.${slug(rest[0])}${i}@fieldfact-demo.example.test`;
    usedEmails.add(email);
    techs.push({
      id: `lt-${String(i + 1).padStart(2, '0')}`, displayName, email, active: true, isTechnician: true,
      areaIds: [...new Set(areaIds)], skillIds: [...combo], workingHours: HOURS_PROFILES[(i * 3 + Math.floor(i / 6)) % HOURS_PROFILES.length], absences: [],
    });
  }

  // ---- Távollétek (~6 technikus) ----
  const absenceDocs = new Map<string, { id: string; start: Timestamp; end: Timestamp; reason: string }[]>();
  const absenceSpecs: { techIdx: number; dayIdx: number; kind: 'full' | 'full2' | 'partial'; from?: string; to?: string }[] = [
    { techIdx: 2, dayIdx: 1, kind: 'full' },
    { techIdx: 7, dayIdx: 2, kind: 'full2' },
    { techIdx: 11, dayIdx: 3, kind: 'partial', from: '10:00', to: '13:00' },
    { techIdx: 16, dayIdx: 0, kind: 'partial', from: '08:00', to: '11:30' },
    { techIdx: 22, dayIdx: 3, kind: 'full' },
    { techIdx: 29, dayIdx: 4, kind: 'partial', from: '12:00', to: '16:00' },
  ];
  let absenceCount = 0;
  for (const s of absenceSpecs) {
    const t = techs[s.techIdx];
    const date = weekDates[s.dayIdx];
    let start: number;
    let end: number;
    if (s.kind === 'partial') [start, end] = [zonedMs(date, s.from!), zonedMs(date, s.to!)];
    else [start, end] = [startOfLocalDay(date), startOfLocalDay(addDays(date, s.kind === 'full2' ? 2 : 1))];
    t.absences.push({ start, end });
    const list = absenceDocs.get(t.id) ?? [];
    list.push({ id: `abs-${t.id}-${list.length}`, start: ts(start), end: ts(end), reason: pick(ABSENCE_REASONS) });
    absenceDocs.set(t.id, list);
    absenceCount++;
  }

  // ---- Fiókok (Auth + users + technicians) ----
  for (let i = 0; i < techs.length; i += 10) {
    await Promise.all(techs.slice(i, i + 10).map((t) => createStaff({ uid: t.id, email: t.email, displayName: t.displayName, roles: ['technician'], password: PASSWORD })));
  }
  for (const t of techs) {
    writer.set(db.collection('technicians').doc(t.id), {
      displayName: t.displayName, active: true, isTechnician: true, areaIds: t.areaIds, skillIds: t.skillIds, workingHours: t.workingHours, absences: absenceDocs.get(t.id) ?? [],
    });
  }

  // ---- Ügyfelek, kapcsolattartók, objektumok ----
  const customers = CUSTOMERS.map((name, i) => ({ id: `lc-${String(i + 1).padStart(2, '0')}`, name, domain: `${slug(name)}.example.test`, tax: `${String(30000000 + i * 137).padStart(8, '0')}-2-${String(2 + (i % 40)).padStart(2, '0')}` }));
  const contacts = customers.map((c) => ({ id: `lk-${c.id.slice(3)}`, customerId: c.id, name: `${pick(LAST)} ${pick(FIRST)}`, email: `kapcsolat@${c.domain}`, phone: `+36 30 555 ${String(1000 + Number(c.id.slice(3)))}`, role: 'Üzemeltetési kapcsolattartó' }));
  for (const c of customers) {
    writer.set(db.collection('customers').doc(c.id), { name: c.name, taxNumber: c.tax, notes: 'Fiktív terhelési tesztügyfél.', searchText: normalizeSearch(`${c.name} ${c.tax}`) });
  }
  for (const k of contacts) {
    const { id, ...data } = k;
    writer.set(db.collection('contacts').doc(id), data);
  }
  interface LoadSite { id: string; customerIdx: number; areaId: string; postalCode: string; name: string; city: string; street: string; address: string; accessNotes: string }
  const sites: LoadSite[] = [];
  let siteNo = 0;
  for (const areaId of AREA_IDS) {
    for (let k = 0; k < 10; k++) {
      const customerIdx = (siteNo * 7 + k) % customers.length;
      const postalCode = AREAS[areaId].postalCodes[(k * 3 + 1) % AREAS[areaId].postalCodes.length];
      const city = AREAS[areaId].city;
      const street = `${pick(STREETS)} ${1 + Math.floor(rand() * 60)}.`;
      siteNo++;
      sites.push({
        id: `ls-${String(siteNo).padStart(3, '0')}`, customerIdx, areaId, postalCode, city, street,
        name: `${customers[customerIdx].name} – ${city}, ${SITE_LABELS[k % SITE_LABELS.length]}`,
        address: `${postalCode} ${city}, ${street}`, accessNotes: k % 3 === 0 ? 'Portán jelentkezni, kísérővel.' : '',
      });
    }
  }
  for (const s of sites) {
    const c = customers[s.customerIdx];
    writer.set(db.collection('sites').doc(s.id), {
      customerId: c.id, customerName: c.name, name: s.name, postalCode: s.postalCode, city: s.city, street: s.street, accessNotes: s.accessNotes,
      searchText: normalizeSearch(`${s.name} ${c.name} ${s.postalCode} ${s.city} ${s.street}`),
    });
  }

  // ---- Munkalapok + kiszállások ----
  let woNo = base.nextWorkOrderNo; // a seedDemo által használt sorszámok után
  const nextNumber = () => `FF-${year}-${String(woNo++).padStart(4, '0')}`;
  const snapshotOf = (site: LoadSite, serviceId: string, description: string) => {
    const c = customers[site.customerIdx];
    const k = contacts[site.customerIdx];
    const sv = SERVICES[serviceId];
    return {
      customerName: c.name, siteName: site.name, siteAddress: site.address, postalCode: site.postalCode, accessNotes: site.accessNotes,
      serviceName: sv.name, durationMinutes: sv.durationMinutes, travelBufferMinutes: sv.travelBufferMinutes, requiredSkillIds: sv.requiredSkillIds,
      contactName: k.name, contactEmail: k.email, contactPhone: k.phone, description,
    };
  };
  const actor = { type: 'user', uid: 'u-dispatcher', name: 'Szervező Szilvia' };
  const ev = (workOrderId: string, site: LoadSite, visitId: string | null, type: string, message: string, at: number, a = actor) =>
    writer.create(db.collection('events').doc(), {
      workOrderId, siteId: site.id, customerId: customers[site.customerIdx].id, ...(visitId ? { visitId } : {}), type, message, at: ts(at), actor: a,
    });

  const bookings: BookingMap = new Map();
  const counts = { scheduled: 0, in_progress: 0, completed: 0, followup: 0 };
  const perAreaVisits: Record<string, number> = {};
  const perServiceVisits: Record<string, number> = {};
  let attempts = 0;
  const dayWeight = (d: string) => (isoWeekday(d) <= 5 ? 1 : 0.15);
  let visitNo = 0;

  while (visitNo < VISIT_TARGET && attempts < VISIT_TARGET * 40) {
    attempts++;
    const site = pick(sites);
    const serviceId = pickService();
    const sv = SERVICES[serviceId];
    const job: JobSpec = { postalCode: site.postalCode, durationMinutes: sv.durationMinutes, travelBufferMinutes: sv.travelBufferMinutes, requiredSkillIds: sv.requiredSkillIds };
    const eligible = techs.filter((t) => checkEligibility(t, job, areaDocs).eligible);
    if (!eligible.length) continue;
    const date = pick(weekDates.flatMap((d) => (rand() < dayWeight(d) ? [d] : [])).concat(weekDates.slice(0, 5)));
    const tech = pick(eligible);
    const dayB = bookings.get(capKey(tech.id, date)) ?? [];
    const opts = { now: Number.NEGATIVE_INFINITY };
    const slots = daySlots(tech, job, date, dayB, opts);
    if (!slots.length) continue;
    const start = pick(slots);
    if (!checkSlot(tech, job, start, dayB, opts).ok) continue;
    const end = start + minutes(sv.durationMinutes);

    visitNo++;
    const woId = `wo-load-${visitNo}`;
    const vId = `v-load-${visitNo}`;
    const number = nextNumber();
    const description = pick(DESCRIPTIONS);
    const snapshot = snapshotOf(site, serviceId, description);
    const customer = customers[site.customerIdx];
    const createdAt = todayStart - Math.floor(1 + rand() * 9) * 86400_000 + Math.floor(rand() * 8) * 3600_000;
    const status: 'scheduled' | 'in_progress' | 'completed' = end <= now ? 'completed' : start <= now ? 'in_progress' : 'scheduled';
    const followup = status === 'completed' && rand() < 0.08;
    bookings.set(capKey(tech.id, date), [...dayB, { visitId: vId, start, end, bufferMinutes: sv.travelBufferMinutes }]);
    perAreaVisits[site.areaId] = (perAreaVisits[site.areaId] ?? 0) + 1;
    perServiceVisits[serviceId] = (perServiceVisits[serviceId] ?? 0) + 1;

    const woBase = {
      number, customerId: customer.id, siteId: site.id, serviceId, contactId: contacts[site.customerIdx].id, description, snapshot,
      createdAt: ts(createdAt), createdBy: 'u-dispatcher', createdByName: 'Szervező Szilvia', bookingLinkExpiresAt: null, visitCount: 1,
    };
    let woState;
    if (status === 'completed') {
      woState = {
        status: followup ? 'unscheduled' : 'completed', activeVisitId: null, activeVisitStart: null, activeTechnicianId: null, activeTechnicianName: null,
        accessTechnicianIds: [tech.id], startedTechnicianIds: [tech.id], completedAt: followup ? null : ts(end),
      };
    } else if (status === 'in_progress') {
      woState = {
        status: 'in_progress', activeVisitId: vId, activeVisitStart: ts(start), activeTechnicianId: tech.id, activeTechnicianName: tech.displayName,
        accessTechnicianIds: [tech.id], startedTechnicianIds: [tech.id], completedAt: null,
      };
    } else {
      woState = {
        status: 'scheduled', activeVisitId: vId, activeVisitStart: ts(start), activeTechnicianId: tech.id, activeTechnicianName: tech.displayName,
        accessTechnicianIds: [tech.id], startedTechnicianIds: [], completedAt: null,
      };
    }
    writer.set(db.collection('workOrders').doc(woId), { ...woBase, ...woState });
    writer.set(db.collection('visits').doc(vId), {
      workOrderId: woId, workOrderNumber: number, siteId: site.id, customerId: customer.id, postalCode: site.postalCode,
      technicianId: tech.id, technicianName: tech.displayName, start: ts(start), end: ts(end), travelBufferMinutes: sv.travelBufferMinutes, localDate: date,
      status, outcome: status === 'completed' ? (followup ? 'followup_required' : 'done') : null,
      startedAt: status === 'scheduled' ? null : ts(start), finishedAt: status === 'completed' ? ts(end) : null,
      workDone: status === 'completed' ? pick(WORK_DONE) : null, customerNote: status === 'completed' ? 'Az ügyfél tájékoztatva.' : null,
      internalNote: null, followupReason: followup ? 'Alkatrész beszerzése miatt újabb kiszállás szükséges.' : null,
      snapshot, previousVisits: [], createdAt: ts(createdAt + 3600_000), createdBy: actor,
    });
    ev(woId, site, null, 'WORK_ORDER_CREATED', `Munkalap létrehozva: ${number} – ${sv.name}, ${site.name}`, createdAt);
    ev(woId, site, vId, 'VISIT_SCHEDULED', `Kiszállás foglalva, technikus: ${tech.displayName}`, createdAt + 3600_000);
    const techActor = { type: 'user', uid: tech.id, name: tech.displayName };
    if (status !== 'scheduled') ev(woId, site, vId, 'VISIT_STARTED', `Munka megkezdve (${tech.displayName})`, start, techActor);
    if (status === 'completed') ev(woId, site, vId, 'VISIT_COMPLETED', `Kiszállás befejezve (${tech.displayName}): ${followup ? 'további kiszállás szükséges' : 'elvégezve'}`, end, techActor);
    if (status === 'completed' && followup) counts.followup++;
    counts[status]++;
  }

  // ---- Ütemezetlen munkalapok ----
  let unscheduled = 0;
  for (let i = 0; i < UNSCHEDULED_COUNT; i++) {
    const site = sites[(i * 5 + 2) % sites.length];
    const serviceId = SERVICE_IDS[i % SERVICE_IDS.length];
    const description = pick(DESCRIPTIONS);
    const number = nextNumber();
    const id = `wo-load-u${i + 1}`;
    const createdAt = todayStart - Math.floor(rand() * 6) * 86400_000 + Math.floor(rand() * 10) * 3600_000;
    writer.set(db.collection('workOrders').doc(id), {
      number, status: 'unscheduled', customerId: customers[site.customerIdx].id, siteId: site.id, serviceId, contactId: contacts[site.customerIdx].id, description,
      snapshot: snapshotOf(site, serviceId, description), activeVisitId: null, activeVisitStart: null, activeTechnicianId: null, activeTechnicianName: null,
      accessTechnicianIds: [], startedTechnicianIds: [], visitCount: 0, bookingLinkExpiresAt: null,
      createdAt: ts(createdAt), createdBy: 'u-dispatcher', createdByName: 'Szervező Szilvia', completedAt: null,
    });
    ev(id, site, null, 'WORK_ORDER_CREATED', `Munkalap létrehozva: ${number} – ${SERVICES[serviceId].name}, ${site.name}`, createdAt);
    unscheduled++;
  }
  writer.set(db.collection('counters').doc('workOrders'), { year, next: woNo });

  // ---- Kapacitásnapok ----
  for (const [key, list] of bookings) {
    const i = key.lastIndexOf('_');
    const sorted = [...list].sort((a, b) => a.start - b.start);
    writer.set(db.collection('capacityDays').doc(key), {
      technicianId: key.slice(0, i), localDate: key.slice(i + 1),
      bookings: sorted.map((b) => ({ visitId: b.visitId, start: ts(b.start), end: ts(b.end), bufferMinutes: b.bufferMinutes })),
      bookedMinutes: bookedMinutes(sorted),
    });
  }
  await writer.close();

  // ---- Önellenőrzés (visszaolvasás az emulátorból) ----
  const problems = await verify(areaDocs);

  const unschedTotal = (await db.collection('workOrders').where('status', '==', 'unscheduled').count().get()).data().count;
  console.log('Terhelési adathalmaz betöltve.');
  console.log(`  Technikusok (terhelési):   ${techs.length} (hosszú nevűek: ${Object.keys(LONG_NAMES).length}; többterületűek: ${techs.filter((t) => t.areaIds.length > 1).length}; jelszó: ${PASSWORD})`);
  console.log(`  Területek összesen:        ${AREA_IDS.length} (${AREA_IDS.join(', ')})`);
  console.log(`  Ügyfelek / objektumok:     ${customers.length} / ${sites.length}`);
  console.log(`  Hét:                       ${monday} – ${addDays(monday, 6)} (ma: ${today})`);
  console.log(`  Kiszállások összesen:      ${visitNo}  (scheduled ${counts.scheduled}, in_progress ${counts.in_progress}, completed ${counts.completed}; ebből további kiszállás kért: ${counts.followup})`);
  console.log(`  Kiszállás területenként:   ${AREA_IDS.map((a) => `${a} ${perAreaVisits[a] ?? 0}`).join(', ')}`);
  console.log(`  Kiszállás szolgáltatásonként: ${SERVICE_IDS.map((s) => `${s} ${perServiceVisits[s] ?? 0}`).join(', ')}`);
  console.log(`  Kapacitásnapok:            ${bookings.size}`);
  console.log(`  Távollétek:                ${absenceCount} (${absenceDocs.size} technikus)`);
  console.log(`  Ütemezetlen munkalap:      ${unscheduled} új, összesen ${unschedTotal} (a további kiszállást kérők is benne)`);
  console.log(`  Önellenőrzés:              ${problems.length ? `HIBA (${problems.length})` : 'OK'}`);
  for (const p of problems.slice(0, 20)) console.log(`    - ${p}`);
  console.log(`  Eltelt idő:                ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (problems.length) throw new Error('A terhelési adathalmaz önellenőrzése hibát talált.');
}

/** Visszaolvassa az emulátort: capacityDays == nem törölt kiszállások, puffer-szabály, jogosultság, munkalap-konzisztencia. */
async function verify(areas: SchedArea[]): Promise<string[]> {
  const problems: string[] = [];
  const ms = (v: unknown) => (v as Timestamp).toMillis();
  const [techSnap, visitSnap, capSnap, woSnap] = await Promise.all([
    db.collection('technicians').get(), db.collection('visits').get(), db.collection('capacityDays').get(), db.collection('workOrders').get(),
  ]);
  const techById = new Map<string, SchedTechnician>();
  for (const d of techSnap.docs) {
    const x = d.data();
    techById.set(d.id, {
      id: d.id, displayName: x.displayName, active: x.active === true, isTechnician: x.isTechnician === true, areaIds: x.areaIds ?? [], skillIds: x.skillIds ?? [],
      workingHours: x.workingHours ?? {}, absences: (x.absences ?? []).map((a: { start: unknown; end: unknown }) => ({ start: ms(a.start), end: ms(a.end) })),
    });
  }
  const woById = new Map(woSnap.docs.map((d) => [d.id, d.data()]));
  const live = visitSnap.docs.filter((d) => d.data().status !== 'cancelled');
  const expected = new Map<string, string[]>();
  for (const d of live) {
    const v = d.data();
    const k = capKey(v.technicianId, v.localDate);
    expected.set(k, [...(expected.get(k) ?? []), d.id]);
    const tech = techById.get(v.technicianId);
    const wo = woById.get(v.workOrderId);
    if (!tech) { problems.push(`${d.id}: ismeretlen technikus`); continue; }
    if (!wo) { problems.push(`${d.id}: hiányzó munkalap`); continue; }
    if (!checkEligibility(tech, v.snapshot, areas).eligible) problems.push(`${d.id}: a technikus nem jogosult (terület/kompetencia)`);
    if ((v.status === 'scheduled' || v.status === 'in_progress') && (wo.activeVisitId !== d.id || wo.status !== v.status)) problems.push(`${d.id}: munkalap státusz/activeVisitId eltér`);
    if (v.status === 'in_progress' && ms(v.start) > Date.now()) problems.push(`${d.id}: in_progress, de a kezdés a jövőben van`);
    if (v.status === 'completed' && !v.workDone) problems.push(`${d.id}: completed workDone nélkül`);
  }
  const caps = new Map(capSnap.docs.map((d) => [d.id, d.data()]));
  for (const [k, ids] of expected) {
    const c = caps.get(k);
    if (!c) { problems.push(`${k}: hiányzó capacityDays`); continue; }
    const have = (c.bookings as { visitId: string }[]).map((b) => b.visitId).sort();
    if (have.join() !== [...ids].sort().join()) problems.push(`${k}: a foglalások nem egyeznek a kiszállásokkal`);
  }
  for (const [k, c] of caps) {
    if (!expected.has(k)) { problems.push(`${k}: árva capacityDays`); continue; }
    const bks: Booking[] = (c.bookings as Record<string, unknown>[]).map((b) => ({ visitId: String(b.visitId), start: ms(b.start), end: ms(b.end), bufferMinutes: Number(b.bufferMinutes) }));
    if (c.bookedMinutes !== bookedMinutes(bks)) problems.push(`${k}: bookedMinutes eltér`);
    const tech = techById.get(c.technicianId);
    if (!tech) continue;
    for (const b of bks) {
      const v = visitSnap.docs.find((d) => d.id === b.visitId)?.data();
      if (!v) { problems.push(`${k}: ${b.visitId} kiszállás nem létezik`); continue; }
      const job: JobSpec = { postalCode: v.postalCode, durationMinutes: Math.round((b.end - b.start) / 60_000), travelBufferMinutes: b.bufferMinutes, requiredSkillIds: [] };
      const r = checkSlot(tech, job, b.start, bks, { now: Number.NEGATIVE_INFINITY, excludeVisitId: b.visitId });
      if (!r.ok) problems.push(`${k}: ${b.visitId} érvénytelen (${r.code})`);
    }
  }
  return problems;
}

if (process.argv[1] && /seed-load\.[tj]s$/.test(process.argv[1])) {
  await seedLoad();
  process.exit(0);
}
