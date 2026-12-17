/**
 * Első kiadás: kizárólag helyi Firebase Emulator Suite (docs/ARCHITECTURE.md 8. fejezet).
 * Éles projekthez külön környezeti fájl és engedély szükséges.
 */
export const environment = {
  useEmulators: true,
  firebase: {
    projectId: 'demo-fieldfact',
    apiKey: 'demo-api-key',
    authDomain: 'demo-fieldfact.firebaseapp.com',
  },
  /** Fiktív demó szervezetnév az oldalsávban (V1.1 S13). */
  organizationName: 'Multi Alarm Zrt.',
  functionsRegion: 'europe-central2',
  emulatorPorts: { auth: 9099, firestore: 8080, functions: 5001 },
};
