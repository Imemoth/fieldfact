import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { LOCAL_PUBLISHABLE_KEY, LOCAL_SUPABASE_URL, db as adminDb } from '../scripts/admin-env';
import { seedDemo } from '../scripts/seed-data';
import { addDays, isoWeekday, localDateOf, zonedMs } from '../shared/src/time';

export { adminDb };
export const BASE_URL = 'http://127.0.0.1:5000';
const clients: SupabaseClient[] = [];

export const EMAIL = {
  admin: 'admin@fieldfact-demo.example.test',
  dispatcher: 'szervezo@fieldfact-demo.example.test',
  kovacs: 'kovacs.kristof@fieldfact-demo.example.test',
  toth: 'toth.tamas@fieldfact-demo.example.test',
  nagy: 'nagy.noemi@fieldfact-demo.example.test',
  szabo: 'szabo.sandor@fieldfact-demo.example.test',
};

export interface Client {
  uid: string | null;
  sb: SupabaseClient;
  call: <R = unknown>(name: string, data?: unknown) => Promise<R>;
}

/** A felülettel azonos út: Supabase belépés, olvasás a Data API-n, művelet a FieldFact /api végpontján. */
export async function client(email?: string, password = 'Demo-1234!'): Promise<Client> {
  const sb = createClient(LOCAL_SUPABASE_URL, LOCAL_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  clients.push(sb);
  let token: string | undefined;
  let uid: string | null = null;
  if (email) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    token = data.session.access_token;
    uid = String((await adminDb.collection('users').where('authUserId', '==', data.user.id).get()).docs[0]?.id);
  }
  return { uid, sb, call: (name, data) => callApi(name, data, token) };
}

export async function callApi<R>(name: string, data?: unknown, token?: string): Promise<R> {
  const res = await fetch(`${BASE_URL}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ data: data ?? {} }) });
  const body = (await res.json()) as { result: R; error?: { message: string } };
  if (body.error) throw Object.assign(new Error(body.error.message), body.error);
  return body.result;
}

/** Sorok olvasása a Data API-n; a nem látható sorok (RLS) egyszerűen hiányoznak, jog nélküli tábla 42501 hibát ad. */
export async function rows(c: Client, table: string, match: Record<string, string> = {}): Promise<Record<string, unknown>[]> {
  const { data, error } = await c.sb.from(table).select('*').match(match);
  if (error) throw error;
  return data;
}
export const sees = async (c: Client, table: string, id: string) => (await rows(c, table, { id })).length === 1;
/** Közvetlen írás a Data API-n; hibánál (pl. 42501 = nincs jog) kivétel. */
export async function write(p: PromiseLike<{ error: unknown }>): Promise<void> {
  const { error } = await p;
  if (error) throw error;
}

export async function cleanupClients() {
  await Promise.all(clients.splice(0).map((c) => c.removeAllChannels()));
}

export async function reseed() {
  await seedDemo({ quiet: true });
}

/** Hibakód kinyerése callable hibából. */
export async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { details?: { code?: string }; code?: string };
    return err.details?.code ?? err.code ?? 'UNKNOWN';
  }
  return 'NO_ERROR';
}

/** Az n-edik munkanap holnaptól számolva (n ≥ 2, hogy biztosan az ügyfélablakba essen). Különböző n → különböző nap. */
export function workday(nth = 2): string {
  let d = localDateOf(Date.now());
  let count = 0;
  while (count < nth) {
    d = addDays(d, 1);
    if (isoWeekday(d) <= 5) count++;
  }
  return d;
}
export const at = (date: string, time: string) => zonedMs(date, time);

/** Új pécsi munkalap a szervező nevében. */
export async function newPecsWorkOrder(dispatcher: Client, serviceId = 'fire-maintenance', contactId = 'k-kiss') {
  return dispatcher.call<{ id: string; number: string }>('createWorkOrder', { siteId: 's-pecs', serviceId, contactId, description: 'Teszt munka' });
}

/** Foglalási link kiküldése, majd a nyers token kinyerése a levélből. */
export async function sendLinkAndGetToken(dispatcher: Client, workOrderId: string): Promise<string> {
  await dispatcher.call('sendBookingLink', { workOrderId });
  return latestTokenFor(workOrderId);
}
export async function latestTokenFor(workOrderId: string): Promise<string> {
  const snap = await adminDb.collection('mail').where('workOrderId', '==', workOrderId).get();
  const docs = snap.docs.map((d) => d.data()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  for (const m of docs) {
    const match = /\/foglalas\/([A-Za-z0-9_-]+)/.exec(m.text);
    if (match) return match[1];
  }
  throw new Error('Nincs link a levelekben');
}

/** A technikus aznapi foglalásai: a nem lemondott kiszállások. */
export async function capacityOf(techId: string, date: string) {
  const snap = await adminDb.collection('visits').where('technicianId', '==', techId).where('localDate', '==', date).get();
  return snap.docs.filter((d) => d.data().status !== 'cancelled').map((d) => ({ visitId: d.id, start: d.data().start.getTime() as number }));
}
