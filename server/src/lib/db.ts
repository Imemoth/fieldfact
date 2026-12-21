/**
 * Adatréteg Postgres (Supabase) fölött, dokumentumszerű hívásokkal: `col.visits().doc(id).get()`,
 * `.where(...)`, `db.runTransaction(tx => ...)`. A mezőnevek a kódban camelCase-ek, az oszlopok snake_case-ek
 * (lib/schema.ts); minden érték paraméterként megy az adatbázisba.
 *
 * Tranzakció: READ COMMITTED, sorzárral.
 *   - `tx.get(ref)` a sort zárolja (`FOR UPDATE`); ha még nincs ilyen sor, az azonosítót zárolja, így két
 *     párhuzamos létrehozás sem futhat egymás mellett.
 *   - `tx.get(query)` sima olvasás: ami miatta változhat, azt előbb a megfelelő sorral kell zárolni.
 *   - Holtpont vagy egyediség-ütközés esetén a művelet elölről újrafut, ezért a függvény csak az
 *     adatbázist módosíthatja.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { SUPABASE_ROOT_CA } from './supabase-ca';
import { TABLES, type CollectionName, type ColumnKind, type TableDef } from './schema';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Data = Record<string, any>;
type Op = '==' | '<' | '<=' | '>' | '>=' | 'in';

const SERVER_TIMESTAMP = Symbol('serverTimestamp');
const DELETE = Symbol('delete');
export const FieldValue = { serverTimestamp: () => SERVER_TIMESTAMP as unknown, delete: () => DELETE as unknown };

const DATE_OID = 1082;
const types = {
  // A naptári nap (visits.local_date) szövegként kell, nem időzónás Date-ként.
  getTypeParser: ((oid: number, format?: 'text' | 'binary') => (oid === DATE_OID ? (v: string) => v : pg.types.getTypeParser(oid, format as 'text'))) as typeof pg.types.getTypeParser,
};

let pool: pg.Pool | null = null;
export function getPool(): pg.Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('Hiányzó DATABASE_URL beállítás.');
    const local = /@(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url);
    pool = new pg.Pool({
      connectionString: url,
      types,
      max: Number(process.env.DATABASE_POOL_MAX ?? 8) || 8,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      ssl: local ? undefined : { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true },
    });
    pool.on('error', (e) => console.error('Adatbázis-kapcsolat hiba', e.message));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  const p = pool;
  pool = null;
  await p?.end();
}

type Queryable = Pick<pg.PoolClient, 'query'>;
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;
const tableOf = (d: TableDef) => `public.${q(d.table)}`;

/** Beágyazott (JSON) értékben a szerveridő-jelölő tényleges idővé, a hiányzó mező kihagyottá válik. */
function jsonValue(v: unknown): unknown {
  if (v === SERVER_TIMESTAMP) return new Date().toISOString();
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(jsonValue);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== DELETE).map(([k, x]) => [k, jsonValue(x)]));
  return v;
}
function toParam(v: unknown, kind: ColumnKind): unknown {
  if (v === null || v === undefined) return null;
  return kind === 'json' ? JSON.stringify(jsonValue(v)) : v;
}
const CAST: Partial<Record<ColumnKind, string>> = { json: '::jsonb', 'text[]': '::text[]' };

/** Egy mező SQL-kifejezése íráshoz; a paramétert a `params` végére teszi. */
function valueSql(v: unknown, kind: ColumnKind, params: unknown[]): string {
  if (v === SERVER_TIMESTAMP) return 'clock_timestamp()';
  if (v === DELETE) return 'default';
  params.push(toParam(v, kind));
  return `$${params.length}${CAST[kind] ?? ''}`;
}
function column(def: TableDef, field: string) {
  const c = def.columns[field];
  if (!c) throw new Error(`Ismeretlen mező: ${def.table}.${field}`);
  return c;
}

export class DocumentReference {
  constructor(
    readonly collection: CollectionName,
    readonly id: string,
  ) {}
  get(): Promise<DocumentSnapshot> {
    return getDoc(getPool(), this, false);
  }
  set(data: Data, opts?: { merge?: boolean }): Promise<void> {
    return setDoc(getPool(), this, data, opts);
  }
  update(data: Data): Promise<void> {
    return updateDoc(getPool(), this, data);
  }
  async delete(): Promise<void> {
    await deleteDoc(getPool(), this);
  }
}

export class DocumentSnapshot {
  constructor(
    readonly ref: DocumentReference,
    private readonly value: Data | undefined,
  ) {}
  get id() {
    return this.ref.id;
  }
  get exists() {
    return this.value !== undefined;
  }
  data(): Data | undefined {
    return this.value;
  }
}
export class QueryDocumentSnapshot extends DocumentSnapshot {
  override data(): Data {
    return super.data()!;
  }
}
export interface QuerySnapshot {
  docs: QueryDocumentSnapshot[];
  size: number;
}

interface Filter {
  field: string;
  op: Op;
  value: unknown;
}
export class Query {
  constructor(
    protected readonly name: CollectionName,
    protected readonly filters: Filter[] = [],
    protected readonly order: { field: string; dir: 'asc' | 'desc' }[] = [],
    protected readonly max?: number,
  ) {}
  where(field: string, op: Op, value: unknown): Query {
    return new Query(this.name, [...this.filters, { field, op, value }], this.order, this.max);
  }
  orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): Query {
    return new Query(this.name, this.filters, [...this.order, { field, dir }], this.max);
  }
  limit(n: number): Query {
    return new Query(this.name, this.filters, this.order, n);
  }
  get(): Promise<QuerySnapshot> {
    return this.run(getPool());
  }
  /** @internal */
  async run(c: Queryable): Promise<QuerySnapshot> {
    const def = TABLES[this.name];
    const params: unknown[] = [];
    const conds = this.filters.map(({ field, op, value }) => {
      const [head, sub] = field.split('.');
      const col = column(def, head);
      let left = `t.${q(col.name)}`;
      if (sub) {
        if (!/^\w+$/.test(sub)) throw new Error(`Hibás mezőnév: ${field}`);
        left = `${left} ->> '${sub}'`;
      }
      if (value === null) return `${left} is null`;
      params.push(value);
      return op === 'in' ? `${left} = any($${params.length})` : `${left} ${op === '==' ? '=' : op} $${params.length}`;
    });
    const order = this.order.map((o) => `t.${q(column(def, o.field).name)} ${o.dir === 'desc' ? 'desc' : 'asc'}`);
    const sql = `select t.* from ${tableOf(def)} t${conds.length ? ` where ${conds.join(' and ')}` : ''}${order.length ? ` order by ${order.join(', ')}` : ''}${this.max ? ` limit ${Math.floor(this.max)}` : ''}`;
    const res = await c.query(sql, params);
    const docs = res.rows.map((r) => new QueryDocumentSnapshot(new DocumentReference(this.name, r.id), fromRow(def, r)));
    return { docs, size: docs.length };
  }
}
export class CollectionReference extends Query {
  constructor(name: CollectionName) {
    super(name);
  }
  doc(id: string = randomUUID()): DocumentReference {
    return new DocumentReference(this.name, id);
  }
}

function fromRow(def: TableDef, row: Data): Data {
  const out: Data = {};
  for (const [field, c] of Object.entries(def.columns)) out[field] = row[c.name];
  return out;
}

async function getDoc(c: Queryable, ref: DocumentReference, lock: boolean): Promise<DocumentSnapshot> {
  const def = TABLES[ref.collection];
  const read = () => c.query(`select * from ${tableOf(def)} where id = $1${lock ? ' for update' : ''}`, [ref.id]);
  let res = await read();
  if (lock && !res.rows.length) {
    await c.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`${def.table}:${ref.id}`]);
    res = await read();
  }
  return new DocumentSnapshot(ref, res.rows.length ? fromRow(def, res.rows[0]) : undefined);
}

/** Beszúrás vagy felülírás. `merge` nélkül a meg nem adott mezők alapértékre állnak vissza. */
async function setDoc(c: Queryable, ref: DocumentReference, data: Data, opts?: { merge?: boolean }): Promise<void> {
  const def = TABLES[ref.collection];
  const params: unknown[] = [ref.id];
  const cols: string[] = ['id'];
  const vals: string[] = ['$1'];
  const given = new Set<string>();
  for (const [field, v] of Object.entries(data)) {
    if (v === undefined) continue;
    const col = column(def, field);
    given.add(field);
    cols.push(q(col.name));
    vals.push(valueSql(v, col.kind, params));
  }
  const updates = Object.entries(def.columns)
    .filter(([f]) => given.has(f) || !opts?.merge)
    .map(([f, col]) => `${q(col.name)} = ${given.has(f) ? `excluded.${q(col.name)}` : 'default'}`);
  await c.query(`insert into ${tableOf(def)} (${cols.join(', ')}) values (${vals.join(', ')}) on conflict (id) ${updates.length ? `do update set ${updates.join(', ')}` : 'do nothing'}`, params);
}

/** Meglévő sor módosítása. A `json.kulcs` alakú mező a JSON-oszlop egyetlen kulcsát írja. */
async function updateDoc(c: Queryable, ref: DocumentReference, data: Data): Promise<void> {
  const def = TABLES[ref.collection];
  const params: unknown[] = [ref.id];
  const sets: string[] = [];
  for (const [path, v] of Object.entries(data)) {
    if (v === undefined) continue;
    const [field, sub] = path.split('.');
    const col = column(def, field);
    if (sub) {
      params.push(JSON.stringify({ [sub]: jsonValue(v) }));
      sets.push(`${q(col.name)} = coalesce(${q(col.name)}, '{}'::jsonb) || $${params.length}::jsonb`);
    } else sets.push(`${q(col.name)} = ${valueSql(v, col.kind, params)}`);
  }
  if (!sets.length) return;
  const res = await c.query(`update ${tableOf(def)} set ${sets.join(', ')} where id = $1`, params);
  if (!res.rowCount) throw new Error(`Nem létező sor módosítása: ${def.table}/${ref.id}`);
}
async function deleteDoc(c: Queryable, ref: DocumentReference): Promise<void> {
  await c.query(`delete from ${tableOf(TABLES[ref.collection])} where id = $1`, [ref.id]);
}

/** Az írások a hívás sorrendjében futnak; hibájuk a tranzakció végén (vagy a következő olvasásnál) jelenik meg. */
export class Transaction {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly c: pg.PoolClient) {}
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn);
    this.tail = next;
    next.catch(() => undefined); // a hibát a flush() / a hívó kapja meg
    return next;
  }
  get(ref: DocumentReference): Promise<DocumentSnapshot>;
  get(query: Query): Promise<QuerySnapshot>;
  get(target: DocumentReference | Query): Promise<DocumentSnapshot | QuerySnapshot> {
    return this.enqueue<DocumentSnapshot | QuerySnapshot>(() => (target instanceof DocumentReference ? getDoc(this.c, target, true) : target.run(this.c)));
  }
  async getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]> {
    const out: DocumentSnapshot[] = [];
    for (const r of refs) out.push(await this.get(r));
    return out;
  }
  set(ref: DocumentReference, data: Data, opts?: { merge?: boolean }): void {
    void this.enqueue(() => setDoc(this.c, ref, data, opts));
  }
  update(ref: DocumentReference, data: Data): void {
    void this.enqueue(() => updateDoc(this.c, ref, data));
  }
  delete(ref: DocumentReference): void {
    void this.enqueue(() => deleteDoc(this.c, ref));
  }
  /** @internal */
  async flush(): Promise<void> {
    await this.tail;
  }
  /** Megvárja a már sorba állított írásokat (visszagörgetés előtt), hibájuk itt nem számít. @internal */
  async settle(): Promise<void> {
    await this.tail.catch(() => undefined);
  }
}

/** Sorosítási hiba, holtpont, egyediség-ütközés: a művelet friss adatokkal újrafuttatható. */
const RETRYABLE = new Set(['40001', '40P01', '23505']);
const MAX_ATTEMPTS = 5;

export const db = {
  collection: (name: CollectionName) => new CollectionReference(name),
  /** Több sor beolvasása azonosító szerint, a kért sorrendben. */
  async getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]> {
    const byCollection = new Map<CollectionName, Set<string>>();
    for (const r of refs) byCollection.set(r.collection, (byCollection.get(r.collection) ?? new Set()).add(r.id));
    const found = new Map<string, Data>();
    for (const [name, ids] of byCollection) {
      const def = TABLES[name];
      const res = await getPool().query(`select * from ${tableOf(def)} where id = any($1)`, [[...ids]]);
      for (const row of res.rows) found.set(`${name}/${row.id}`, fromRow(def, row));
    }
    return refs.map((r) => new DocumentSnapshot(r, found.get(`${r.collection}/${r.id}`)));
  },
  async runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const c = await getPool().connect();
      const tx = new Transaction(c);
      let broken: Error | undefined;
      try {
        await c.query('begin');
        const result = await fn(tx);
        await tx.flush();
        await c.query('commit');
        return result;
      } catch (e) {
        await tx.settle();
        await c.query('rollback').catch((r: Error) => (broken = r));
        if (attempt < MAX_ATTEMPTS && RETRYABLE.has((e as { code?: string }).code ?? '')) {
          await new Promise((r) => setTimeout(r, 20 * attempt + Math.random() * 40));
          continue;
        }
        throw e;
      } finally {
        c.release(broken);
      }
    }
  },
};

const collectionFactory = <N extends CollectionName>(n: N) => [n, () => db.collection(n)] as const;
export const col = Object.fromEntries((Object.keys(TABLES) as CollectionName[]).map(collectionFactory)) as Record<CollectionName, () => CollectionReference>;

/** Foglalási kulcs: technikus × naptári nap. */
export const capacityId = (technicianId: string, localDate: string) => `${technicianId}_${localDate}`;

/** Időbélyeg epoch ms-ban. JSON-oszlopból (pl. távollét) ISO szövegként érkezik. */
export function tsToMs(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const ms = Date.parse(v);
    if (Number.isFinite(ms)) return ms;
  }
  throw new Error('Nem időbélyeg');
}
export const msToTs = (ms: number) => new Date(ms);
