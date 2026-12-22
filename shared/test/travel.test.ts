import { describe, expect, it } from 'vitest';
import type { WeeklyHours } from '../src/model';
import { zonedMs } from '../src/time';
import {
  earliestArrival,
  estimateSeconds,
  budapestDistrictGeo,
  geocodeQuery,
  haversineKm,
  isBudapestPostalCode,
  isValidGeo,
  pickOrigin,
  rankTravelOptions,
  trafficFactor,
  travelMinutes,
  travelPairKey,
  type DayVisit,
  type TravelOption,
} from '../src/travel';

const BP = { lat: 47.4979, lng: 19.0402 };
const PECS = { lat: 46.0727, lng: 18.2323 };
const hours: WeeklyHours = { '1': [{ start: '08:00', end: '16:00' }] };
const MON = '2027-01-04';

describe('menetidő: forgalmi ráhagyás', () => {
  it('Budapesten csúcsidőben +20%, máskor és vidéken nem', () => {
    expect(trafficFactor(zonedMs(MON, '07:30'), ['1111'])).toBe(1.2);
    expect(trafficFactor(zonedMs(MON, '16:59'), ['7621', '1043'])).toBe(1.2);
    expect(trafficFactor(zonedMs(MON, '10:00'), ['1111'])).toBe(1);
    expect(trafficFactor(zonedMs(MON, '18:00'), ['1111'])).toBe(1);
    expect(trafficFactor(zonedMs(MON, '08:00'), ['7621', '2120'])).toBe(1);
  });
  it('percre kerekít felfelé a ráhagyással', () => {
    expect(travelMinutes(1500, zonedMs(MON, '08:00'), ['1111'])).toBe(30);
    expect(travelMinutes(1500, zonedMs(MON, '11:00'), ['1111'])).toBe(25);
    expect(travelMinutes(61, zonedMs(MON, '11:00'), ['7621'])).toBe(2);
  });
  it('budapesti irányítószám felismerése', () => {
    expect(isBudapestPostalCode('1024')).toBe(true);
    expect(isBudapestPostalCode('2120')).toBe(false);
    expect(isBudapestPostalCode('')).toBe(false);
  });
});

describe('menetidő: segédfüggvények', () => {
  it('koordináta érvényessége', () => {
    expect(isValidGeo(BP)).toBe(true);
    expect(isValidGeo({ lat: 0, lng: 0 })).toBe(false);
    expect(isValidGeo({ lat: 91, lng: 0 })).toBe(false);
    expect(isValidGeo(null)).toBe(false);
  });
  it('légvonal Budapest–Pécs kb. 170 km, becslés kb. 2,5–3,5 óra', () => {
    expect(haversineKm(BP, PECS)).toBeGreaterThan(160);
    expect(haversineKm(BP, PECS)).toBeLessThan(180);
    const h = estimateSeconds(BP, PECS) / 3600;
    expect(h).toBeGreaterThan(4);
    expect(h).toBeLessThan(5.5);
  });
  it('gyorsítótár-kulcs irányfüggő, ~10 m-re kerekít', () => {
    expect(travelPairKey(BP, PECS)).not.toBe(travelPairKey(PECS, BP));
    expect(travelPairKey({ lat: 47.49791, lng: 19.04021 }, PECS)).toBe(travelPairKey(BP, PECS));
  });
  it('geokódolási címszöveg', () => {
    expect(geocodeQuery({ postalCode: '7621', city: 'Pécs', street: 'Papnövelde utca 1' })).toBe('7621 Pécs, Papnövelde utca 1');
    expect(geocodeQuery({ postalCode: '', city: '', street: '' })).toBe('');
    expect(geocodeQuery({ postalCode: '1183', city: 'Budapest', street: 'Minta Géza u.2' })).toBe('1183 Budapest, Minta Géza utca 2');
    expect(geocodeQuery({ postalCode: '8060', city: '', street: 'Áruház 128 8060 Mór Akai út 8' })).toBe('8060 Mór Akai út 8');
    expect(geocodeQuery({ postalCode: '2100', city: '', street: '2100, Gödöllő Minta utca 5.' })).toBe('2100 Gödöllő Minta utca 5.');
    expect(geocodeQuery({ postalCode: '1096', city: 'Bp', street: 'Minta utca 25.' })).toBe('1096 Budapest, Minta utca 25.');
    expect(geocodeQuery({ postalCode: '1183', city: 'Budapest', street: 'Minta krt. 12/b' })).toBe('1183 Budapest, Minta körút 12/b');
  });

  it('budapesti kerület az irányítószámból', () => {
    expect(budapestDistrictGeo('1183')?.district).toBe(18);
    expect(budapestDistrictGeo('1011')?.district).toBe(1);
    expect(budapestDistrictGeo('1239')?.district).toBe(23);
    expect(budapestDistrictGeo('7621')).toBeNull();
    expect(budapestDistrictGeo('1007')).toBeNull();
  });
});

describe('menetidő: kiindulópont', () => {
  const v = (id: string, s: string, e: string, geo = BP): DayVisit => ({ visitId: id, start: zonedMs(MON, s), end: zonedMs(MON, e), siteName: id, postalCode: '1111', geo });
  it('az utolsó, megadott időpont előtt véget érő kiszállás', () => {
    const visits = [v('a', '08:00', '10:00'), v('b', '10:30', '12:00', PECS), v('c', '14:00', '15:00')];
    expect(pickOrigin({ workingHours: hours }, MON, visits, zonedMs(MON, '13:00'))).toMatchObject({ kind: 'visit', label: 'b', geo: PECS, departAt: zonedMs(MON, '12:00') });
    expect(pickOrigin({ workingHours: hours }, MON, visits).label).toBe('c');
  });
  it('előző munka nélkül a lakhely a műszakkezdéskor', () => {
    expect(pickOrigin({ workingHours: hours, homeTown: 'Érd', homeGeo: BP }, MON, [])).toMatchObject({ kind: 'home', label: 'Lakhely: Érd', departAt: zonedMs(MON, '08:00') });
  });
  it('lakhely nélkül nincs kiindulópont; szabadnapon nincs indulás', () => {
    expect(pickOrigin({ workingHours: hours }, MON, [])).toMatchObject({ kind: 'none', geo: null, departAt: zonedMs(MON, '08:00') });
    expect(pickOrigin({ workingHours: hours }, '2027-01-05', []).departAt).toBeNull();
  });
  it('legkorábbi érkezés = indulás + menetidő', () => {
    const o = pickOrigin({ workingHours: hours, homeTown: 'Érd', homeGeo: BP }, MON, []);
    expect(earliestArrival(o, 25)).toBe(zonedMs(MON, '08:25'));
    expect(earliestArrival(o, null)).toBe(zonedMs(MON, '08:00'));
  });
});

describe('menetidő: rangsor', () => {
  const o = (id: string, arr: number | null, mins: number | null, works = true): TravelOption => ({
    technicianId: id,
    technicianName: id,
    eligible: true,
    origin: { kind: 'visit', label: '', departAt: arr, geo: null },
    travelMinutes: mins,
    earliestArrival: arr,
    visitsToday: 0,
    worksToday: works,
  });
  it('dolgozók érkezés szerint, ismeretlen menetidő utánuk, nem dolgozók leghátul', () => {
    const r = rankTravelOptions([o('nem', null, null, false), o('ism', 100, null), o('b', 300, 10), o('a', 200, 10)]);
    expect(r.map((x) => x.technicianId)).toEqual(['a', 'b', 'ism', 'nem']);
  });
});
