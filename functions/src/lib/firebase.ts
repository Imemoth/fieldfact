import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';

if (!getApps().length) initializeApp();
export const db = getFirestore();
export const auth = getAuth();
export { FieldValue, Timestamp };

export const REGION = 'europe-central2';
export const isEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';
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
  counters: () => db.collection('counters'),
};

export const capacityId = (technicianId: string, localDate: string) => `${technicianId}_${localDate}`;

export function tsToMs(v: unknown): number {
  if (v instanceof Timestamp) return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  throw new Error('Nem időbélyeg');
}
export const msToTs = (ms: number) => Timestamp.fromMillis(ms);
