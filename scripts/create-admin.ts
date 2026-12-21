/**
 * Első adminisztrátor létrehozása (D-09).
 *   npm run create-admin -- --email admin@pelda.example.test --name "Admin Anna" [--password Titok123!]
 * Alapból a helyi adatbázisba ír; éleshez: FIELDFACT_DATABASE_URL, SUPABASE_URL, APP_BASE_URL (docs/VERCEL-SUPABASE.md).
 * Jelszó nélkül egyszer használható jelszóbeállító linket ír ki; levelet nem küld.
 */
import { IS_LOCAL, closePool, createSetupLink, createStaff, getPool } from './admin-env';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const email = arg('email');
const name = arg('name');
const password = arg('password');
if (!email || !name) {
  console.error('Használat: npm run create-admin -- --email <e-mail> --name "<név>" [--password <jelszó>]');
  process.exit(2);
}
console.log(`Cél: ${IS_LOCAL ? 'helyi adatbázis' : 'ÉLES adatbázis'}`);
if ((await getPool().query('select 1 from public.users where lower(email) = lower($1)', [email])).rowCount) {
  console.error(`Már létezik felhasználó ezzel az e-mail-címmel: ${email}`);
  process.exit(1);
}
const uid = await createStaff({ email, displayName: name, roles: ['admin'], password });
console.log(`Adminisztrátor létrehozva: ${name} <${email}> (azonosító: ${uid})`);
if (!password) console.log(`Jelszó beállítása: ${await createSetupLink(uid)}`);
await closePool();
