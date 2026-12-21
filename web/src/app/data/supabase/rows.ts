/** Adatbázissor (snake_case, ISO időpontok) → domain objektum (camelCase, Date). */
type Row = Record<string, unknown>;

const RENAMED: Record<string, string> = { start_at: 'start', end_at: 'end' };
const TIMESTAMPS = new Set(['start_at', 'end_at', 'at', 'geo_at', 'created_at', 'updated_at', 'started_at', 'finished_at', 'completed_at', 'cancelled_at', 'active_visit_start', 'booking_link_expires_at']);
/** Időpontok a JSON-oszlopokon belül. */
const JSON_TIMESTAMPS: Record<string, string[]> = { absences: ['start', 'end'], previous_visits: ['date'], external: ['syncedAt', 'checkedAt'] };

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const toDate = (v: unknown) => (typeof v === 'string' ? new Date(v) : v);

function nestedDates(v: unknown, keys: string[]): unknown {
  if (Array.isArray(v)) return v.map((x) => nestedDates(x, keys));
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, keys.includes(k) ? toDate(x) : x]));
}

export function fromRow<T>(row: Row): T {
  const out: Row = {};
  for (const [name, v] of Object.entries(row)) {
    const value = TIMESTAMPS.has(name) ? toDate(v) : JSON_TIMESTAMPS[name] ? nestedDates(v, JSON_TIMESTAMPS[name]) : v;
    out[RENAMED[name] ?? camel(name)] = value;
  }
  return out as T;
}

/** Munkatárs / technikus sora: a domain típus `uid` néven várja az azonosítót. */
export function withUid<T>(row: Row): T {
  const { id, ...rest } = fromRow<Row>(row);
  return { ...rest, uid: id, ...('email' in rest ? { email: rest['email'] ?? '' } : {}) } as T;
}
