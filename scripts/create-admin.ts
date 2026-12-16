/**
 * Első adminisztrátor reprodukálható létrehozása (D-09).
 *   npm run create-admin -- --email admin@pelda.example.test --name "Admin Anna" [--password Titok123!]
 * Alapból az emulátorra ír; éles projekthez: FIELDFACT_USE_PRODUCTION=true GCLOUD_PROJECT=<id> (külön engedéllyel!).
 */
import { PROJECT_ID, USE_EMULATOR, auth, createStaff, passwordSetupLink } from './admin-env';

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
console.log(`Cél: ${USE_EMULATOR ? 'helyi emulátor' : 'ÉLES projekt'} (${PROJECT_ID})`);
try {
  await auth.getUserByEmail(email);
  console.error(`Már létezik felhasználó ezzel az e-mail-címmel: ${email}`);
  process.exit(1);
} catch (e) {
  if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
}
const uid = await createStaff({ email, displayName: name, roles: ['admin'], password });
console.log(`Adminisztrátor létrehozva: ${name} <${email}> (uid: ${uid})`);
if (!password) console.log(`Jelszó beállítása: ${await passwordSetupLink(email)}`);
process.exit(0);
