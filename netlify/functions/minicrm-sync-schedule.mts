// Ütemezett MiniCRM-egyeztetés: csak elindítja a háttérfüggvényt – docs/NETLIFY.md
// Az időpont UTC-ben értendő: 01:30 UTC = 02:30 (télen) / 03:30 (nyáron) budapesti idő.
// Napi 3–4 futáshoz pl. '30 1,7,11,15 * * *' (a Firestore ingyenes olvasási kerete miatt ne legyen sűrűbb).
import { scheduledSyncHandler } from '../../functions/src/netlify/entrypoints';

export default async () => {
  await scheduledSyncHandler();
};

export const config = { schedule: '30 1 * * *' };
