import { Timestamp, type DocumentData, type DocumentSnapshot, type QuerySnapshot } from 'firebase/firestore';
import { Observable } from 'rxjs';
import { onSnapshot, type DocumentReference, type Query } from 'firebase/firestore';

/** Rekurzívan Timestamp → Date (a komponensek Firebase-független típusokat kapnak). */
export function plain<T>(value: unknown): T {
  if (value instanceof Timestamp) return value.toDate() as T;
  if (Array.isArray(value)) return value.map((v) => plain(v)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value as DocumentData).map(([k, v]) => [k, plain(v)])) as T;
  }
  return value as T;
}

export function docData<T>(snap: DocumentSnapshot, idField: string = 'id'): T | null {
  if (!snap.exists()) return null;
  return { ...plain<object>(snap.data()), [idField]: snap.id } as T;
}

export function listData<T>(snap: QuerySnapshot, idField: string = 'id'): T[] {
  return snap.docs.map((d) => ({ ...plain<object>(d.data()), [idField]: d.id }) as T);
}

export function watchQuery<T>(q: Query, idField: string = 'id'): Observable<T[]> {
  return new Observable<T[]>((sub) => onSnapshot(q, (s) => sub.next(listData<T>(s, idField)), (e) => sub.error(e)));
}

/**
 * Mint a `watchQuery`, de az ELSŐ eredményt csak a szervertől fogadja el: a helyi gyorsítótár egy új időtartományra
 * gyakran csak részhalmazt ad (pl. napiról hetire váltáskor csak a mai nap kiszállásait), ami hiányos naptárt mutatna.
 * Ha `timeoutMs` alatt nem jön szerverválasz (pl. nincs kapcsolat), `unavailable` hibával zárul, így a felület
 * hibaállapotot mutat Újra gombbal, és nem egy esetleg üres vagy hiányos gyorsítótár-tartalmat.
 */
export function watchQueryServerFirst<T>(q: Query, idField: string = 'id', timeoutMs = 15000): Observable<T[]> {
  return new Observable<T[]>((sub) => {
    let synced = false;
    const timer = setTimeout(() => {
      if (!synced) sub.error({ code: 'unavailable', message: 'Nem érkezett válasz a szervertől.' });
    }, timeoutMs);
    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (s) => {
        if (!synced && s.metadata.fromCache) return;
        const data = listData<T>(s, idField);
        // szinkron után csak tényleges dokumentumváltozásra adunk ki új listát (a puszta metaadat-változás nem rajzol újra)
        if (synced && s.docChanges().length === 0) return;
        synced = true;
        clearTimeout(timer);
        sub.next(data);
      },
      (e) => sub.error(e),
    );
    return () => {
      clearTimeout(timer);
      unsub();
    };
  });
}

export function watchDoc<T>(ref: DocumentReference, idField: string = 'id'): Observable<T | null> {
  return new Observable<T | null>((sub) => onSnapshot(ref, (s) => sub.next(docData<T>(s, idField)), (e) => sub.error(e)));
}
