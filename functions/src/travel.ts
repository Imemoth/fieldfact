/**
 * Menetidős kiosztási segéd (terv: https://claude.ai/artifact/AJaQTfCXPgUyzEiJRTTmmS).
 * - helyszín-koordináták (openrouteservice címkeresés, kézi pontosítás),
 * - technikus lakhely-települése (reggeli kiindulópont),
 * - kiosztási jelöltek menetidővel és legkorábbi érkezéssel,
 * - napi menetidők a naptár kiszállásai között.
 * Csak cím és koordináta megy ki a szolgáltatásnak, név vagy munkautasítás nem.
 */
import type { DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { checkEligibility, describeIneligibility, type SchedTechnician } from '../../shared/src/scheduling';
import {
  earliestArrival,
  estimateSeconds,
  geocodeQuery,
  isValidGeo,
  pickOrigin,
  rankTravelOptions,
  travelMinutes,
  travelPairKey,
  type DayVisit,
  type GeoPoint,
  type TravelOption,
} from '../../shared/src/travel';
import { callable, optString, reqNumber, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, userActor } from './lib/events';
import { FieldValue, col, db, tsToMs } from './lib/firebase';
import { jobOf } from './lib/booking';
import { durationsTo, geocode, orsEnabled } from './lib/ors';
import { freshIndex, refreshIndex } from './lib/listIndex';
import { loadAreas, loadSkillNames, loadTechnicians } from './lib/repo';
import { minicrmConfig } from './minicrmSync';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
type DayVisitX = DayVisit & { workOrderId: string; workOrderNumber: string; technicianName: string; status: string };
/** Az ORS ingyenes kerete percenként 100 címkeresés: ennél ritkábban hívjuk. */
const GEOCODE_INTERVAL_MS = 700;
/** Egy kérésen belül legfeljebb ennyi hiányzó helyszín-koordinátát pótolunk (Netlify 10 mp-es keret). */
const ON_DEMAND_GEOCODE_MAX = 6;

export type GeoStatus = 'ok' | 'manual' | 'not_found';

function siteGeo(d: Record<string, unknown> | undefined): GeoPoint | null {
  const g = d?.geo as GeoPoint | undefined;
  return isValidGeo(g) ? { lat: g.lat, lng: g.lng } : null;
}

/** Kell-e (újra) geokódolni a helyszínt: nincs koordináta, vagy azóta megváltozott a cím (kézi kivételével). */
export function needsGeocode(d: Record<string, unknown>): boolean {
  const query = geocodeQuery(d as { postalCode?: string; city?: string; street?: string });
  if (!query) return false;
  if (d.geoStatus === 'manual') return false;
  if (d.geoQuery !== query) return true;
  return d.geoStatus !== 'ok' && d.geoStatus !== 'not_found';
}

/** Egy helyszín geokódolása és mentése. Kivételt dob, ha a szolgáltatás nem érhető el. */
export async function geocodeSite(ref: DocumentReference, d: Record<string, unknown>): Promise<GeoPoint | null> {
  const query = geocodeQuery(d as { postalCode?: string; city?: string; street?: string });
  if (!query) return null;
  let hit = await geocode(query);
  // Ha az utca nem található, legalább a település (irányítószám + város) koordinátája.
  if (!hit && (d.postalCode || d.city)) hit = await geocode([d.postalCode, d.city].filter(Boolean).join(' '), { layers: 'locality,postalcode,localadmin' });
  if (!hit) {
    await ref.set({ geoStatus: 'not_found', geoQuery: query, geoAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return null;
  }
  await ref.set({ geo: hit.geo, geoStatus: 'ok', geoQuery: query, geoLabel: hit.label.slice(0, 200), geoAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return hit.geo;
}

export interface GeocodeSummary {
  checked: number;
  geocoded: number;
  notFound: number;
  remaining: number;
  error?: string;
}

/** A koordináta nélküli (vagy megváltozott című) helyszínek feldolgozása időkereten belül. */
export async function geocodePendingSites(opts: { budgetMs: number; max?: number }): Promise<GeocodeSummary> {
  const sum: GeocodeSummary = { checked: 0, geocoded: 0, notFound: 0, remaining: 0 };
  if (!orsEnabled()) return { ...sum, error: 'ORS_API_KEY nincs beállítva.' };
  const deadline = Date.now() + opts.budgetMs;
  const max = opts.max ?? 2000;
  const all = await freshIndex('sites');
  const pending = all.filter((e) => needsGeocode(e.data)).map((e) => ({ ref: col.sites().doc(e.id), data: () => e.data }));
  sum.checked = all.length;
  let i = 0;
  for (; i < pending.length && i < max && Date.now() < deadline; i++) {
    const t0 = Date.now();
    try {
      const g = await geocodeSite(pending[i].ref, pending[i].data());
      if (g) sum.geocoded++;
      else sum.notFound++;
    } catch (e) {
      sum.error = e instanceof Error ? e.message : String(e);
      break;
    }
    const wait = GEOCODE_INTERVAL_MS - (Date.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  sum.remaining = pending.length - i;
  if (sum.geocoded + sum.notFound) await refreshIndex('sites', { force: true }).catch(() => undefined);
  return sum;
}

// ---------- menetidő gyorsítótárral ----------
const CACHE_TTL_MS = 30 * 24 * 3600_000;

/** Menetidők (másodperc, forgalom nélkül) több forrásból egy célba; gyorsítótár, majd ORS, végül légvonalbeli becslés. */
export async function travelSeconds(sources: GeoPoint[], dest: GeoPoint): Promise<{ seconds: (number | null)[]; estimated: boolean[] }> {
  const keys = sources.map((s) => travelPairKey(s, dest));
  const seconds: (number | null)[] = sources.map(() => null);
  const estimated = sources.map(() => false);
  const uniq = [...new Set(keys)];
  const cached = new Map<string, number>();
  if (uniq.length) {
    const snaps = await db.getAll(...uniq.map((k) => col.travelCache().doc(k)));
    for (const s of snaps) {
      const d = s.data();
      if (d && typeof d.seconds === 'number' && Date.now() - tsToMs(d.at) < CACHE_TTL_MS) cached.set(s.id, d.seconds);
    }
  }
  const missingIdx = keys.map((k, i) => (cached.has(k) ? -1 : i)).filter((i) => i >= 0);
  // Ugyanaz a pont önmagába: 0.
  const fetchIdx = missingIdx.filter((i) => keys[i].split('__')[0] !== keys[i].split('__')[1]);
  let fetched: (number | null)[] | null = null;
  if (fetchIdx.length && orsEnabled()) {
    try {
      fetched = await durationsTo(fetchIdx.map((i) => sources[i]), dest);
    } catch (e) {
      console.warn('ORS mátrix hiba, becslés lesz:', e instanceof Error ? e.message : e);
    }
  }
  const batch = db.batch();
  let writes = 0;
  keys.forEach((k, i) => {
    if (cached.has(k)) seconds[i] = cached.get(k)!;
    else if (k.split('__')[0] === k.split('__')[1]) seconds[i] = 0;
  });
  fetchIdx.forEach((i, j) => {
    const v = fetched?.[j];
    if (typeof v === 'number') {
      seconds[i] = v;
      if (!cached.has(keys[i])) {
        batch.set(col.travelCache().doc(keys[i]), { seconds: v, at: FieldValue.serverTimestamp() });
        cached.set(keys[i], v);
        writes++;
      }
    } else {
      seconds[i] = estimateSeconds(sources[i], dest);
      estimated[i] = true;
    }
  });
  if (writes) await batch.commit().catch((e) => console.warn('travelCache írás hiba', e));
  return { seconds, estimated };
}

async function ensureSiteGeo(siteId: string): Promise<{ geo: GeoPoint | null; postalCode: string; status: string }> {
  const ref = col.sites().doc(siteId);
  const snap = await ref.get();
  const d = snap.data() ?? {};
  let geo = siteGeo(d);
  if (!geo && orsEnabled() && needsGeocode(d)) {
    try {
      geo = await geocodeSite(ref, d);
    } catch (e) {
      console.warn('geokódolás hiba', e instanceof Error ? e.message : e);
    }
  }
  return { geo, postalCode: String(d.postalCode ?? ''), status: geo ? 'ok' : String(d.geoStatus ?? 'pending') };
}

/** Egy nap kiszállásai technikusonként (lemondottak nélkül), a helyszín-koordinátákkal. */
async function dayVisitsByTech(date: string, excludeVisitId?: string): Promise<Map<string, DayVisitX[]>> {
  const snap = await col.visits().where('localDate', '==', date).get();
  const docs = snap.docs.filter((v) => v.data().status !== 'cancelled' && v.id !== excludeVisitId);
  const siteIds = [...new Set(docs.map((v) => String(v.data().siteId ?? '')).filter(Boolean))];
  const sites = new Map<string, DocumentSnapshot>();
  for (let i = 0; i < siteIds.length; i += 300) {
    const chunk = siteIds.slice(i, i + 300);
    for (const s of await db.getAll(...chunk.map((id) => col.sites().doc(id)))) sites.set(s.id, s);
  }
  // Koordináta nélküli helyszínek pótlása helyben (néhány; a többit a háttérfeldolgozás végzi).
  if (orsEnabled()) {
    let n = 0;
    for (const [id, s] of sites) {
      if (n >= ON_DEMAND_GEOCODE_MAX) break;
      const d = s.data();
      if (!d || siteGeo(d) || !needsGeocode(d)) continue;
      n++;
      try {
        const geo = await geocodeSite(s.ref, d);
        if (geo) sites.set(id, { ...s, data: () => ({ ...d, geo }) } as unknown as DocumentSnapshot);
      } catch (e) {
        console.warn('geokódolás hiba', e instanceof Error ? e.message : e);
        break;
      }
    }
  }
  const map = new Map<string, DayVisitX[]>();
  for (const v of docs) {
    const d = v.data();
    const site = sites.get(String(d.siteId ?? ''))?.data();
    const item = {
      visitId: v.id,
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNumber: String(d.workOrderNumber ?? ''),
      technicianName: String(d.technicianName ?? ''),
      status: String(d.status ?? ''),
      start: tsToMs(d.start),
      end: tsToMs(d.end),
      siteName: String(d.snapshot?.siteName ?? site?.name ?? ''),
      postalCode: String(d.postalCode ?? site?.postalCode ?? ''),
      geo: siteGeo(site),
    };
    const list = map.get(String(d.technicianId)) ?? [];
    list.push(item);
    map.set(String(d.technicianId), list);
  }
  for (const list of map.values()) list.sort((a, b) => a.start - b.start);
  return map;
}

async function loadHomes(): Promise<Map<string, { homeTown?: string; homeGeo?: GeoPoint | null }>> {
  const snap = await col.technicians().where('isTechnician', '==', true).get();
  return new Map(snap.docs.map((d) => [d.id, { homeTown: d.data().homeTown ? String(d.data().homeTown) : undefined, homeGeo: siteGeo({ geo: d.data().homeGeo }) }]));
}

export interface TravelOptionsResult {
  date: string;
  siteGeo: GeoPoint | null;
  siteGeoStatus: string;
  /** false: nincs ORS-kulcs vagy koordináta – a lista menetidő nélkül. */
  travelAvailable: boolean;
  options: TravelOption[];
  notes: string[];
}

/** Kiosztási jelöltek a kiválasztott napra: előző munka, menetidő, legkorábbi érkezés (területen kívüliek is, jelölve). */
export const travelOptions = callable<{ workOrderId: string; date: string; start?: number }, TravelOptionsResult>(async (req) => {
  await requireUser(req, 'dispatcher', 'viewer');
  const workOrderId = reqString(req.data?.workOrderId, 'munkalap', 128);
  const date = reqString(req.data?.date, 'nap', 10);
  if (!DATE_RE.test(date)) fail('VALIDATION', 'Hibás nap (ÉÉÉÉ-HH-NN).');
  const before = typeof req.data?.start === 'number' && Number.isFinite(req.data.start) ? req.data.start : undefined;
  const wo = (await col.workOrders().doc(workOrderId).get()).data();
  if (!wo) fail('NOT_FOUND');
  const notes: string[] = [];
  const [site, areas, techs, skillNames, homes, byTech] = await Promise.all([
    ensureSiteGeo(String(wo.siteId)),
    loadAreas(),
    loadTechnicians(),
    loadSkillNames(),
    loadHomes(),
    dayVisitsByTech(date, wo.activeVisitId ?? undefined),
  ]);
  if (!orsEnabled()) notes.push('A menetidő-szolgáltatás nincs beállítva (ORS_API_KEY), ezért légvonalbeli becslés látszik.');
  if (!site.geo) notes.push('A helyszín címéhez nincs koordináta – menetidő nem számolható. A helyszín oldalán kézzel megadható.');
  const job = jobOf(wo.snapshot);
  const prelim = techs.map((t: SchedTechnician) => {
    const elig = checkEligibility(t, job, areas);
    const visits = byTech.get(t.id) ?? [];
    const origin = pickOrigin({ workingHours: t.workingHours, ...homes.get(t.id) }, date, visits, before);
    return { t, elig, visits, origin };
  });
  const withGeo = site.geo ? prelim.filter((p) => p.origin.geo) : [];
  const { seconds, estimated } = site.geo && withGeo.length ? await travelSeconds(withGeo.map((p) => p.origin.geo!), site.geo) : { seconds: [], estimated: [] };
  const secByTech = new Map(withGeo.map((p, i) => [p.t.id, { s: seconds[i], est: estimated[i] }]));
  const options: TravelOption[] = prelim.map(({ t, elig, visits, origin }) => {
    const r = secByTech.get(t.id);
    const mins = r && r.s !== null && origin.departAt !== null ? travelMinutes(r.s, origin.departAt, [origin.postalCode, site.postalCode]) : null;
    return {
      technicianId: t.id,
      technicianName: t.displayName,
      eligible: elig.eligible,
      ineligibleReason: elig.eligible ? undefined : elig.reasons.map((x) => describeIneligibility(x, job, skillNames)).join(' '),
      origin,
      travelMinutes: mins,
      estimated: r?.est || undefined,
      earliestArrival: earliestArrival(origin, mins),
      visitsToday: visits.length,
      worksToday: origin.departAt !== null,
    };
  });
  return { date, siteGeo: site.geo, siteGeoStatus: site.status, travelAvailable: orsEnabled() && !!site.geo, options: rankTravelOptions(options), notes };
});

export interface DayTravelLeg {
  technicianId: string;
  fromVisitId: string | null;
  toVisitId: string;
  /** Menetidő percben, ráhagyással; null, ha nem számolható. */
  minutes: number | null;
  estimated?: boolean;
  /** Rendelkezésre álló idő percben (előző vége → következő kezdete); null a nap első kiszállásánál. */
  gapMinutes: number | null;
  fromLabel: string;
}

/** Napi menetidők a naptár kiszállásai között (és a lakhelyről az első kiszállásig). */
export const dayTravel = callable<{ date: string; technicianIds?: string[] }, { date: string; legs: DayTravelLeg[]; travelAvailable: boolean }>(async (req) => {
  await requireUser(req, 'dispatcher', 'viewer');
  const date = reqString(req.data?.date, 'nap', 10);
  if (!DATE_RE.test(date)) fail('VALIDATION', 'Hibás nap (ÉÉÉÉ-HH-NN).');
  const only = Array.isArray(req.data?.technicianIds) ? new Set(req.data.technicianIds.map(String)) : null;
  const [byTech, homes] = await Promise.all([dayVisitsByTech(date), loadHomes()]);
  type Pending = Omit<DayTravelLeg, 'minutes' | 'estimated'> & { from: GeoPoint | null; to: GeoPoint | null; departAt: number; pcs: string[] };
  const pending: Pending[] = [];
  for (const [techId, visits] of byTech) {
    if (only && !only.has(techId)) continue;
    const home = homes.get(techId);
    visits.forEach((v, i) => {
      if (i === 0) {
        if (home?.homeGeo) pending.push({ technicianId: techId, fromVisitId: null, toVisitId: v.visitId, gapMinutes: null, fromLabel: `Lakhely: ${home.homeTown}`, from: home.homeGeo, to: v.geo, departAt: v.start, pcs: [v.postalCode] });
        return;
      }
      const p = visits[i - 1];
      pending.push({ technicianId: techId, fromVisitId: p.visitId, toVisitId: v.visitId, gapMinutes: Math.round((v.start - p.end) / 60_000), fromLabel: p.siteName, from: p.geo, to: v.geo, departAt: p.end, pcs: [p.postalCode, v.postalCode] });
    });
  }
  // Célonként egy mátrix-lekérés (a gyorsítótár után többnyire egy sem).
  const byDest = new Map<string, number[]>();
  pending.forEach((p, i) => {
    if (!p.from || !p.to) return;
    const k = `${p.to.lat}_${p.to.lng}`;
    byDest.set(k, [...(byDest.get(k) ?? []), i]);
  });
  const result: DayTravelLeg[] = pending.map(({ from: _f, to: _t, departAt: _d, pcs: _p, ...rest }) => ({ ...rest, minutes: null }));
  for (const idxs of byDest.values()) {
    const dest = pending[idxs[0]].to!;
    const r = await travelSeconds(idxs.map((i) => pending[i].from!), dest);
    idxs.forEach((i, j) => {
      const s = r.seconds[j];
      result[i].minutes = s === null ? null : travelMinutes(s, pending[i].departAt, pending[i].pcs);
      if (r.estimated[j]) result[i].estimated = true;
    });
  }
  return { date, legs: result, travelAvailable: orsEnabled() };
});

/** Helyszín koordinátájának kézi megadása (vagy törlése → újra geokódolható). */
export const setSiteLocation = callable<{ siteId: string; lat?: number | null; lng?: number | null }, { ok: true; geo: GeoPoint | null }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const siteId = reqString(req.data?.siteId, 'objektum', 128);
  const ref = col.sites().doc(siteId);
  const snap = await ref.get();
  if (!snap.exists) fail('NOT_FOUND');
  if (req.data.lat === null || req.data.lat === undefined) {
    await ref.set({ geo: FieldValue.delete(), geoStatus: FieldValue.delete(), geoQuery: FieldValue.delete(), geoLabel: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    const g = orsEnabled() ? await ensureSiteGeo(siteId).catch(() => null) : null;
    return { ok: true, geo: g?.geo ?? null };
  }
  const geo = { lat: reqNumber(req.data.lat, 'szélesség'), lng: reqNumber(req.data.lng, 'hosszúság') };
  if (!isValidGeo(geo) || geo.lat < 45.5 || geo.lat > 48.7 || geo.lng < 16 || geo.lng > 23) fail('VALIDATION', 'A koordináta nem Magyarország területére esik.');
  await ref.set({ geo, geoStatus: 'manual', geoAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await db.runTransaction(async (tx) => {
    addEvent(tx, { type: 'SITE_LOCATION_SET', message: `Objektum koordinátája kézzel megadva: ${snap.data()!.name}`, actor: userActor(actor), data: { siteId } });
  });
  return { ok: true, geo };
});

/** Technikus lakhelyének települése (reggeli kiindulópont); csak település, pontos cím nem. */
export const setTechnicianHome = callable<{ uid: string; homeTown?: string | null }, { ok: true; homeTown: string | null; found: boolean }>(async (req) => {
  await requireUser(req, 'admin', 'dispatcher');
  const uid = reqString(req.data?.uid, 'uid', 128);
  const homeTown = optString(req.data?.homeTown, 'település', 80);
  const ref = col.technicians().doc(uid);
  if (!(await ref.get()).exists) fail('NOT_FOUND');
  if (!homeTown) {
    await ref.set({ homeTown: FieldValue.delete(), homeGeo: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true, homeTown: null, found: false };
  }
  if (/\d/.test(homeTown) && !/^\d{4}\s+\S/.test(homeTown)) fail('VALIDATION', 'Csak a település nevét add meg (pontos cím nem kell).');
  let homeGeo: GeoPoint | null = null;
  if (orsEnabled()) {
    try {
      homeGeo = (await geocode(homeTown, { layers: 'locality,localadmin,borough,postalcode' }))?.geo ?? null;
    } catch (e) {
      console.warn('lakhely geokódolás hiba', e instanceof Error ? e.message : e);
    }
  }
  await ref.set({ homeTown, homeGeo: homeGeo ?? FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, homeTown, found: !!homeGeo };
});

/** Koordináta nélküli helyszínek feldolgozása (Netlifyn háttérfüggvényben, máshol azonnal, rövid kerettel). */
export const geocodeSites = callable<Record<string, never>, GeocodeSummary & { queued?: boolean }>(async (req) => {
  const actor = await requireUser(req, 'admin', 'dispatcher');
  if (!orsEnabled()) fail('VALIDATION', 'A menetidő-szolgáltatás nincs beállítva (ORS_API_KEY).');
  const cfg = minicrmConfig();
  if (cfg.backgroundUrl && cfg.internalToken) {
    const res = await fetch(cfg.backgroundUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fieldfact-token': cfg.internalToken },
      body: JSON.stringify({ task: 'geocode', actorName: actor.name }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status !== 202 && !res.ok) throw new Error(`A háttérfeldolgozás nem indult el (HTTP ${res.status}).`);
    return { checked: 0, geocoded: 0, notFound: 0, remaining: 0, queued: true };
  }
  return geocodePendingSites({ budgetMs: 40_000 });
});

/** Koordináta-állapot összesítő a helyszínekről (a MiniCRM-oldal kártyájához). */
export const geocodeStatus = callable<Record<string, never>, { total: number; ok: number; manual: number; notFound: number; pending: number; orsEnabled: boolean }>(async (req) => {
  await requireUser(req, 'admin', 'dispatcher');
  const all = await freshIndex('sites');
  const r = { total: all.length, ok: 0, manual: 0, notFound: 0, pending: 0, orsEnabled: orsEnabled() };
  for (const d of all) {
    const x = d.data;
    if (needsGeocode(x)) r.pending++;
    else if (x.geoStatus === 'manual') r.manual++;
    else if (x.geoStatus === 'not_found') r.notFound++;
    else if (siteGeo(x)) r.ok++;
    else r.pending++;
  }
  return r;
});


// ---------- térkép ----------
const MAP_CACHE_TTL_MS = 10 * 60_000;
const ACTIVE_STATUSES = ['unscheduled', 'scheduled', 'in_progress'];

export interface MapPoint {
  workOrderId: string;
  number: string;
  status: string;
  siteName: string;
  address: string;
  serviceName: string;
  geo: GeoPoint;
  technicianId: string | null;
  technicianName: string | null;
  start: number | null;
}

async function buildMapPoints(): Promise<{ points: MapPoint[]; missingGeo: number }> {
  // Listaindexből (lib/listIndex.ts): néhány szilánk-olvasás a teljes munkalap- és helyszín-gyűjtemény helyett.
  const [woIdx, siteIdx] = await Promise.all([freshIndex('workOrders'), freshIndex('sites')]);
  const wos = { docs: woIdx.filter((e) => ACTIVE_STATUSES.includes(String(e.data.status))).map((e) => ({ id: e.id, data: () => e.data })) };
  const sites = new Map<string, Record<string, unknown>>(siteIdx.map((e) => [e.id, e.data]));
  const points: MapPoint[] = [];
  let missingGeo = 0;
  for (const w of wos.docs) {
    const d = w.data();
    const geo = siteGeo(sites.get(String(d.siteId)));
    if (!geo) {
      missingGeo++;
      continue;
    }
    points.push({
      workOrderId: w.id,
      number: String(d.number ?? ''),
      status: String(d.status),
      siteName: String(d.snapshot?.siteName ?? ''),
      address: String(d.snapshot?.siteAddress ?? ''),
      serviceName: String(d.snapshot?.serviceName ?? ''),
      geo,
      technicianId: d.activeTechnicianId ? String(d.activeTechnicianId) : null,
      technicianName: d.activeTechnicianName ? String(d.activeTechnicianName) : null,
      start: d.activeVisitStart ? tsToMs(d.activeVisitStart) : null,
    });
  }
  return { points, missingGeo };
}

/**
 * Térkép: az aktív munkák koordinátával (10 perces gyorsítótárral, hogy a Spark napi olvasási kerete bírja),
 * és ha van megadott nap, aznapi kiszállások technikusonként (útvonal).
 */
export const mapData = callable<{ date?: string; refresh?: boolean }, { points: MapPoint[]; missingGeo: number; builtAt: number; day?: { date: string; visits: DayVisitX[] } }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher', 'viewer');
  const date = req.data?.date ? reqString(req.data.date, 'nap', 10) : null;
  if (date && !DATE_RE.test(date)) fail('VALIDATION', 'Hibás nap (ÉÉÉÉ-HH-NN).');
  const cacheRef = db.collection('mapCache').doc('active');
  const cached = (await cacheRef.get()).data();
  const canRefresh = req.data?.refresh === true && actor.roles.includes('dispatcher');
  let base: { points: MapPoint[]; missingGeo: number; builtAt: number };
  if (cached && !canRefresh && Date.now() - Number(cached.builtAt ?? 0) < MAP_CACHE_TTL_MS) {
    base = { points: (cached.points ?? []) as MapPoint[], missingGeo: Number(cached.missingGeo ?? 0), builtAt: Number(cached.builtAt) };
  } else {
    const built = await buildMapPoints();
    base = { ...built, builtAt: Date.now() };
    await cacheRef.set(base).catch((e) => console.warn('mapCache írás hiba', e));
  }
  if (!date) return base;
  const byTech = await dayVisitsByTech(date);
  const visits = [...byTech.values()].flat().map((v) => ({ ...v, technicianId: '' }));
  for (const [techId, list] of byTech) for (const v of list) visits.find((x) => x.visitId === v.visitId)!.technicianId = techId;
  visits.sort((a, b) => a.start - b.start);
  return { ...base, day: { date, visits } };
});
