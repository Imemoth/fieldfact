/**
 * Olvasástakarékos listaindex (Firestore Spark: 50 000 olvasás/nap).
 *
 * A Munkalapok / Objektumok / Ügyfelek lista, a globális kereső, a naptár sora és a térkép nem a teljes gyűjteményt
 * olvassa (gyűjteményenként ~1000 dokumentum oldalanként), hanem néhány „szilánk” dokumentumot
 * (`listIndex/{kind}_{n}`), amelyek a gyűjtemény összes dokumentumát tartalmazzák (`items.{id}`).
 *
 * Frissítés: a gyűjteményből csak az utolsó frissítés óta változott dokumentumokat kérdezzük le (`updatedAt` >
 * `syncedTo`), így egy frissítés ára a változások száma (legalább 1 olvasás). Az első felépítés egyszer olvassa
 * végig a gyűjteményt. Ezért minden író a dokumentum `updatedAt` mezőjét is beállítja; a törlést a
 * `removeFromIndex` jelzi.
 */
import type { DocumentData, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { FieldValue, Timestamp, db } from './firebase';

import { INDEX_SHARDS, type IndexKind } from '../../../shared/src/list-index';
export { INDEX_SHARDS, type IndexKind };
/** Ennél sűrűbben nem kérdezzük le a változásokat (több felhasználó, gyors oldalváltások). */
export const INDEX_MIN_CHECK_MS = 30_000;
/** Átfedés a `serverTimestamp` és a lekérdezés közti versenyhelyzet ellen. */
const OVERLAP_MS = 5_000;
const BATCH_LIMIT = 400;

const metaRef = (kind: IndexKind) => db.collection('listIndex').doc(kind);
const shardRef = (kind: IndexKind, n: number) => db.collection('listIndex').doc(`${kind}_${n}`);

export function shardOf(id: string, shards: number): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % shards;
}

/** A listákhoz nem kellő, nagy mezők kimaradnak (pl. munkautasítás-előzmények). */
function compact(kind: IndexKind, d: DocumentData): DocumentData {
  if (kind !== 'workOrders') return d;
  const rest = { ...d };
  delete rest.notes;
  delete rest.attachments;
  return rest;
}

function updatedMs(d: DocumentData): number {
  const u = d.updatedAt;
  return u instanceof Timestamp ? u.toMillis() : 0;
}

async function writeItems(kind: IndexKind, docs: QueryDocumentSnapshot[]): Promise<void> {
  const n = INDEX_SHARDS[kind];
  for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
    const byShard = new Map<number, Record<string, DocumentData>>();
    for (const d of docs.slice(i, i + BATCH_LIMIT)) {
      const s = shardOf(d.id, n);
      byShard.set(s, { ...(byShard.get(s) ?? {}), [d.id]: compact(kind, d.data()) });
    }
    const batch = db.batch();
    for (const [s, items] of byShard) batch.set(shardRef(kind, s), { items, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await batch.commit();
  }
}

export interface RefreshResult {
  kind: IndexKind;
  changed: number;
  full: boolean;
  skipped: boolean;
}

/**
 * Az index frissítése. `force`: a 30 mp-es korlát nélkül (pl. szinkron után).
 * Első alkalommal (nincs meta) a teljes gyűjteményt beolvassa és a szilánkokat újraírja.
 */
export async function refreshIndex(kind: IndexKind, opts: { force?: boolean; now?: number } = {}): Promise<RefreshResult> {
  const now = opts.now ?? Date.now();
  const meta = (await metaRef(kind).get()).data();
  if (meta && !opts.force && now - Number(meta.checkedAt ?? 0) < INDEX_MIN_CHECK_MS) return { kind, changed: 0, full: false, skipped: true };
  if (!meta || meta.version !== 1) {
    const all = await db.collection(kind).get();
    const n = INDEX_SHARDS[kind];
    const batch = db.batch();
    for (let s = 0; s < n; s++) batch.set(shardRef(kind, s), { items: {}, updatedAt: FieldValue.serverTimestamp() });
    await batch.commit();
    await writeItems(kind, all.docs);
    const maxU = all.docs.reduce((m, d) => Math.max(m, updatedMs(d.data())), 0);
    await metaRef(kind).set({ version: 1, syncedTo: maxU || now, checkedAt: now, builtAt: now, count: all.size });
    return { kind, changed: all.size, full: true, skipped: false };
  }
  const since = Number(meta.syncedTo ?? 0) - OVERLAP_MS;
  const snap = await db.collection(kind).where('updatedAt', '>', Timestamp.fromMillis(since)).orderBy('updatedAt').get();
  if (snap.size) await writeItems(kind, snap.docs);
  const maxU = snap.docs.reduce((m, d) => Math.max(m, updatedMs(d.data())), Number(meta.syncedTo ?? 0));
  await metaRef(kind).set({ syncedTo: maxU, checkedAt: now }, { merge: true });
  return { kind, changed: snap.size, full: false, skipped: false };
}

/** Egy törölt dokumentum eltávolítása az indexből. */
export async function removeFromIndex(kind: IndexKind, id: string): Promise<void> {
  await shardRef(kind, shardOf(id, INDEX_SHARDS[kind])).set({ items: { [id]: FieldValue.delete() } }, { merge: true });
}

/** Az index teljes tartalma (szilánkonként 1 olvasás). Szerveroldali olvasóknak (térkép, szinkron, koordinátázás). */
export async function readIndex(kind: IndexKind): Promise<{ id: string; data: DocumentData }[]> {
  const n = INDEX_SHARDS[kind];
  const snaps = await db.getAll(...Array.from({ length: n }, (_, s) => shardRef(kind, s)));
  const out: { id: string; data: DocumentData }[] = [];
  for (const s of snaps) for (const [id, data] of Object.entries((s.data()?.items ?? {}) as Record<string, DocumentData>)) out.push({ id, data });
  return out;
}

/** Frissítés, majd beolvasás: a szerveroldali olvasók friss listát kapnak, de csak a változások árán. */
export async function freshIndex(kind: IndexKind, force = false) {
  await refreshIndex(kind, { force });
  return readIndex(kind);
}

/** A MiniCRM-párosítások gyorsítótára (minicrmSync.ts loadPairings); technikus-módosításkor törlendő. */
export const pairingsRef = () => db.collection('syncState').doc('pairings');
export async function invalidatePairings(): Promise<void> {
  await pairingsRef().delete().catch(() => undefined);
}
