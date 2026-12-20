// Teljes MiniCRM-egyeztetés háttérfüggvényként (legfeljebb 15 perc) – docs/NETLIFY.md
// A `-background` fájlnévutótag teszi háttérfüggvénnyé; csak belső tokennel indítható.
import { backgroundSyncHandler } from '../../functions/src/netlify/entrypoints';

export default async (req: Request) => {
  await backgroundSyncHandler(req);
};
