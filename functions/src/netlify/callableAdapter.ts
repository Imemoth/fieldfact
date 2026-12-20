/**
 * Firebase „callable” protokoll Netlify Functions alatt (docs/NETLIFY.md).
 *
 * A böngésző a Firebase SDK `httpsCallableFromURL` hívásával éri el: POST { data }, a válasz { result } vagy
 * { error: { status, message, details } }. A belépést a Firebase ID token igazolja (Authorization: Bearer).
 * Az üzleti kód változatlan: a meglévő `callable()` függvények `.run()` belépési pontját hívjuk.
 */
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import type { DecodedIdToken } from 'firebase-admin/auth';

export interface RunnableCallable {
  run(req: CallableRequest<unknown>): unknown;
}

export interface CallableAdapterOptions {
  /** Engedélyezett böngésző-originek (pl. https://projekt.web.app). Üres lista: minden origin tiltott. */
  allowedOrigins: string[];
  verifyIdToken: (token: string) => Promise<DecodedIdToken>;
}

export function parseOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Firebase-AppCheck, X-Firebase-GMPID, X-Client-Version, Firebase-Instance-ID-Token',
    'Access-Control-Max-Age': '3600',
    Vary: 'Origin',
  };
}

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

function errorResponse(e: HttpsError, headers: Record<string, string>): Response {
  return json(e.httpErrorCode.status, { error: e.toJSON() }, headers);
}

export async function handleCallable(req: Request, name: string, registry: Record<string, RunnableCallable>, opts: CallableAdapterOptions): Promise<Response> {
  const origin = req.headers.get('origin');
  const cors = corsHeaders(origin, opts.allowedOrigins);
  // Böngészőből csak engedélyezett originről (szerver-szerver hívásnak nincs Origin fejléce).
  if (origin && !opts.allowedOrigins.includes(origin.replace(/\/$/, ''))) return json(403, { error: { status: 'PERMISSION_DENIED', message: 'Nem engedélyezett origin.' } }, cors);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json(405, { error: { status: 'INVALID_ARGUMENT', message: 'Csak POST.' } }, cors);

  const fn = Object.prototype.hasOwnProperty.call(registry, name) ? registry[name] : undefined;
  if (!fn) return errorResponse(new HttpsError('not-found', 'Ismeretlen művelet.'), cors);

  let body: { data?: unknown };
  try {
    body = (await req.json()) as { data?: unknown };
  } catch {
    return errorResponse(new HttpsError('invalid-argument', 'Hibás kérés.'), cors);
  }
  if (!body || typeof body !== 'object' || !('data' in body)) return errorResponse(new HttpsError('invalid-argument', 'Hibás kérés.'), cors);

  let auth: CallableRequest['auth'] = undefined;
  const authz = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(authz);
  if (m) {
    try {
      const token = await opts.verifyIdToken(m[1]);
      auth = { uid: token.uid, token, rawToken: m[1] };
    } catch {
      return errorResponse(new HttpsError('unauthenticated', 'Érvénytelen vagy lejárt belépés. Jelentkezz be újra.'), cors);
    }
  }

  const callableReq = { data: body.data, auth, rawRequest: undefined, acceptsStreaming: false } as unknown as CallableRequest<unknown>;
  try {
    const result = await fn.run(callableReq);
    return json(200, { result: result ?? null }, cors);
  } catch (e) {
    if (e instanceof HttpsError) return errorResponse(e, cors);
    console.error(e);
    return errorResponse(new HttpsError('internal', 'Belső hiba.'), cors);
  }
}
