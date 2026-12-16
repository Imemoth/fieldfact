import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { db as adminDb } from '../scripts/admin-env';
import { seedDemo } from '../scripts/seed-data';
import { addDays, isoWeekday, localDateOf, zonedMs } from '../shared/src/time';

export { adminDb };
const PROJECT = 'demo-fieldfact';
const REGION = 'europe-central2';
const apps: FirebaseApp[] = [];
let n = 0;

export const EMAIL = {
  admin: 'admin@fieldfact-demo.example.test',
  dispatcher: 'szervezo@fieldfact-demo.example.test',
  kovacs: 'kovacs.kristof@fieldfact-demo.example.test',
  toth: 'toth.tamas@fieldfact-demo.example.test',
  nagy: 'nagy.noemi@fieldfact-demo.example.test',
  szabo: 'szabo.sandor@fieldfact-demo.example.test',
};

export interface Client {
  uid: string | null;
  db: Firestore;
  call: <R = unknown>(name: string, data?: unknown) => Promise<R>;
}

export async function client(email?: string): Promise<Client> {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'demo-key', authDomain: 'localhost' }, `t${n++}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const fns = getFunctions(app, REGION);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  let uid: string | null = null;
  if (email) uid = (await signInWithEmailAndPassword(auth, email, 'Demo1234!')).user.uid;
  return {
    uid,
    db,
    call: async <R>(name: string, data?: unknown) => (await httpsCallable(fns, name)(data ?? {})).data as R,
  };
}

export async function cleanupClients() {
  await Promise.all(apps.splice(0).map((a) => deleteApp(a)));
}

export async function reseed() {
  await seedDemo({ quiet: true });
}

/** Hibakód kinyerése callable hibából. */
export async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { details?: { code?: string }; code?: string };
    return err.details?.code ?? err.code ?? 'UNKNOWN';
  }
  return 'NO_ERROR';
}

/** Az n-edik munkanap holnaptól számolva (n ≥ 2, hogy biztosan az ügyfélablakba essen). Különböző n → különböző nap. */
export function workday(nth = 2): string {
  let d = localDateOf(Date.now());
  let count = 0;
  while (count < nth) {
    d = addDays(d, 1);
    if (isoWeekday(d) <= 5) count++;
  }
  return d;
}
export const at = (date: string, time: string) => zonedMs(date, time);

/** Új pécsi munkalap a szervező nevében. */
export async function newPecsWorkOrder(dispatcher: Client, serviceId = 'fire-maintenance', contactId = 'k-kiss') {
  return dispatcher.call<{ id: string; number: string }>('createWorkOrder', { siteId: 's-pecs', serviceId, contactId, description: 'Teszt munka' });
}

/** Foglalási link kiküldése, majd a nyers token kinyerése a levélből. */
export async function sendLinkAndGetToken(dispatcher: Client, workOrderId: string): Promise<string> {
  await dispatcher.call('sendBookingLink', { workOrderId });
  return latestTokenFor(workOrderId);
}
export async function latestTokenFor(workOrderId: string): Promise<string> {
  const snap = await adminDb.collection('mail').where('workOrderId', '==', workOrderId).get();
  const docs = snap.docs.map((d) => d.data()).sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
  for (const m of docs) {
    const match = /\/foglalas\/([A-Za-z0-9_-]+)/.exec(m.text);
    if (match) return match[1];
  }
  throw new Error('Nincs link a levelekben');
}

export async function capacityOf(techId: string, date: string) {
  const d = await adminDb.collection('capacityDays').doc(`${techId}_${date}`).get();
  return ((d.data()?.bookings ?? []) as { visitId: string; start: { toMillis(): number } }[]).map((b) => ({ visitId: b.visitId, start: b.start.toMillis() }));
}
