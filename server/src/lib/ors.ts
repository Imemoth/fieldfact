/**
 * openrouteservice kliens (menetidős kiosztási segéd): címkeresés és autós menetidő-mátrix.
 * A régi api.openrouteservice.org címet megszüntették (HTTP 410), a kulcsok az api.heigit.org-on élnek tovább.
 * Kulcs: ORS_API_KEY (Vercel-változó). ORS_BASE_URL csak tesztben (hamis szerver).
 * Hibánál null-t ad: a hívó menetidő nélkül, a mostani módon működik tovább.
 */
import type { GeoPoint } from '../../../shared/src/travel';

export function orsConfig() {
  return {
    apiKey: process.env.ORS_API_KEY ?? '',
    baseUrl: (process.env.ORS_BASE_URL ?? 'https://api.heigit.org').replace(/\/$/, ''),
  };
}
export const orsEnabled = () => !!orsConfig().apiKey;

export interface GeocodeHit {
  geo: GeoPoint;
  label: string;
  /** ORS „confidence” 0–1. */
  confidence: number;
  /** Csak a település (vagy annál nagyobb egység) található, az utca nem. */
  cityOnly: boolean;
}

/** Cím → koordináta (Magyarországra szűkítve). null: nincs találat; kivétel: a szolgáltatás nem érhető el. */
export async function geocode(text: string, opts: { layers?: string } = {}): Promise<GeocodeHit | null> {
  const { apiKey, baseUrl } = orsConfig();
  if (!apiKey) throw new Error('ORS_API_KEY nincs beállítva.');
  const q = new URLSearchParams({ api_key: apiKey, text, 'boundary.country': 'HU', size: '1' });
  if (opts.layers) q.set('layers', opts.layers);
  const res = await fetch(`${baseUrl}/pelias/v1/search?${q}`, { signal: AbortSignal.timeout(8000) });
  if (res.status === 429) throw new Error('ORS: túl sok kérés (429).');
  if (!res.ok) throw new Error(`ORS geocode HTTP ${res.status}`);
  const j = (await res.json()) as { features?: { geometry?: { coordinates?: [number, number] }; properties?: { label?: string; confidence?: number; layer?: string } }[] };
  const f = j.features?.[0];
  const c = f?.geometry?.coordinates;
  if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  return { geo: { lat: c[1], lng: c[0] }, label: String(f?.properties?.label ?? ''), confidence: Number(f?.properties?.confidence ?? 0), cityOnly: ['locality', 'localadmin', 'county', 'region', 'country'].includes(f?.properties?.layer ?? '') };
}

/** Autós menetidő (másodperc) minden forrásból egy célba. A null elem: nincs útvonal. */
export async function durationsTo(sources: GeoPoint[], dest: GeoPoint): Promise<(number | null)[]> {
  const { apiKey, baseUrl } = orsConfig();
  if (!apiKey) throw new Error('ORS_API_KEY nincs beállítva.');
  if (!sources.length) return [];
  const locations = [...sources, dest].map((p) => [p.lng, p.lat]);
  const res = await fetch(`${baseUrl}/openrouteservice/v2/matrix/driving-car`, {
    method: 'POST',
    headers: { Authorization: apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ locations, sources: sources.map((_, i) => i), destinations: [sources.length], metrics: ['duration'] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`ORS matrix HTTP ${res.status}`);
  const j = (await res.json()) as { durations?: (number | null)[][] };
  return sources.map((_, i) => {
    const v = j.durations?.[i]?.[0];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  });
}
