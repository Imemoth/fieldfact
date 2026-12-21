import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';

/**
 * Firebase Admin inicializálás.
 * - Firebase Functions / emulátor: alapértelmezett hitelesítés.
 * - Netlify (Google-on kívül): FIREBASE_SERVICE_ACCOUNT környezeti változó, a service account JSON
 *   (nyersen vagy base64-ben). docs/NETLIFY.md
 */
export function serviceAccountFromEnv(raw = process.env.FIREBASE_SERVICE_ACCOUNT): ServiceAccount | null {
  if (!raw || !raw.trim()) return null;
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const j = JSON.parse(text) as { project_id?: string; client_email?: string; private_key?: string };
  if (!j.project_id || !j.client_email || !j.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT: hiányzó project_id / client_email / private_key.');
  return { projectId: j.project_id, clientEmail: j.client_email, privateKey: j.private_key.replace(/\\n/g, '\n') };
}
if (!getApps().length) {
  const sa = serviceAccountFromEnv();
  initializeApp(sa ? { credential: cert(sa), projectId: sa.projectId } : undefined);
}
export const db = getFirestore();
export const auth = getAuth();
export { FieldValue, Timestamp };

export const REGION = 'europe-central2';
export const isEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';
/**
 * Kimenő levelek sorba állítása. A MiniCRM-mel összekötött éles üzemben a levelezés a MiniCRM-ből megy,
 * ezért alapból csak az emulátorban (helyi levélnézet) aktív; MAIL_ENABLED=true kapcsolja be.
 */
export const mailEnabled = () => (process.env.MAIL_ENABLED ? process.env.MAIL_ENABLED === 'true' : isEmulator());
export const appBaseUrl = () => (process.env.APP_BASE_URL ?? 'http://localhost:5000').replace(/\/$/, '');

export const col = {
  users: () => db.collection('users'),
  technicians: () => db.collection('technicians'),
  areas: () => db.collection('areas'),
  skills: () => db.collection('skills'),
  services: () => db.collection('services'),
  customers: () => db.collection('customers'),
  sites: () => db.collection('sites'),
  contacts: () => db.collection('contacts'),
  workOrders: () => db.collection('workOrders'),
  visits: () => db.collection('visits'),
  capacityDays: () => db.collection('capacityDays'),
  bookingLinks: () => db.collection('bookingLinks'),
  events: () => db.collection('events'),
  mail: () => db.collection('mail'),
  /** FieldFactben törölt MiniCRM-munkák: a szinkron ezeket nem hozza létre újra. */
  minicrmDeleted: () => db.collection('minicrmDeleted'),
  counters: () => db.collection('counters'),
  /** Menetidő-gyorsítótár (pontpár → másodperc), menetidős kiosztási segéd. */
  travelCache: () => db.collection('travelCache'),
};

export const capacityId = (technicianId: string, localDate: string) => `${technicianId}_${localDate}`;

export function tsToMs(v: unknown): number {
  if (v instanceof Timestamp) return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  throw new Error('Nem időbélyeg');
}
export const msToTs = (ms: number) => Timestamp.fromMillis(ms);
