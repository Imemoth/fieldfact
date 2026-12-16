import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';
import { environment } from '../../../environments/environment';

export interface FirebaseHandles {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

let handles: FirebaseHandles | null = null;

/** Firebase inicializálás; emulátoros módban a böngésző hosztnevén éri el az emulátorokat. */
export function firebase(): FirebaseHandles {
  if (handles) return handles;
  const app = initializeApp(environment.firebase);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, environment.functionsRegion);
  if (environment.useEmulators) {
    const host = emulatorHost();
    connectAuthEmulator(auth, `http://${host}:${environment.emulatorPorts.auth}`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, environment.emulatorPorts.firestore);
    connectFunctionsEmulator(functions, host, environment.emulatorPorts.functions);
  }
  handles = { app, auth, db, functions };
  return handles;
}

export function emulatorHost(): string {
  const h = typeof location !== 'undefined' ? location.hostname : '127.0.0.1';
  return h === 'localhost' ? '127.0.0.1' : h;
}
