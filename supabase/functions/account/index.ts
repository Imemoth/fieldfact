/**
 * Belépési fiókok kezelése (Supabase Auth admin műveletek).
 *
 * A Vercel-függvények nem kapják meg a projekt mindenható „secret” kulcsát: az itt marad, a Supabase-en belül.
 * A függvényt csak a FieldFact szervere hívhatja: minden híváshoz egyszer használható igazolást ír az adatbázisba
 * (account_tickets), a függvény ezt váltja be. Jogosultságot, jelszóbeállító linket és szerepkört a szerver
 * ellenőriz (server/src/lib/auth.ts).
 */
const BASE = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const headers = { apikey: KEY, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' };

/** Az igazolás beváltása (törlése); csak létező és le nem járt igazolásnál igaz. */
async function redeemTicket(ticket: string | null): Promise<boolean> {
  if (!ticket || ticket.length > 200) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ticket)));
  const id = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
  const query = new URLSearchParams({ id: `eq.${id}`, expires_at: `gt.${new Date().toISOString()}`, select: 'id' });
  const res = await fetch(`${BASE}/rest/v1/account_tickets?${query}`, { method: 'DELETE', headers: { ...headers, prefer: 'return=representation' } });
  const rows = res.ok ? await res.json() : [];
  return Array.isArray(rows) && rows.length === 1;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Input {
  action?: 'create' | 'update';
  id?: string;
  email?: string;
  password?: string;
  banned?: boolean;
}

/** Supabase Auth admin API hívása. */
async function auth(method: string, path: string, body?: unknown): Promise<{ status: number; data: { id?: string; error_code?: string; users?: { id: string; email?: string }[] } }> {
  const res = await fetch(`${BASE}/auth/v1/admin/users${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const reply = (r: Awaited<ReturnType<typeof auth>>) => (r.status < 300 && r.data.id ? json(200, { id: r.data.id }) : json(422, { error: r.data.error_code ?? `auth_${r.status}` }));

/** Egy korábban félbeszakadt létrehozás fiókja (az Authban már megvan, a munkatárshoz még nincs kötve). */
async function adopt(email: string, password: string): Promise<Response> {
  for (let page = 1; page <= 20; page++) {
    const { data } = await auth('GET', `?page=${page}&per_page=200`);
    if (!data.users?.length) break;
    const user = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (user) return reply(await auth('PUT', `/${user.id}`, { password, email_confirm: true }));
  }
  return json(422, { error: 'email_exists' });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  if (!(await redeemTicket(req.headers.get('x-fieldfact-ticket')))) return json(401, { error: 'unauthorized' });
  let input: Input;
  try {
    input = await req.json();
  } catch {
    return json(400, { error: 'invalid_body' });
  }
  if (input.action === 'create' && input.email && input.password) {
    const r = await auth('POST', '', { email: input.email, password: input.password, email_confirm: true });
    return r.data.error_code === 'email_exists' ? await adopt(input.email, input.password) : reply(r);
  }
  if (input.action === 'update' && input.id && /^[0-9a-f-]{36}$/i.test(input.id)) {
    return reply(
      await auth('PUT', `/${input.id}`, {
        ...(input.email ? { email: input.email, email_confirm: true } : {}),
        ...(input.password ? { password: input.password } : {}),
        ...(input.banned === undefined ? {} : { ban_duration: input.banned ? '876000h' : 'none' }),
      }),
    );
  }
  return json(400, { error: 'invalid_action' });
});
