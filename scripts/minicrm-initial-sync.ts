/**
 * MiniCRM → FieldFact kezdeti betöltés (teljes szinkron) a saját gépről, időkorlát nélkül (docs/NETLIFY.md, 6. lépés).
 * Alapból a helyi emulátorra fut. Éles Firestore-ra:
 *   FIELDFACT_USE_PRODUCTION=true GOOGLE_APPLICATION_CREDENTIALS=<service-account.json>
 *   MINICRM_SYSTEM_ID=... MINICRM_API_KEY=... npm run minicrm:initial-sync
 * Opció: --concurrency=<n> (alap: 4) – egyszerre feldolgozott adatlapok száma.
 */
const useProduction = process.env.FIELDFACT_USE_PRODUCTION === 'true';
if (!useProduction) {
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
  process.env.GCLOUD_PROJECT ??= 'demo-fieldfact';
}
const arg = process.argv.find((a) => a.startsWith('--concurrency='));
const concurrency = Math.max(1, Math.min(10, Number(arg?.split('=')[1] ?? 4) || 4));

const { runMinicrmSyncOnce } = await import('../functions/src/minicrmSync');
console.log(`Kezdeti betöltés indul (${useProduction ? 'ÉLES Firestore' : 'helyi emulátor'}, párhuzamosság: ${concurrency})…`);
const started = Date.now();
const r = await runMinicrmSyncOnce({ trigger: 'initial', actorName: 'Kezdeti betöltés', concurrency });
console.log(
  JSON.stringify(
    { runId: r.runId, skipped: r.skipped ?? false, projects: r.projects, created: r.created, updated: r.updated, unchanged: r.unchanged, cancelled: r.cancelled, locked: r.locked, warnings: r.warnings.length, errors: r.errors, seconds: Math.round((Date.now() - started) / 1000) },
    null,
    2,
  ),
);
process.exit(r.skipped || r.errors.length ? 1 : 0);
export {};
