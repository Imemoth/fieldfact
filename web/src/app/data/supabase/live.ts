/**
 * Élő lekérdezések. A Supabase Realtime csak jelez, hogy mi változott; a sorokat mindig a jogosultsággal védett
 * REST API-n olvassuk újra. Három esemény frissít: adatbázis-változás, saját módosítás (`poke`), és percenként egy
 * ellenőrzés, hogy a felület akkor se maradjon le, ha a hálózat nem engedi az élő (WebSocket) kapcsolatot.
 */
import type { PostgrestFilterBuilder } from '@supabase/supabase-js';
import { Observable, ReplaySubject, Subject, merge, share, timer } from 'rxjs';
import { supabase } from './client';

export type Table = 'users' | 'technicians' | 'skills' | 'areas' | 'services' | 'customers' | 'sites' | 'contacts' | 'work_orders' | 'visits' | 'events' | 'sync_runs';
export type Row = Record<string, unknown> & { id: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Select = PostgrestFilterBuilder<any, any, any, Row[], any, any, any>;

/** id: a változott sor; új tartalom törlésnél nincs. Üres esemény: bármi változhatott (újrakapcsolódás). */
interface Change {
  id?: string;
  row?: Row;
  deleted?: boolean;
}

const POLL_MS = 60_000;
const DEBOUNCE_MS = 120;
const PAGE = 1000;
const RETRY_MAX_MS = 15_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** Ennyivel az utolsó ismert módosítás elé nézünk vissza (egy tranzakció később válik láthatóvá, mint az időbélyege). */
const OVERLAP_MS = 15_000;

const channels = new Map<Table, Observable<Change>>();
function changes(table: Table): Observable<Change> {
  let c = channels.get(table);
  if (!c) {
    c = new Observable<Change>((sub) => {
      const channel = supabase()
        .channel(`ff-${table}-${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: '*', schema: 'public', table }, (p) => {
          const row = (p.eventType === 'DELETE' ? p.old : p.new) as Row;
          sub.next({ id: row?.id, row: p.eventType === 'DELETE' ? undefined : row, deleted: p.eventType === 'DELETE' });
        })
        .subscribe((status) => {
          if (status !== 'SUBSCRIBED') return;
          // Az első lekérdezés és a feliratkozás közti, illetve a megszakadás alatti változások pótlása.
          sub.next({});
        });
      return () => void supabase().removeChannel(channel);
    }).pipe(share({ resetOnRefCountZero: () => timer(5_000) }));
    channels.set(table, c);
  }
  return c;
}

const poked = new Subject<Change>();
/** Saját módosítás után: minden nyitott lekérdezés azonnal frissül. */
export const poke = () => poked.next({});

const ticks = new Observable<Change>((sub) => {
  const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
  const id = setInterval(() => visible() && sub.next({}), POLL_MS);
  const onVisible = () => visible() && sub.next({});
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(id);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  };
}).pipe(share());

interface QueryError {
  code: string;
  message: string;
}
/** Átmeneti hiba (hálózat, túlterhelés): újra kell próbálni, nem a felhasználó elé tenni. */
const isTransient = (e: QueryError) => e.code === 'unavailable';

async function rowsOf(q: Select): Promise<Row[]> {
  const { data, error, status } = await q.abortSignal(AbortSignal.timeout(REQUEST_TIMEOUT_MS));
  if (!error) return data ?? [];
  const transient = !status || status === 408 || status === 429 || status >= 500;
  throw { code: transient ? 'unavailable' : error.code || String(status), message: error.message } satisfies QueryError;
}

/** Frissítő ciklus: egyszerre egy lekérdezés fut; közben érkezett jelzésre utána még egy. */
function refresher(load: () => Promise<void>, onFatal: (e: unknown) => void) {
  let running = false;
  let again = false;
  let closed = false;
  let failures = 0;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const schedule = (ms: number) => {
    clearTimeout(timerId);
    timerId = setTimeout(() => void run(), ms);
  };
  async function run() {
    if (closed) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    again = false;
    try {
      await load();
      failures = 0;
    } catch (e) {
      if (closed) return;
      if (!isTransient(e as QueryError)) return onFatal(e);
      failures++;
      again = false;
      schedule(Math.min(RETRY_MAX_MS, 1000 * 2 ** (failures - 1)));
    } finally {
      running = false;
    }
    if (again) schedule(0);
  }
  return {
    now: () => void run(),
    soon: () => schedule(DEBOUNCE_MS),
    close: () => {
      closed = true;
      clearTimeout(timerId);
    },
  };
}

export interface WatchOptions<T> {
  table: Table;
  query: (q: Select) => Select;
  map: (row: Row) => T;
  /** Érintheti-e egy új vagy módosult sor az eredményt (a már kiadott sorok változása mindig érinti). */
  affects?: (row: Row) => boolean;
  /** Ennyi idő után, ha még semmilyen válasz nem jött, `unavailable` hibával zárul (különben tovább próbálkozik). */
  failAfterMs?: number;
}

/** Egy szűrt lekérdezés élő eredménye. */
export function watchRows<T>(o: WatchOptions<T>): Observable<T[]> {
  return new Observable<T[]>((sub) => {
    let ids = new Set<string>();
    let last: string | null = null;
    const deadline = o.failAfterMs
      ? setTimeout(() => last === null && sub.error({ code: 'unavailable', message: 'Nem érkezett válasz a szervertől.' }), o.failAfterMs)
      : undefined;
    const r = refresher(
      async () => {
        const rows = await rowsOf(o.query(supabase().from(o.table).select('*') as unknown as Select));
        ids = new Set(rows.map((x) => x.id));
        // Változatlan eredményt nem adunk ki újra: a felület ne rajzoljon feleslegesen.
        const text = JSON.stringify(rows);
        if (sub.closed || text === last) return;
        last = text;
        sub.next(rows.map(o.map));
      },
      (e) => sub.error(e),
    );
    const s = merge(changes(o.table), poked, ticks).subscribe((c) => {
      if (!c.id || ids.has(c.id) || (c.row && (!o.affects || o.affects(c.row)))) r.soon();
    });
    r.now();
    return () => {
      clearTimeout(deadline);
      r.close();
      s.unsubscribe();
    };
  });
}

export function watchRow<T>(table: Table, id: string, map: (row: Row) => T): Observable<T | null> {
  return new Observable<T | null>((sub) =>
    watchRows({ table, query: (q) => q.eq('id', id), map, affects: (row) => row.id === id }).subscribe({ next: (l) => sub.next(l[0] ?? null), error: (e) => sub.error(e) }),
  );
}

// ---------- teljes táblák (munkalapok, objektumok, ügyfelek) ----------
const wholeTables = new Map<Table, Observable<Row[]>>();

/** Kijelentkezéskor: a következő felhasználó ne lássa az előző memóriában tartott listáit. */
export function forgetCachedTables(): void {
  wholeTables.clear();
}

/**
 * Egy teljes tábla élő tartalma. Az első betöltés 1000-es lapokban olvas, utána csak az azóta módosult sorok jönnek
 * (`updated_at`). Táblánként egy közös példány él, és a lap elhagyása után fél percig megmarad.
 */
function wholeTable(table: Table): Observable<Row[]> {
  let o = wholeTables.get(table);
  if (!o) {
    o = new Observable<Row[]>((sub) => {
      const rows = new Map<string, Row>();
      let since: string | null = null;
      const deleted = new Set<string>();
      const load = async () => {
        const from = since;
        let changed = from === null;
        for (let lastId = ''; ; ) {
          let q = supabase().from(table).select('*').order('id').limit(PAGE) as unknown as Select;
          if (lastId) q = q.gt('id', lastId);
          if (from) q = q.gte('updated_at', new Date(Date.parse(from) - OVERLAP_MS).toISOString());
          const page = await rowsOf(q);
          for (const row of page) {
            const at = String(row['updated_at']);
            if (rows.get(row.id)?.['updated_at'] !== at) changed = true;
            rows.set(row.id, row);
            if (!since || Date.parse(at) > Date.parse(since)) since = at;
          }
          if (page.length < PAGE) break;
          lastId = page[page.length - 1].id;
        }
        since ??= new Date(0).toISOString();
        for (const id of deleted) changed = rows.delete(id) || changed;
        deleted.clear();
        if (changed && !sub.closed) sub.next([...rows.values()]);
      };
      const r = refresher(load, (e) => sub.error(e));
      const s = merge(changes(table), poked, ticks).subscribe((c) => {
        if (c.deleted && c.id) deleted.add(c.id);
        r.soon();
      });
      r.now();
      return () => {
        r.close();
        s.unsubscribe();
      };
    }).pipe(share({ connector: () => new ReplaySubject(1), resetOnError: true, resetOnComplete: true, resetOnRefCountZero: () => timer(30_000) }));
    wholeTables.set(table, o);
  }
  return o;
}

export function watchWholeTable<T>(table: 'work_orders' | 'sites' | 'customers', map: (row: Row) => T): Observable<T[]> {
  return new Observable<T[]>((sub) => wholeTable(table).subscribe({ next: (l) => sub.next(l.map(map)), error: (e) => sub.error(e) }));
}
