/** Környezeti beállítások (docs/VERCEL-SUPABASE.md). */
/** Helyi fejlesztői szerver (scripts/dev-server.ts). Vercelen soha nem igaz. */
export const isLocal = () => process.env.FIELDFACT_LOCAL === 'true' && !process.env.VERCEL;
/**
 * Levelek rögzítése a `mail` táblába (helyi levélnézet). Tényleges levelet a FieldFact sehol nem küld: élesben
 * a levelezés a MiniCRM-ből megy, ezért ott a táblába sem ír.
 */
export const mailEnabled = () => isLocal() && process.env.MAIL_ENABLED !== 'false';
export const appBaseUrl = () => (process.env.APP_BASE_URL ?? 'http://localhost:5000').replace(/\/$/, '');
export const supabaseUrl = () => (process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321').replace(/\/$/, '');
