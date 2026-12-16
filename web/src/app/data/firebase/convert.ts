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

export function watchDoc<T>(ref: DocumentReference, idField: string = 'id'): Observable<T | null> {
  return new Observable<T | null>((sub) => onSnapshot(ref, (s) => sub.next(docData<T>(s, idField)), (e) => sub.error(e)));
}
