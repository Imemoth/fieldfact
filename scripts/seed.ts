/**
 * Demóadatok betöltése a HELYI Supabase adatbázisba (szintetikus adatok, D-21).
 *   npm run seed                 – törli a helyi adatokat és újratölti. Jelszó: Demo-1234!
 *   npm run seed -- --no-logins  – belépési fiókok nélkül (éles bemutatóadatok előállításához)
 */
import { closePool } from './admin-env';
import { seedDemo } from './seed-data';

await seedDemo({ logins: !process.argv.includes('--no-logins') });
await closePool();
