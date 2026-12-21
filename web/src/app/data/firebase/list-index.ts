import { doc, onSnapshot } from 'firebase/firestore';
import { Observable, ReplaySubject, share, timer } from 'rxjs';
import { INDEX_CLIENT_REFRESH_MS, INDEX_SHARDS, type IndexKind } from '@shared';
import { firebase } from './firebase-app';
import { plain } from './convert';
import { call } from './firebase-operations';

/**
 * Teljes lista a listaindexből (functions/src/lib/listIndex.ts): gyűjteményenként néhány szilánk-dokumentum
 * olvasása a ~1000 dokumentum helyett (Firestore Spark napi olvasási keret). Nyitott lista mellett percenként
 * kéri a szervertől a változások átvételét; a szilánkok változása élőben megjelenik.
 * Egy fajtára egyetlen közös feliratkozás van (pl. kereső + lista egyszerre).
 */
const shared = new Map<IndexKind, Observable<unknown[]>>();

function refresh(kind: IndexKind) {
  return call('refreshLists', { kinds: [kind] }).catch(() => undefined);
}

function create<T>(kind: IndexKind, idField: string): Observable<T[]> {
  return new Observable<T[]>((sub) => {
    const n = INDEX_SHARDS[kind];
    const parts: (Record<string, unknown> | undefined)[] = new Array(n).fill(undefined);
    const unsubs: (() => void)[] = [];
    let closed = false;
    const emit = () => {
      if (parts.some((p) => p === undefined)) return;
      const out: T[] = [];
      for (const p of parts) for (const [id, data] of Object.entries(p!)) out.push({ ...plain<object>(data), [idField]: id } as T);
      sub.next(out);
    };
    // Előbb frissítés (az első felépítés ennél tart tovább), utána a szilánkok figyelése: így nincs üres villanás.
    void refresh(kind).then(() => {
      if (closed) return;
      for (let s = 0; s < n; s++) {
        unsubs.push(
          onSnapshot(
            doc(firebase().db, 'listIndex', `${kind}_${s}`),
            (snap) => {
              parts[s] = (snap.data()?.['items'] ?? {}) as Record<string, unknown>;
              emit();
            },
            (e) => sub.error(e),
          ),
        );
      }
    });
    const timerId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh(kind);
    }, INDEX_CLIENT_REFRESH_MS);
    return () => {
      closed = true;
      clearInterval(timerId);
      unsubs.forEach((u) => u());
    };
  });
}

export function watchIndexed<T>(kind: IndexKind, idField = 'id'): Observable<T[]> {
  if (!shared.has(kind)) {
    shared.set(kind, create<unknown>(kind, idField).pipe(share({ connector: () => new ReplaySubject(1), resetOnError: true, resetOnComplete: true, resetOnRefCountZero: () => timer(30_000) })));
  }
  return shared.get(kind) as Observable<T[]>;
}
