import { describe, expect, it } from 'vitest';
import {
  absenceConflicts,
  checkAssignment,
  checkEligibility,
  checkSlot,
  daySlots,
  pickTechnician,
  suggestSlots,
  type Booking,
  type JobSpec,
  type SchedArea,
  type SchedTechnician,
} from '../src/scheduling';
import { localDateOf, zonedMs, formatTimeHu } from '../src/time';

// 2027-03-01 hétfő (téli idő), 2027-03-29 hétfő (nyári idő, DST után)
const DAY = '2027-03-01';
const NOW = zonedMs('2027-02-26', '12:00');
const at = (t: string, d = DAY) => zonedMs(d, t);

const areas: SchedArea[] = [
  { id: 'pecs', name: 'Pécs', postalCodes: ['7621', '7622', '7624'] },
  { id: 'bp', name: 'Budapest', postalCodes: ['1051', '1117'] },
];
const fullWeek = { '1': [{ start: '08:00', end: '16:00' }], '2': [{ start: '08:00', end: '16:00' }], '3': [{ start: '08:00', end: '16:00' }], '4': [{ start: '08:00', end: '16:00' }], '5': [{ start: '08:00', end: '16:00' }] };
const tech = (over: Partial<SchedTechnician> = {}): SchedTechnician => ({
  id: 't1',
  displayName: 'Tóth Tamás',
  active: true,
  isTechnician: true,
  areaIds: ['pecs'],
  skillIds: ['fire', 'hvac'],
  workingHours: fullWeek,
  absences: [],
  ...over,
});
const job = (d: number, over: Partial<JobSpec> = {}): JobSpec => ({
  postalCode: '7621',
  durationMinutes: d,
  travelBufferMinutes: 30,
  requiredSkillIds: ['fire'],
  ...over,
});
const booking = (id: string, s: string, e: string, b = 30, d = DAY): Booking => ({ visitId: id, start: at(s, d), end: at(e, d), bufferMinutes: b });

describe('A-04 Valós kapacitás – utazási puffer a 10–12 közötti résben', () => {
  const existing = [booking('v1', '09:00', '10:00'), booking('v2', '12:00', '13:00')];
  const gapSlots = (d: number) => daySlots(tech(), job(d), DAY, existing, { now: NOW }).filter((s) => s >= at('10:00') && s < at('12:00'));

  it('60 perces munka 30–30 perc utazással belefér (10:30)', () => {
    expect(gapSlots(60).map((s) => formatTimeHu(s))).toEqual(['10:30']);
    expect(checkSlot(tech(), job(60), at('10:30'), existing, { now: NOW })).toEqual({ ok: true });
  });
  it('90 perces munka már nem fér bele', () => {
    expect(gapSlots(90)).toEqual([]);
    const r = checkSlot(tech(), job(90), at('10:30'), existing, { now: NOW });
    expect(r).toMatchObject({ ok: false, code: 'CONFLICT' });
  });
  it('utazási idő nélkül (10:00) a 60 perces munka sem kezdhető', () => {
    expect(checkSlot(tech(), job(60), at('10:00'), existing, { now: NOW })).toMatchObject({ ok: false, code: 'CONFLICT' });
  });
  it('a nagyobb puffer érvényes két munka között (max(b1,b2))', () => {
    const e = [booking('v1', '09:00', '10:00', 60)];
    expect(checkSlot(tech(), job(60), at('10:30'), e, { now: NOW }).ok).toBe(false);
    expect(checkSlot(tech(), job(60), at('11:00'), e, { now: NOW }).ok).toBe(true);
  });
  it('a távollét kizárja az érintett időszakot', () => {
    const t = tech({ absences: [{ start: at('10:00'), end: at('12:00') }] });
    expect(checkSlot(t, job(60), at('10:30'), existing, { now: NOW })).toMatchObject({ ok: false, code: 'ABSENCE' });
    expect(daySlots(t, job(60), DAY, [], { now: NOW }).filter((s) => s > at('09:00') && s < at('12:30'))).toEqual([]);
    // a távolléten kívül továbbra is foglalható
    expect(checkSlot(t, job(60), at('13:00'), [], { now: NOW }).ok).toBe(true);
  });
  it('egész napos távollét az egész napot kizárja', () => {
    const t = tech({ absences: [{ start: at('00:00'), end: at('00:00', '2027-03-02') }] });
    expect(daySlots(t, job(60), DAY, [], { now: NOW })).toEqual([]);
    expect(daySlots(t, job(60), '2027-03-02', [], { now: NOW }).length).toBeGreaterThan(0);
  });
});

describe('Munkaidő és rács', () => {
  it('az ablak (pufferekkel) munkaidőn belül kell legyen', () => {
    expect(checkSlot(tech(), job(60), at('08:00'), [], { now: NOW })).toMatchObject({ code: 'OUTSIDE_WORKING_HOURS' });
    expect(checkSlot(tech(), job(60), at('08:30'), [], { now: NOW }).ok).toBe(true);
    expect(checkSlot(tech(), job(60), at('14:30'), [], { now: NOW }).ok).toBe(true);
    expect(checkSlot(tech(), job(60), at('15:00'), [], { now: NOW })).toMatchObject({ code: 'OUTSIDE_WORKING_HOURS' });
  });
  it('hétvégén nincs munkaidő', () => {
    expect(daySlots(tech(), job(60), '2027-03-06', [], { now: NOW })).toEqual([]);
  });
  it('csak 30 perces rácsra eshet', () => {
    expect(checkSlot(tech(), job(60), at('10:15'), [], { now: NOW })).toMatchObject({ code: 'OFF_GRID' });
  });
  it('múltbeli időpont nem foglalható', () => {
    expect(checkSlot(tech(), job(60), at('10:00'), [], { now: at('11:00') })).toMatchObject({ code: 'IN_PAST' });
  });
  it('foglalási ablakon kívül nem foglalható', () => {
    expect(checkSlot(tech(), job(60), at('10:00'), [], { now: NOW, earliest: at('00:00', '2027-03-02') })).toMatchObject({ code: 'OUT_OF_RANGE' });
  });
  it('átütemezésnél a saját foglalás nem ütközik', () => {
    const e = [booking('v1', '10:00', '11:00')];
    expect(checkSlot(tech(), job(60), at('10:30'), e, { now: NOW }).ok).toBe(false);
    expect(checkSlot(tech(), job(60), at('10:30'), e, { now: NOW, excludeVisitId: 'v1' }).ok).toBe(true);
  });
  it('nyári időszámítás után is helyi idő szerint számol', () => {
    const d = '2027-03-29';
    const slots = daySlots(tech(), job(60), d, [], { now: NOW });
    expect(formatTimeHu(slots[0])).toBe('08:30');
    expect(localDateOf(slots[0])).toBe(d);
    expect(new Date(slots[0]).toISOString()).toBe('2027-03-29T06:30:00.000Z');
  });
  it('osztott munkaidő (ebédszünet) mindkét intervallumot kezeli', () => {
    const t = tech({ workingHours: { '1': [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '17:00' }] } });
    const s = daySlots(t, job(60), DAY, [], { now: NOW }).map(formatTimeHu);
    expect(s).toContain('10:30');
    expect(s).not.toContain('11:00');
    expect(s).toContain('13:30');
  });
});

describe('A-03 Terület és szaktudás', () => {
  it('területen kívüli technikus nem alkalmas', () => {
    const r = checkEligibility(tech({ areaIds: ['bp'] }), job(60), areas);
    expect(r.eligible).toBe(false);
    expect(r.reasons.map((x) => x.code)).toContain('NOT_ELIGIBLE_AREA');
  });
  it('hiányzó kompetencia esetén nem alkalmas (az összes kell)', () => {
    const r = checkEligibility(tech({ skillIds: ['hvac'] }), job(60, { requiredSkillIds: ['fire', 'hvac'] }), areas);
    expect(r.eligible).toBe(false);
    expect(r.reasons).toEqual([{ code: 'NOT_ELIGIBLE_SKILL', missingSkillIds: ['fire'] }]);
  });
  it('kézi kiosztás ugyanazt a szabályt követi, magyar indoklással', () => {
    const c = checkAssignment(tech({ skillIds: [] }), job(60), areas, at('10:30'), [], { now: NOW }, { fire: 'Tűzjelző' });
    expect(c).toMatchObject({ ok: false, code: 'NOT_ELIGIBLE_SKILL', message: 'Hiányzó kompetencia: Tűzjelző' });
    expect(checkAssignment(tech({ areaIds: ['bp'] }), job(60), areas, at('10:30'), [], { now: NOW }).message).toBe('Nem illetékes: 7621');
    expect(checkAssignment(tech(), job(60), areas, at('10:30'), [], { now: NOW }).ok).toBe(true);
  });
  it('inaktív vagy nem technikus nem alkalmas', () => {
    expect(checkEligibility(tech({ active: false }), job(60), areas).eligible).toBe(false);
    expect(checkEligibility(tech({ isTechnician: false }), job(60), areas).eligible).toBe(false);
  });
});

describe('Ajánlás és determinisztikus választás (D-06)', () => {
  const a = tech({ id: 'a', displayName: 'Ács Anna' });
  const b = tech({ id: 'b', displayName: 'Bíró Béla' });
  const outsider = tech({ id: 'c', displayName: 'Cserép Csaba', areaIds: ['bp'] });
  it('azonos terhelésnél név szerint választ', () => {
    expect(pickTechnician([{ id: 'b', displayName: 'Bíró Béla', bookedMinutes: 0 }, { id: 'a', displayName: 'Ács Anna', bookedMinutes: 0 }])?.id).toBe('a');
  });
  it('a kevésbé terhelt technikust választja', () => {
    expect(pickTechnician([{ id: 'a', displayName: 'Ács Anna', bookedMinutes: 120 }, { id: 'b', displayName: 'Bíró Béla', bookedMinutes: 60 }])?.id).toBe('b');
  });
  it('magyar ábécérend: Cs a C után', () => {
    expect(pickTechnician([{ id: '1', displayName: 'Csizmár', bookedMinutes: 0 }, { id: '2', displayName: 'Cukor', bookedMinutes: 0 }])?.id).toBe('2');
  });
  it('időrendi ajánlás, csak alkalmas technikusokkal, megismételhetően', () => {
    const lookup = (id: string) => (id === 'a' ? [booking('x', '08:30', '09:30')] : []);
    const input = { technicians: [b, a, outsider], areas, job: job(60), fromDate: DAY, toDate: DAY, bookingsFor: lookup, options: { now: NOW }, limit: 3 };
    const r1 = suggestSlots(input);
    const r2 = suggestSlots(input);
    expect(r1).toEqual(r2);
    expect(r1.eligibleTechnicianIds.sort()).toEqual(['a', 'b']);
    expect(r1.slots.map((s) => [formatTimeHu(s.start), s.technicianId])).toEqual([
      ['08:30', 'b'],
      ['09:00', 'b'],
      ['09:30', 'b'],
    ]);
  });
  it('indoklás: nincs illetékes technikus', () => {
    const r = suggestSlots({ technicians: [outsider], areas, job: job(60), fromDate: DAY, toDate: DAY, bookingsFor: () => [], options: { now: NOW } });
    expect(r.slots).toEqual([]);
    expect(r.explanation[0]).toMatch(/^Nincs illetékes technikus a\(z\) 7621 irányítószámra \(terület: .+\)\.$/);
    const why = (postalCode: string) => suggestSlots({ technicians: [outsider], areas, job: { ...job(60), postalCode }, fromDate: DAY, toDate: DAY, bookingsFor: () => [], options: { now: NOW } }).explanation[0];
    expect(why('')).toContain('hiányzik az irányítószám');
    expect(why('9999')).toContain('egyik területhez sincs felvéve');
  });
  it('indoklás: hiányzó kompetencia technikusonként', () => {
    const r = suggestSlots({ technicians: [tech({ skillIds: [] })], areas, job: job(60), fromDate: DAY, toDate: DAY, bookingsFor: () => [], options: { now: NOW }, skillNames: { fire: 'Tűzjelző' } });
    expect(r.explanation.join('\n')).toContain('Tóth Tamás: hiányzik – Tűzjelző');
  });
  it('indoklás: foglaltság és távollét napokra bontva', () => {
    const full = [booking('f', '08:30', '15:30', 30)];
    const t = tech({ absences: [{ start: at('00:00', '2027-03-02'), end: at('00:00', '2027-03-03') }] });
    const r = suggestSlots({ technicians: [t], areas, job: job(60), fromDate: DAY, toDate: '2027-03-02', bookingsFor: (_id, d) => (d === DAY ? full : []), options: { now: NOW } });
    expect(r.slots).toEqual([]);
    expect(r.explanation[0]).toContain('120 perc');
    expect(r.explanation[1]).toBe('Tóth Tamás: 1 nap foglalt, 1 nap távollét.');
  });
});

describe('Távollét-ütközés', () => {
  it('a pufferrel együtt vizsgál', () => {
    const b = [booking('v', '10:00', '11:00', 30)];
    expect(absenceConflicts({ start: at('11:15'), end: at('12:00') }, b)).toHaveLength(1);
    expect(absenceConflicts({ start: at('11:30'), end: at('12:00') }, b)).toHaveLength(0);
  });
});

describe('visitConflicts', () => {
  const h = (hh: number, mm = 0) => Date.UTC(2026, 11, 22, hh, mm);
  const v = (id: string, tech: string, s: number, e: number, status = 'scheduled', buf = 30) => ({ id, technicianId: tech, start: s, end: e, status, travelBufferMinutes: buf });
  it('átfedés, utazási idő hiánya, és ami nem ütközés', async () => {
    const { visitConflicts, describeVisitConflict } = await import('../src/scheduling');
    const m = visitConflicts([
      v('a', 't1', h(9), h(11)),
      v('b', 't1', h(10), h(12)), // fedi a-t
      v('c', 't1', h(12, 15), h(13)), // b után 15 perc < 30 perc utazás
      v('d', 't1', h(14), h(15)), // rendben
      v('e', 't2', h(9), h(11)), // másik technikus
      v('f', 't1', h(14, 30), h(15), 'cancelled'), // visszavont: nem számít
    ]);
    expect(m.get('a')).toEqual({ kind: 'overlap', withIds: ['b'] });
    expect(m.get('b')!.kind).toBe('overlap');
    expect(m.get('b')!.withIds.sort()).toEqual(['a', 'c']);
    expect(m.get('c')).toEqual({ kind: 'travel', withIds: ['b'] });
    expect(m.has('d')).toBe(false);
    expect(m.has('e')).toBe(false);
    expect(m.has('f')).toBe(false);
    expect(describeVisitConflict(m.get('c')!)).toContain('utazási');
  });
});
