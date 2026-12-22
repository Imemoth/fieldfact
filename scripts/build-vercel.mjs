/**
 * Vercel-kiadás összeállítása (vercel.json buildCommand) a Build Output API v3 szerint:
 *   .vercel/output/static                felület az éles beállításokkal
 *   .vercel/output/functions/api.func    egyetlen Node-függvény az /api/* és a /minicrm/webhook címekhez
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { securityHeaders } from './security-headers.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}.vercel/output`;
const fn = `${out}/functions/api.func`;
const npm = (args, cwd) => execFileSync('npm', args, { cwd, stdio: 'inherit' });

rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });

// ---- Felület
npm(['run', 'build', '--', '--configuration', 'production,live', '--output-path', 'dist/live'], `${root}web`);
cpSync(`${root}web/dist/live/browser`, `${out}/static`, { recursive: true });

// ---- Függvény: a saját kód egy fájlban, a csomagok változatlanul mellette (a pdfmake a betűit fájlból olvassa)
await build({
  entryPoints: [`${root}server/src/http/node.ts`],
  outfile: `${fn}/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: 'inline',
  sourcesContent: false,
});
const { name, version, dependencies } = JSON.parse(readFileSync(`${root}server/package.json`, 'utf8'));
writeFileSync(`${fn}/package.json`, JSON.stringify({ name, version, private: true, type: 'module', dependencies }));
cpSync(`${root}server/package-lock.json`, `${fn}/package-lock.json`);
npm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], fn);
// A Vercel indítója nem engedi, hogy CommonJS-csomag ESM-et töltsön be require-rel (pdfkit → fontkit, pdfmake → @noble/hashes),
// ezért a két PDF-csomagot egybecsomagoljuk. A "browser" feltétel a Unicode-táblák beágyazott, fájlolvasás nélküli változatát
// választja; csak a pdfkitnél kell, mert a pdfmake különben a pdfkit böngészős kiadását kapná.
for (const [file, conditions] of [['pdfkit/js/pdfkit.js', ['browser']], ['pdfmake/js/index.js', []]]) {
  const path = `${fn}/node_modules/${file}`;
  await build({ entryPoints: [path], outfile: path, allowOverwrite: true, bundle: true, platform: 'node', target: 'node22', format: 'cjs', conditions, logOverride: { 'empty-import-meta': 'error' } });
}

writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300, regions: ['dub1'] }, null, 2),
);

// ---- Útvonalak
const supabaseUrl = /https:\/\/[a-z0-9]+\.supabase\.co/.exec(readFileSync(`${root}web/src/environments/environment.live.ts`, 'utf8'))[0];
writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '/(.*)', headers: securityHeaders(supabaseUrl), continue: true },
        { src: '^/(?:api/.*|minicrm/webhook)$', dest: '/api' },
        { src: '^/[^/]+-[A-Z0-9]{8}\\.(?:js|css)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
        { handle: 'filesystem' },
        { src: '^/.*\\.(?:js|css|woff2?|map|png|svg|ico)$', status: 404 },
        { src: '/.*', dest: '/index.html' },
      ],
    },
    null,
    2,
  ),
);
console.log('Vercel-kiadás kész: .vercel/output');
