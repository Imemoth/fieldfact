/** Admin SDK inicializálás a szkriptekhez. Alapból a helyi emulátorra csatlakozik. */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export const PROJECT_ID = process.env.GCLOUD_PROJECT ?? 'demo-fieldfact';
export const USE_EMULATOR = process.env.FIELDFACT_USE_PRODUCTION !== 'true';

if (USE_EMULATOR) {
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
}
if (!getApps().length) initializeApp({ projectId: PROJECT_ID });
export const db = getFirestore();
export const auth = getAuth();
export const APP_BASE_URL = (process.env.APP_BASE_URL ?? 'http://localhost:5000').replace(/\/$/, '');

export const DEFAULT_HOURS = Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, [{ start: '08:00', end: '16:00' }]]));

export async function createStaff(input: { email: string; displayName: string; roles: string[]; password?: string; uid?: string }) {
  const user = await auth.createUser({ uid: input.uid, email: input.email, displayName: input.displayName, password: input.password, emailVerified: true });
  await auth.setCustomUserClaims(user.uid, { roles: input.roles });
  await db.collection('users').doc(user.uid).set({ displayName: input.displayName, email: input.email, roles: input.roles, active: true, createdAt: new Date() });
  if (input.roles.includes('technician')) {
    await db.collection('technicians').doc(user.uid).set({ displayName: input.displayName, active: true, isTechnician: true, areaIds: [], skillIds: [], workingHours: DEFAULT_HOURS, absences: [] });
  }
  return user.uid;
}

export async function passwordSetupLink(email: string) {
  const raw = await auth.generatePasswordResetLink(email);
  const oob = new URL(raw).searchParams.get('oobCode');
  return `${APP_BASE_URL}/jelszo-beallitas?oobCode=${encodeURIComponent(oob ?? '')}`;
}
