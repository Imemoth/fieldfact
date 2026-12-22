/**
 * Menetidős kiosztási segéd – tiszta függvények (terv: „FieldFact – menetidős kiosztási segéd”).
 * A koordinátákat és a menetidőt a szerver kéri le (openrouteservice); itt csak a kiindulópont
 * kiválasztása, a forgalmi ráhagyás és a rangsor van, hogy egységtesztelhető legyen.
 */
import type { LocalDate } from './model';
import { minuteOfLocalDay, minutes } from './time';
import { workingIntervals, type SchedTechnician } from './scheduling';

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Budapesti csúcsidős ráhagyás (felhasználói döntés 2026-12-21: +20%). */
export const TRAFFIC_FACTOR = 1.2;
/** Csúcsidő Budapesten, helyi idő szerinti percben: 7–9 és 15–18 óra. */
export const PEAK_WINDOWS: readonly [number, number][] = [
  [7 * 60, 9 * 60],
  [15 * 60, 18 * 60],
];

export function isValidGeo(p: unknown): p is GeoPoint {
  const g = p as GeoPoint | null | undefined;
  return !!g && Number.isFinite(g.lat) && Number.isFinite(g.lng) && Math.abs(g.lat) <= 90 && Math.abs(g.lng) <= 180 && !(g.lat === 0 && g.lng === 0);
}

export function isBudapestPostalCode(pc: string | undefined | null): boolean {
  return /^1\d{3}$/.test(String(pc ?? '').trim());
}

/** Forgalmi szorzó: Budapest érintett (indulás vagy cél) és az indulás csúcsidőre esik. */
export function trafficFactor(departAt: number, postalCodes: (string | undefined | null)[]): number {
  if (!postalCodes.some(isBudapestPostalCode)) return 1;
  const m = minuteOfLocalDay(departAt);
  return PEAK_WINDOWS.some(([a, b]) => m >= a && m < b) ? TRAFFIC_FACTOR : 1;
}

/** Menetidő percben, forgalmi ráhagyással, felfelé kerekítve. */
export function travelMinutes(seconds: number, departAt: number, postalCodes: (string | undefined | null)[]): number {
  return Math.ceil((seconds / 60) * trafficFactor(departAt, postalCodes));
}

/** Gyorsítótár-kulcs két pont között (≈10 m-es kerekítés, irányfüggő). */
export function travelPairKey(a: GeoPoint, b: GeoPoint): string {
  const r = (n: number) => n.toFixed(4);
  return `${r(a.lat)}_${r(a.lng)}__${r(b.lat)}_${r(b.lng)}`;
}

/** Légvonalbeli távolság km-ben (tartalék, ha a menetidő-szolgáltatás nem érhető el). */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** A technikus egy napi kiszállása (a kiindulópont kiválasztásához). */
export interface DayVisit {
  visitId: string;
  start: number;
  end: number;
  siteName: string;
  postalCode: string;
  geo: GeoPoint | null;
}

export type OriginKind = 'visit' | 'home' | 'none';
export interface TravelOrigin {
  kind: OriginKind;
  label: string;
  /** Mikortól indulhat: az előző munka vége, illetve a műszakkezdés. */
  departAt: number | null;
  geo: GeoPoint | null;
  postalCode?: string;
}

/**
 * Kiindulópont: a megadott időpont (ha nincs: a nap vége) előtt utolsóként befejeződő kiszállás helyszíne;
 * ha aznap nincs előtte munka, a lakhely települése a műszakkezdéskor.
 */
export function pickOrigin(
  tech: Pick<SchedTechnician, 'workingHours'> & { homeTown?: string; homeGeo?: GeoPoint | null },
  date: LocalDate,
  visits: DayVisit[],
  before?: number,
): TravelOrigin {
  const prev = visits
    .filter((v) => before === undefined || v.end <= before)
    .sort((a, b) => a.end - b.end)
    .at(-1);
  if (prev) return { kind: 'visit', label: prev.siteName, departAt: prev.end, geo: prev.geo, postalCode: prev.postalCode };
  const shift = workingIntervals(tech.workingHours, date)[0];
  if (tech.homeTown && isValidGeo(tech.homeGeo)) {
    return { kind: 'home', label: `Lakhely: ${tech.homeTown}`, departAt: shift?.start ?? null, geo: tech.homeGeo };
  }
  return { kind: 'none', label: tech.homeTown ? `Lakhely: ${tech.homeTown} (nincs koordináta)` : 'Nincs előző munka, lakhely nincs megadva', departAt: shift?.start ?? null, geo: null };
}

export interface TravelOption {
  technicianId: string;
  technicianName: string;
  /** Területen és kompetencián belül van-e (különben csak tájékoztatásul, szürkén). */
  eligible: boolean;
  ineligibleReason?: string;
  origin: TravelOrigin;
  /** Menetidő percben (ráhagyással); null, ha nem számolható. */
  travelMinutes: number | null;
  /** Igen, ha a menetidő légvonalbeli becslés (a szolgáltatás nem volt elérhető). */
  estimated?: boolean;
  /** Legkorábbi érkezés (epoch ms); null, ha aznap nem dolgozik. */
  earliestArrival: number | null;
  /** Aznapi kiszállások száma. */
  visitsToday: number;
  worksToday: boolean;
}

/** Rangsor: aki aznap dolgozik, legkorábbi érkezés szerint; ismeretlen menetidő a végén; a nem dolgozók leghátul. */
export function rankTravelOptions(opts: TravelOption[]): TravelOption[] {
  const key = (o: TravelOption) => (o.earliestArrival === null ? Number.MAX_SAFE_INTEGER : o.earliestArrival) + (o.travelMinutes === null ? 1e12 : 0);
  return [...opts].sort((a, b) => Number(b.worksToday) - Number(a.worksToday) || key(a) - key(b) || a.technicianName.localeCompare(b.technicianName, 'hu'));
}

/** Legkorábbi érkezés: indulás + menetidő (ha nincs menetidő, az indulás). */
export function earliestArrival(origin: TravelOrigin, minutesOrNull: number | null): number | null {
  if (origin.departAt === null) return null;
  return origin.departAt + minutes(minutesOrNull ?? 0);
}

/** Tartalék becslés légvonalból: 1,35-ös kerülőszorzó, 50 km/h átlag. */
export function estimateSeconds(a: GeoPoint, b: GeoPoint): number {
  return Math.round(((haversineKm(a, b) * 1.35) / 50) * 3600);
}

/** Geokódoláshoz használt címszöveg (irányítószám, település, utca). */
export function geocodeQuery(site: { postalCode?: string; city?: string; street?: string }): string {
  // „Gulner Gyula u.2” → „Gulner Gyula utca 2”: a címkereső a rövidítést nem ismeri fel.
  const street = String(site.street ?? '').replace(/\s*\([^)]*\)$/, '').replace(/(\s)u\.\s*(?=\d|$)/i, '$1utca ').replace(/(\s)krt\.\s*(?=\d|$)/i, '$1körút ').trim();
  const city = String(site.city ?? '').replace(/^bp\.?$/i, 'Budapest');
  // Fel nem bontható cím („Áruház 128 8060 Mór Akai út 8”): az irányítószámtól kezdődő rész a tényleges cím.
  if (!city && site.postalCode) {
    const at = street.lastIndexOf(site.postalCode);
    const rest = at >= 0 ? street.slice(at + site.postalCode.length).replace(/^[\s,]+/, '') : '';
    if (rest) return `${site.postalCode} ${rest}`;
  }
  return [[site.postalCode, city].filter(Boolean).join(' '), street].filter(Boolean).join(', ').trim();
}

/** A budapesti kerületek közelítő középpontja (I–XXIII.). */
const BUDAPEST_DISTRICTS: [number, number][] = [
  [47.497, 19.035], [47.535, 18.99], [47.567, 19.037], [47.567, 19.09], [47.5, 19.052], [47.508, 19.067], [47.502, 19.073], [47.489, 19.083],
  [47.47, 19.09], [47.482, 19.145], [47.463, 19.025], [47.5, 18.985], [47.533, 19.072], [47.517, 19.108], [47.562, 19.118], [47.515, 19.172],
  [47.48, 19.255], [47.44, 19.18], [47.455, 19.145], [47.435, 19.105], [47.425, 19.068], [47.425, 19.04], [47.395, 19.12],
];
/** Budapesti irányítószám (1KKx, KK = kerület) → a kerület közepe; más irányítószámnál null. */
export function budapestDistrictGeo(postalCode: string | undefined): { geo: GeoPoint; district: number } | null {
  const m = /^1(\d{2})\d$/.exec(String(postalCode ?? '').trim());
  const district = m ? Number(m[1]) : 0;
  const c = BUDAPEST_DISTRICTS[district - 1];
  return c ? { geo: { lat: c[0], lng: c[1] }, district } : null;
}
