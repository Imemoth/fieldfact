/**
 * Netlify-futtatás (docs/NETLIFY.md): a callable protokoll burkolója, a webhook és a háttérszinkron belépési pontjai.
 * A függvényeket itt a tesztfolyamat futtatja (nem a Firebase Functions emulátor), a Firebase Auth és Firestore
 * emulátor ellen – ugyanúgy, ahogy Netlifyn a service accounttal a valódi Firebase-projekt ellen futnak.
 * A tesztfolyamatban nincs FUNCTIONS_EMULATOR, ezért a levélsor ki van kapcsolva, mint élesben.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getFunctions, httpsCallableFromURL } from 'firebase/functions';
import { EMAIL, adminDb, errorCode, reseed, workday } from './helpers';
import { demoState, startFakeMiniCrm, type FakeState } from '../scripts/fake-minicrm';
import { workOrderDocId } from '../shared/src/minicrm';

process.env.GCLOUD_PROJECT ??= 'demo-fieldfact';
const ORIGIN = 'https://fieldfact-teszt.web.app';
process.env.ALLOWED_ORIGINS = `${ORIGIN}, http://localhost:5000`;
process.env.MINICRM_BASE_URL = 'http://127.0.0.1:9988';
process.env.MINICRM_SYSTEM_ID = 'demo';
process.env.MINICRM_API_KEY = 'demo-api-key';
process.env.MINICRM_WEBHOOK_TOKEN = 'netlify-webhook-token';
process.env.MINICRM_INTERNAL_TOKEN = 'netlify-internal-token';
delete process.env.MAIL_ENABLED;

type Entrypoints = typeof import('../functions/src/netlify/entrypoints');
let ep: Entrypoints;
let forEachLimited: typeof import('../functions/src/minicrmSync').forEachLimited;
let orderTargets: typeof import('../functions/src/minicrmSync').orderTargets;
let apiServer: Server;
let bgServer: Server;
let crm: Server;
let state: FakeState;
let apiBase = '';
const bgCalls: { headers: IncomingMessage['headers']; body: string }[] = [];
const apps: FirebaseApp[] = [];
const day = workday(4);

/** Node http → web Request → Netlify-belépési pont → web Response (mint a Netlify futtatókörnyezet). */
function serve(handler: (req: Request, path: string) => Promise<Response | void>): Promise<Server> {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = `http://127.0.0.1${req.url}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? '') ? undefined : Buffer.concat(chunks);
    const out = await handler(new Request(url, { method: req.method, headers, body }), new URL(url).pathname);
    if (!out) {
      res.writeHead(202).end();
      return;
    }
    res.writeHead(out.status, Object.fromEntries(out.headers.entries()));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}
const port = (s: Server) => (s.address() as AddressInfo).port;

async function idToken(email: string): Promise<string> {
  const app = initializeApp({ projectId: 'demo-fieldfact', apiKey: 'demo-key', authDomain: 'localhost' }, `netlify-${apps.length}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  return (await signInWithEmailAndPassword(auth, email, 'Demo1234!')).user.getIdToken();
}

/** Firebase webes SDK, ahogy az éles felület hívja (httpsCallableFromURL). */
async function sdkCall<R>(email: string, name: string, data: unknown): Promise<R> {
  const app = initializeApp({ projectId: 'demo-fieldfact', apiKey: 'demo-key', authDomain: 'localhost' }, `netlify-sdk-${apps.length}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, 'Demo1234!');
  const res = await httpsCallableFromURL(getFunctions(app), `${apiBase}/api/${name}`)(data);
  return res.data as R;
}

const post = (name: string, data: unknown, headers: Record<string, string> = {}) =>
  fetch(`${apiBase}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ data }) });

beforeAll(async () => {
  await reseed();
  bgServer = await serve(async (req) => {
    bgCalls.push({ headers: Object.fromEntries(req.headers.entries()), body: await req.text() });
  });
  process.env.MINICRM_BACKGROUND_URL = `http://127.0.0.1:${port(bgServer)}/.netlify/functions/minicrm-sync-background`;
  ep = await import('../functions/src/netlify/entrypoints');
  ({ forEachLimited, orderTargets } = await import('../functions/src/minicrmSync'));
  apiServer = await serve(async (req, path) => {
    if (path.startsWith('/api/')) return ep.apiHandler(req, path.slice(5));
    if (path === '/minicrm/webhook') return ep.webhookHandler(req);
    return new Response('nincs', { status: 404 });
  });
  apiBase = `http://127.0.0.1:${port(apiServer)}`;
  state = demoState({ day });
  crm = await startFakeMiniCrm(state);
});
afterAll(async () => {
  await Promise.all(apps.splice(0).map((a) => deleteApp(a)));
  await Promise.all([apiServer, bgServer, crm].map((s) => new Promise((r) => s.close(r))));
});

describe('Netlify: hívható műveletek (callable protokoll)', () => {
  it('belépés nélkül UNAUTHENTICATED, hibás tokennel 401', async () => {
    const anon = await post('suggestSlots', { workOrderId: 'x' });
    expect(anon.status).toBe(401);
    expect((await anon.json()).error).toMatchObject({ status: 'UNAUTHENTICATED', details: { code: 'UNAUTHENTICATED' } });
    const bad = await post('suggestSlots', { workOrderId: 'x' }, { Authorization: 'Bearer nem-jo-token' });
    expect(bad.status).toBe(401);
  });

  it('CORS: engedélyezett origin előzetes kérése 204, idegen origin 403', async () => {
    const pre = await fetch(`${apiBase}/api/inviteStaff`, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(pre.headers.get('access-control-allow-headers')).toContain('Authorization');
    const evil = await post('inviteStaff', {}, { Origin: 'https://gonosz.example' });
    expect(evil.status).toBe(403);
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('ismeretlen és kikapcsolt műveletek (ügyféllink, devMailbox) nem érhetők el', async () => {
    const token = await idToken(EMAIL.admin);
    for (const name of ['publicLinkContext', 'publicLinkBook', 'sendBookingLink', 'revokeBookingLinks', 'devMailbox', 'toString', 'nincsilyen']) {
      const r = await post(name, { token: 'x' }, { Authorization: `Bearer ${token}` });
      expect(r.status, name).toBe(404);
    }
  });

  it('hibás kéréstörzs: INVALID_ARGUMENT', async () => {
    const token = await idToken(EMAIL.admin);
    const r = await fetch(`${apiBase}/api/inviteStaff`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"nem":"data"}' });
    expect(r.status).toBe(400);
    expect((await r.json()).error.status).toBe('INVALID_ARGUMENT');
  });

  it('Firebase webes SDK-val: admin meghív, levél helyett jelszóbeállító linket kap; jogosultsági hiba kódja megmarad', async () => {
    const email = 'netlify.kollega@fieldfact-demo.example.test';
    const r = await sdkCall<{ uid: string; setupLink?: string }>(EMAIL.admin, 'inviteStaff', { email, displayName: 'Netlify Kolléga', roles: ['technician'] });
    expect(r.uid).toBeTruthy();
    expect(r.setupLink).toMatch(/\/jelszo-beallitas\?oobCode=/);
    expect((await adminDb.collection('mail').where('to', '==', email).get()).empty).toBe(true);
    const again = await sdkCall<{ ok: true; setupLink?: string }>(EMAIL.admin, 'resendInvite', { uid: r.uid });
    expect(again.setupLink).toMatch(/oobCode=/);
    expect(await errorCode(sdkCall(EMAIL.dispatcher, 'inviteStaff', { email: 'x@fieldfact-demo.example.test', displayName: 'X', roles: ['admin'] }))).toBe('PERMISSION_DENIED');
    expect(await errorCode(sdkCall(EMAIL.admin, 'inviteStaff', { email, displayName: 'X', roles: ['technician'] }))).toBe('ALREADY_EXISTS');
  });

  it('PDF és ütemezés-javaslat a Netlify-burkolón át is működik', async () => {
    const wo = (await adminDb.collection('workOrders').where('status', '==', 'unscheduled').limit(1).get()).docs[0];
    const s = await sdkCall<{ slots: unknown[]; explanation: string[] }>(EMAIL.dispatcher, 'suggestSlots', { workOrderId: wo.id });
    expect(Array.isArray(s.slots)).toBe(true);
    const done = (await adminDb.collection('workOrders').where('status', '==', 'completed').limit(1).get()).docs[0];
    expect(done).toBeTruthy();
    const pdf = await sdkCall<{ filename: string; contentBase64: string }>(EMAIL.dispatcher, 'getWorkOrderPdf', { workOrderId: done.id, variant: 'customer' });
    expect(Buffer.from(pdf.contentBase64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('Netlify: MiniCRM', () => {
  it('„Szinkron most” a teljes futást a háttérfüggvénynek adja át (belső tokennel), és azonnal visszatér', async () => {
    const before = bgCalls.length;
    const r = await sdkCall<{ queued?: boolean; runId: string }>(EMAIL.dispatcher, 'runMinicrmSync', {});
    expect(r.queued).toBe(true);
    expect(bgCalls.length).toBe(before + 1);
    const call = bgCalls.at(-1)!;
    expect(call.headers['x-fieldfact-token']).toBe('netlify-internal-token');
    expect(JSON.parse(call.body)).toMatchObject({ trigger: 'manual' });
    expect(await errorCode(sdkCall(EMAIL.toth, 'runMinicrmSync', {}))).toBe('PERMISSION_DENIED');
  });

  it('háttérfüggvény: hibás tokennel nem fut; helyes tokennel teljes szinkron, futásnaplóval', async () => {
    const runs = async () => (await adminDb.collection('syncRuns').get()).size;
    const n0 = await runs();
    await ep.backgroundSyncHandler(new Request('http://x/bg', { method: 'POST', headers: { 'x-fieldfact-token': 'rossz' }, body: '{}' }));
    expect(await runs()).toBe(n0);
    await ep.backgroundSyncHandler(new Request('http://x/bg', { method: 'POST', headers: { 'x-fieldfact-token': 'netlify-internal-token' }, body: JSON.stringify({ trigger: 'manual', actorName: 'Teszt Admin' }) }));
    const last = (await adminDb.collection('syncRuns').orderBy('startedAt', 'desc').limit(1).get()).docs[0].data();
    expect(last).toMatchObject({ trigger: 'manual', actorName: 'Teszt Admin', ok: true });
    expect(last.created + last.updated + last.unchanged).toBeGreaterThan(0);
  });

  it('ütemezett indító: kikapcsolva nem indít, bekapcsolva a háttérfüggvényt hívja', async () => {
    const before = bgCalls.length;
    process.env.MINICRM_SYNC_ENABLED = 'false';
    await ep.scheduledSyncHandler();
    expect(bgCalls.length).toBe(before);
    process.env.MINICRM_SYNC_ENABLED = 'true';
    await ep.scheduledSyncHandler();
    expect(bgCalls.length).toBe(before + 1);
    expect(JSON.parse(bgCalls.at(-1)!.body)).toMatchObject({ trigger: 'schedule' });
    process.env.MINICRM_SYNC_ENABLED = 'false';
  });

  it('webhook (Make.com továbbítás): token nélkül 401, GET 405, helyes tokennel egy adatlap szinkronja', async () => {
    const payload = { Id: '900001', Type: 'Project', Data: { ...state.projects.get('900001'), Id: '900001', CategoryId: '71', StatusId: '3615' } };
    const url = `${apiBase}/minicrm/webhook`;
    expect((await fetch(url, { method: 'POST', body: JSON.stringify(payload) })).status).toBe(401);
    expect((await fetch(url)).status).toBe(405);
    const ok = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FieldFact-Token': 'netlify-webhook-token' }, body: JSON.stringify(payload) });
    expect(ok.status).toBe(200);
    expect((await ok.json()).ok).toBe(true);
    expect((await adminDb.collection('workOrders').doc(workOrderDocId('900001', '7000001')).get()).exists).toBe(true);
    const last = (await adminDb.collection('syncRuns').orderBy('startedAt', 'desc').limit(1).get()).docs[0].data();
    expect(last).toMatchObject({ trigger: 'webhook', projectId: '900001' });
  });

  it('párhuzamos feldolgozás időkerettel: a határidő után nem kezd új elemet', async () => {
    const seen: number[] = [];
    const skipped = await forEachLimited([1, 2, 3, 4, 5, 6], 2, Date.now() + 60, async (i) => {
      seen.push(i);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(seen.length + skipped).toBe(6);
    expect(skipped).toBeGreaterThan(0);
    expect(await forEachLimited([1, 2, 3], 4, Number.POSITIVE_INFINITY, async () => {})).toBe(0);
  });

  it('teljes futás sorrendje: új adatlapok előre, utána a legrégebben ellenőrzöttek (körforgás)', () => {
    const t = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
    // a, b: már átvett; c: munka nélküli, rég ellenőrzött; d: soha nem ellenőrzött, át nem vett; e: friss.
    const known = new Set(['a', 'b', 'e']);
    const checked = { a: 3000, b: 1000, c: 2000, e: 5000 };
    expect(orderTargets(t, known, checked).map((x) => x.id)).toEqual(['d', 'b', 'c', 'a', 'e']);
    // Ellenőrzési adat nélkül a régi viselkedés: az át nem vettek előre.
    expect(orderTargets(['a', 'c', 'b', 'd'].map((id) => ({ id })), new Set(['a', 'b']), {}).map((x) => x.id)).toEqual(['c', 'd', 'a', 'b']);
  });
});
