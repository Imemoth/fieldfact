/**
 * Éles környezet: Firebase ingyenes (Spark) csomag + Netlify-függvények (docs/NETLIFY.md).
 * Build: `npm run build:web:live`. A Firebase webes konfiguráció nyilvános adat (Firebase konzol →
 * Projektbeállítások → Saját alkalmazások → SDK-beállítás). Kitöltve: fieldfact-1c7d8, fieldfact.netlify.app.
 */
export const environment = {
  useEmulators: false,
  firebase: {
    projectId: 'fieldfact-1c7d8',
    apiKey: 'AIzaSyD1tfPXGzMeCJfVE6X7bh0DD-thvpK9EIQ',
    authDomain: 'fieldfact-1c7d8.firebaseapp.com',
  },
  organizationName: 'Multi Alarm Zrt.',
  /** MiniCRM-rendszer címe a közvetlen linkekhez (munkalap: #Project-71/{id}). */
  minicrmUrl: 'https://r3.minicrm.hu/77784',
  functionsRegion: 'europe-central2',
  emulatorPorts: { auth: 9099, firestore: 8080, functions: 5001 },
  /** A Netlify-oldal címe, perjel nélkül (pl. https://fieldfact-api.netlify.app). */
  apiBaseUrl: 'https://fieldfact.netlify.app',
  features: {
    customerLinks: false,
  },
};
