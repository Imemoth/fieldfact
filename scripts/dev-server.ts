/**
 * Helyi FieldFact szerver (npm run serve): a felépített felület (web/dist) és a Vercel-függvény ugyanazon a porton,
 * a helyi Supabase-hez kötve. A függvény ugyanazzal a minimális jogú adatbázis-szerepkörrel fut, mint élesben.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { securityHeaders } from './security-headers.mjs';
import { LOCAL_DB, LOCAL_PUBLISHABLE_KEY, LOCAL_SUPABASE_URL, closePool, getPool } from './admin-env';

const PORT = Number(process.env.PORT ?? 5000);
const STATIC = fileURLToPath(new URL('../web/dist/web/browser', import.meta.url));

// Az alkalmazás-szerepkör helyi jelszava (élesben a telepítés állít be véletlen jelszót).
await getPool().query("alter role fieldfact_app with login password 'fieldfact-local'");
await closePool();

Object.assign(process.env, {
  FIELDFACT_LOCAL: 'true',
  DATABASE_URL: `postgresql://fieldfact_app:fieldfact-local@${LOCAL_DB}`,
  SUPABASE_URL: LOCAL_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: LOCAL_PUBLISHABLE_KEY,
  APP_BASE_URL: `http://localhost:${PORT}`,
  CRON_TOKEN: 'demo-cron-token',
  // Hamis MiniCRM és openrouteservice (scripts/fake-minicrm.ts)
  MINICRM_BASE_URL: 'http://127.0.0.1:9988',
  MINICRM_SYSTEM_ID: 'demo',
  MINICRM_API_KEY: 'demo-api-key',
  MINICRM_WEBHOOK_TOKEN: 'demo-webhook-token',
  MINICRM_SYNC_ENABLED: 'false',
  MINICRM_MIN_INTERVAL_MS: '0',
  ORS_BASE_URL: 'http://127.0.0.1:9988',
  ORS_API_KEY: 'demo-ors-key',
});
const { default: nodeHandler } = await import('../server/src/http/node');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
};

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  if (path.startsWith('/api/') || path === '/minicrm/webhook') {
    nodeHandler(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    return;
  }
  let file = join(STATIC, normalize(path));
  if (!file.startsWith(STATIC) || !existsSync(file) || statSync(file).isDirectory()) file = join(STATIC, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }).end('A felület még nincs felépítve: npm run build');
    return;
  }
  res.writeHead(200, { ...securityHeaders(LOCAL_SUPABASE_URL), 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`FieldFact: http://localhost:${PORT}`));
