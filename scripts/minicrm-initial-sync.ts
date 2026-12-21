/**
 * MiniCRM → FieldFact kezdeti betöltés (teljes szinkron) a saját gépről, időkorlát nélkül (docs/VERCEL-SUPABASE.md).
 * Alapból a helyi adatbázisba ír. Élesbe:
 *   FIELDFACT_DATABASE_URL=... MINICRM_SYSTEM_ID=... MINICRM_API_KEY=... npm run minicrm:initial-sync
 * Opció: --concurrency=<n> (alap: 4) – egyszerre feldolgozott adatlapok száma.
 */
import { IS_LOCAL, closePool } from './admin-env';
import { runMinicrmSyncOnce } from '../server/src/minicrmSync';

const arg = process.argv.find((a) => a.startsWith('--concurrency='));
const concurrency = Math.max(1, Math.min(10, Number(arg?.split('=')[1] ?? 4) || 4));

console.log(`Kezdeti betöltés indul (${IS_LOCAL ? 'helyi adatbázis' : 'ÉLES adatbázis'}, párhuzamosság: ${concurrency})…`);
const started = Date.now();
const { runId, skipped, projects, created, updated, unchanged, cancelled, locked, warnings, errors } = await runMinicrmSyncOnce({ trigger: 'initial', actorName: 'Kezdeti betöltés', concurrency });
const seconds = Math.round((Date.now() - started) / 1000);
console.log(JSON.stringify({ runId, skipped: skipped ?? false, projects, created, updated, unchanged, cancelled, locked, warnings: warnings.length, errors, seconds }, null, 2));
await closePool();
process.exitCode = skipped || errors.length ? 1 : 0;
