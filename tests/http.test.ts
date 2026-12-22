/**
 * A Vercel-függvény belépési pontja (docs/VERCEL-SUPABASE.md) éles beállításokkal: levélnézet és ügyféllink kikapcsolva,
 * jelszóbeállító link, webhook, ütemezett szinkron. A kezelőt itt a tesztfolyamat futtatja, nem a helyi szerver.
 */
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoState, startFakeMiniCrm, type FakeState } from '../scripts/fake-minicrm';
import { handleRequest } from '../server/src/http/handler';
import { getPool } from '../server/src/lib/db';
import { requirePasswordSession } from '../server/src/lib/auth';
import { hashToken } from '../server/src/lib/tokens';
import { forEachLimited } from '../server/src/minicrmSync';
import { workOrderDocId } from '../shared/src/minicrm';
import { EMAIL, adminDb, cleanupClients, client, reseed, workday } from './helpers';

delete process.env.FIELDFACT_LOCAL;
Object.assign(process.env, {
  MINICRM_BASE_URL: 'http://127.0.0.1:9988',
  MINICRM_SYSTEM_ID: 'demo',
  MINICRM_API_KEY: 'demo-api-key',
  MINICRM_MIN_INTERVAL_MS: '0',
  MINICRM_WEBHOOK_TOKEN: 'teszt-webhook-token',
  CRON_TOKEN: 'teszt-cron-token',
});

let crm: Server;
let state: FakeState;
const token: Record<string, string> = {};
const day = workday(4);

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  handleRequest(new Request(`https://fieldfact.example${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
async function api(name: string, data: unknown, as?: string) {
  const res = await post(`/api/${name}`, { data }, as ? { authorization: `Bearer ${token[as]}` } : {});
  return { status: res.status, ...((await res.json()) as { result?: Record<string, unknown>; error?: { status: string; message: string; details?: { code?: string } } }) };
}
const lastRun = async () => (await adminDb.collection('syncRuns').orderBy('startedAt', 'desc').limit(1).get()).docs[0]?.data();

beforeAll(async () => {
  await reseed();
  for (const k of ['admin', 'dispatcher', 'toth'] as const) token[k] = (await (await client(EMAIL[k])).sb.auth.getSession()).data.session?.access_token ?? '';
  // persistSession nélkül is a kliens memóriájában van a munkamenet
  expect(token.admin).toBeTruthy();
  state = demoState({ day });
  crm = await startFakeMiniCrm(state);
});
afterAll(async () => {
  await cleanupClients();
  await new Promise((r) => crm.close(r));
});

describe('Műveletek (/api)', () => {
  it('belépés nélkül és hibás tokennel 401', async () => {
    expect(await api('suggestSlots', { workOrderId: 'x' })).toMatchObject({ status: 401, error: { details: { code: 'UNAUTHENTICATED' } } });
    const bad = await post('/api/suggestSlots', { data: {} }, { authorization: 'Bearer nem-jo-token' });
    expect(bad.status).toBe(401);
    // hamisított aláírás
    const [h, p] = token.toth.split('.');
    expect((await post('/api/suggestSlots', { data: {} }, { authorization: `Bearer ${h}.${p}.${'A'.repeat(86)}` })).status).toBe(401);
  });

  it('ismeretlen és élesben kikapcsolt végpontok nem érhetők el', async () => {
    for (const name of ['publicLinkContext', 'publicLinkBook', 'sendBookingLink', 'revokeBookingLinks', 'devMailbox', 'toString', 'constructor', 'nincsilyen']) {
      expect((await api(name, {}, 'admin')).status, name).toBe(404);
    }
    expect((await handleRequest(new Request('https://x/api/dev/mailbox'))).status).toBe(404);
    expect((await handleRequest(new Request('https://x/api/inviteStaff'))).status).toBe(405);
    expect((await post('/api/inviteStaff', { nem: 'data' }, { authorization: `Bearer ${token.admin}` })).status).toBe(400);
  });

  it('PDF ékezetes betűkkel', async () => {
    const r = await api('getWorkOrderPdf', { workOrderId: 'wo-history', variant: 'customer' }, 'dispatcher');
    expect(Buffer.from(String(r.result!.contentBase64), 'base64').subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('Meghívás és jelszóbeállítás (levél nélkül)', () => {
  const email = 'uj.belepo@fieldfact-demo.example.test';
  const tokenOf = (link: unknown) => new URL(String(link)).pathname.split('/').pop()!;
  let uid = '';

  it('az admin egyszer használható linket kap, levél nem készül; a link beváltásával a munkatárs be tud lépni', async () => {
    const inv = await api('inviteStaff', { email, displayName: 'Új Belépő', roles: ['dispatcher'] }, 'admin');
    uid = String(inv.result!.uid);
    expect((await adminDb.collection('mail').get()).size).toBe(0);
    const t = tokenOf(inv.result!.setupLink);
    expect((await api('setupPassword', { token: t, password: 'rovid' })).error?.details?.code).toBe('VALIDATION');
    expect((await api('setupPassword', { token: 'nincs-ilyen', password: 'Hosszu-Jelszo-1' })).error?.details?.code).toBe('LINK_EXPIRED');
    expect((await api('setupPassword', { token: t, password: 'Hosszu-Jelszo-1' })).result).toEqual({ email });
    expect((await client(email, 'Hosszu-Jelszo-1')).uid).toBe(uid);
    expect((await api('setupPassword', { token: t, password: 'Masik-Jelszo-1' })).error?.details?.code).toBe('LINK_EXPIRED');
  });

  it('új link a régit érvényteleníti, és a meglévő fiók jelszavát cseréli', async () => {
    const a = tokenOf((await api('resendInvite', { uid }, 'admin')).result!.setupLink);
    const b = tokenOf((await api('resendInvite', { uid }, 'admin')).result!.setupLink);
    expect((await api('setupPassword', { token: a, password: 'Uj-Jelszo-2026' })).error?.details?.code).toBe('LINK_EXPIRED');
    // egyidejű beváltásból is csak egy sikerül
    const both = await Promise.all([api('setupPassword', { token: b, password: 'Uj-Jelszo-2026' }), api('setupPassword', { token: b, password: 'Uj-Jelszo-2027' })]);
    expect(both.filter((r) => r.result)).toHaveLength(1);
    await expect(client(email, 'Hosszu-Jelszo-1')).rejects.toMatchObject({ code: 'invalid_credentials' });
  });

  it('csak jelszavas munkamenet lát adatot: e-mailes belépő- vagy visszaállító linkkel szerzett nem', async () => {
    const authId = (await getPool().query("select auth_user_id id from users where id = 'u-admin'")).rows[0].id;
    const visible = async (amr: unknown) => {
      const c = await getPool().connect();
      try {
        await c.query('begin');
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: authId, role: 'authenticated', amr })]);
        await c.query('set local role authenticated');
        return (await c.query('select (select count(*)::int from users) u, (select count(*)::int from technicians) t')).rows[0];
      } finally {
        await c.query('rollback');
        c.release();
      }
    };
    const pw = await visible([{ method: 'password', timestamp: 1 }]);
    expect(pw.u).toBeGreaterThan(1);
    expect(pw.t).toBeGreaterThan(1);
    for (const amr of [[{ method: 'otp', timestamp: 1 }], [{ method: 'recovery', timestamp: 1 }], [], undefined]) expect(await visible(amr)).toEqual({ u: 0, t: 0 });
    expect(() => requirePasswordSession({ amr: [{ method: 'password' }] })).not.toThrow();
    for (const amr of [[{ method: 'otp' }], [], undefined, 'password']) expect(() => requirePasswordSession({ amr })).toThrow();
  });

  it('nyilvános regisztráció nem lehetséges, és a fiókkezelő függvény igazolás nélkül nem hívható', async () => {
    const { sb } = await client();
    expect((await sb.auth.signUp({ email: 'idegen@example.test', password: 'Demo-1234!' })).error).toBeTruthy();
    const direct = (headers: Record<string, string>) =>
      fetch('http://127.0.0.1:54321/functions/v1/account', { method: 'POST', headers, body: JSON.stringify({ action: 'create', email: 'idegen@example.test', password: 'Demo-1234!' }) });
    expect((await direct({})).status).toBe(401);
    expect((await direct({ 'x-fieldfact-ticket': 'kitalalt-igazolas' })).status).toBe(401);
    // lejárt igazolás sem jó
    await adminDb.collection('accountTickets').doc(hashToken('lejart')).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await direct({ 'x-fieldfact-ticket': 'lejart' })).status).toBe(401);
  });
});

describe('MiniCRM végpontok', () => {
  it('webhook: token nélkül 401, GET 405, helyes tokennel egy adatlap szinkronja', async () => {
    const payload = { Id: '900001', Type: 'Project', Data: { ...state.projects.get('900001'), Id: '900001', CategoryId: '71', StatusId: '3615' } };
    expect((await post('/minicrm/webhook', payload)).status).toBe(401);
    expect((await handleRequest(new Request('https://x/minicrm/webhook'))).status).toBe(405);
    const ok = await post('/minicrm/webhook', payload, { 'x-fieldfact-token': 'teszt-webhook-token' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true });
    expect((await adminDb.collection('workOrders').doc(workOrderDocId('900001', '7000001')).get()).exists).toBe(true);
    expect(await lastRun()).toMatchObject({ trigger: 'webhook', projectId: '900001' });
  });

  it('ütemezett szinkron: hibás tokennel 401; kikapcsolva nem fut; bekapcsolva teljes futás naplóval', async () => {
    const cron = (t: string) => post('/api/cron/minicrm-sync', {}, { 'x-fieldfact-token': t });
    const runs = async () => (await adminDb.collection('syncRuns').get()).size;
    const n = await runs();
    expect((await cron('rossz')).status).toBe(401);
    process.env.MINICRM_SYNC_ENABLED = 'false';
    await cron('teszt-cron-token');
    expect(await runs()).toBe(n);
    process.env.MINICRM_SYNC_ENABLED = 'true';
    expect((await cron('teszt-cron-token')).status).toBeLessThan(300);
    expect(await lastRun()).toMatchObject({ trigger: 'schedule', ok: true });
    // pg_cron-jegy: egyszer használható, 5 percig érvényes.
    const ticket = async (age: string) => (await getPool().query(`insert into public.cron_tickets (created_at) values (now() - $1::interval) returning id`, [age])).rows[0].id as string;
    const good = await ticket('0 minutes');
    expect((await cron(good)).status).toBeLessThan(300);
    expect((await cron(good)).status).toBe(401);
    expect((await cron(await ticket('10 minutes'))).status).toBe(401);
  });

  it('párhuzamos feldolgozás időkerettel: a határidő után nem kezd új elemet', async () => {
    const seen: number[] = [];
    const skipped = await forEachLimited([1, 2, 3, 4, 5, 6], 2, Date.now() + 60, async (i) => {
      seen.push(i);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(seen.length + skipped).toBe(6);
    expect(skipped).toBeGreaterThan(0);
  });
});
