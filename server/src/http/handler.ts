/**
 * HTTP-végpontok, futtatókörnyezettől függetlenül (Vercel-függvény és helyi szerver közös magja).
 *   POST /api/<művelet>            { data } → { result } | { error: { status, message, details } }; belépés: Supabase token
 *   POST /api/cron/minicrm-sync    ütemezett teljes szinkron (X-FieldFact-Token = CRON_TOKEN vagy pg_cron-jegy)
 *   POST /minicrm/webhook          MiniCRM / Make adatlap-esemény (X-FieldFact-Token = MINICRM_WEBHOOK_TOKEN)
 *   GET  /api/dev/mailbox          helyi levélnézet, élesben 404
 */
import { devMailbox } from '../devMailbox';
import { verifyAccessToken } from '../lib/auth';
import type { CallRequest } from '../lib/callable';
import { mailEnabled } from '../lib/config';
import { ApiError, toApiError } from '../lib/errors';
import { handleCronSync, handleMinicrmWebhook } from '../minicrmSync';
import { callables } from './registry';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const errorResponse = (e: ApiError) => json(e.httpStatus, { error: e.toJSON() });

export async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  const secret = req.headers.get('x-fieldfact-token') ?? '';
  try {
    if (path === '/minicrm/webhook') {
      const r = await handleMinicrmWebhook({ method: req.method, token: secret || (url.searchParams.get('token') ?? ''), body: req.method === 'POST' ? await req.text() : '' });
      return json(r.status, r.body);
    }
    if (path === '/api/cron/minicrm-sync') {
      if (req.method !== 'POST') return json(405, { ok: false, error: 'Csak POST.' });
      const r = await handleCronSync(secret);
      return json(r.status, r.body);
    }
    if (path === '/api/dev/mailbox') {
      const r = await devMailbox(url.searchParams.get('id'));
      return json(r.status, r.body);
    }
    const name = /^\/api\/(\w+)$/.exec(path)?.[1];
    return name ? await handleCall(req, name) : json(404, { error: { status: 'not-found', message: 'Ismeretlen végpont.' } });
  } catch (e) {
    return errorResponse(toApiError(e));
  }
}

async function handleCall(req: Request, name: string): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: { status: 'invalid-argument', message: 'Csak POST.' } });
  const fn = callables({ customerLinks: mailEnabled() }).get(name);
  if (!fn) return errorResponse(new ApiError('not-found', 'Ismeretlen művelet.'));
  const body = (await req.json().catch(() => null)) as { data?: unknown } | null;
  if (!body || typeof body !== 'object' || !('data' in body)) return errorResponse(new ApiError('invalid-argument', 'Hibás kérés.'));
  let auth: CallRequest['auth'];
  const token = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (token) {
    try {
      auth = await verifyAccessToken(token);
    } catch {
      return errorResponse(new ApiError('unauthenticated', 'Érvénytelen vagy lejárt belépés. Jelentkezz be újra.', { code: 'UNAUTHENTICATED' }));
    }
  }
  return json(200, { result: (await fn({ data: body.data, auth })) ?? null });
}
