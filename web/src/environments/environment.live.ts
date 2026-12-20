/**
 * Éles környezet: Firebase ingyenes (Spark) csomag + Netlify-függvények (docs/NETLIFY.md).
 * Build: `npm run build:web:live`. A Firebase webes konfiguráció nyilvános adat (Firebase konzol →
 * Projektbeállítások → Saját alkalmazások → SDK-beállítás); a három „CSERÉLD” értéket írd át.
 */
export const environment = {
  useEmulators: false,
  firebase: {
    projectId: 'CSERÉLD-firebase-projekt-azonosito',
    apiKey: 'CSERÉLD-firebase-web-api-kulcs',
    authDomain: 'CSERÉLD-firebase-projekt-azonosito.firebaseapp.com',
  },
  organizationName: 'Multi Alarm Zrt.',
  functionsRegion: 'europe-central2',
  emulatorPorts: { auth: 9099, firestore: 8080, functions: 5001 },
  /** A Netlify-oldal címe, perjel nélkül (pl. https://fieldfact-api.netlify.app). */
  apiBaseUrl: 'https://CSERÉLD.netlify.app',
  features: {
    customerLinks: false,
  },
};
