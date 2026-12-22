/**
 * Belépés (Supabase Auth) szerveroldala: a hozzáférési token ellenőrzése, jelszóbeállító linkek és a
 * belépési fiókok karbantartása az `account` Edge Functionön keresztül (supabase/functions/account).
 */
import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify } from 'jose';
import { appBaseUrl, supabaseUrl } from './config';
import { FieldValue, col, db, msToTs, tsToMs } from './db';
import { fail } from './errors';
import { hashToken, newToken } from './tokens';

/** Ennyi ideig használható egy jelszóbeállító link. */
export const SETUP_LINK_TTL_MS = 7 * 24 * 3600_000;
export const MIN_PASSWORD_LENGTH = 10;

/** Csak jelszavas belépés ad hozzáférést; e-mailes belépő- vagy visszaállító link nem (párja: private.password_session). */
export function requirePasswordSession(payload: Record<string, unknown>): void {
  const amr = Array.isArray(payload.amr) ? (payload.amr as { method?: unknown }[]) : [];
  if (!amr.some((m) => m?.method === 'password')) throw new Error('Nem jelszavas belépés');
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

/** A Supabase hozzáférési token ellenőrzése; a belépett fiók azonosítóját adja, érvénytelen tokennél kivételt dob. */
export async function verifyAccessToken(token: string): Promise<{ userId: string }> {
  if (decodeProtectedHeader(token).alg === 'HS256') {
    // Régi, közös titokkal aláírt token (aszimmetrikus kulcs nélküli projekt): a titkot nem ismerjük, a Supabase Auth ellenőrzi.
    const res = await fetch(`${supabaseUrl()}/auth/v1/user`, { headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY ?? '', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    const user = res.ok ? ((await res.json()) as { id?: string }) : null;
    if (!user?.id) throw new Error('Érvénytelen token');
    requirePasswordSession(decodeJwt(token));
    return { userId: user.id };
  }
  jwks ??= createRemoteJWKSet(new URL(`${supabaseUrl()}/auth/v1/.well-known/jwks.json`));
  const { payload } = await jwtVerify(token, jwks, { audience: 'authenticated', algorithms: ['ES256', 'RS256'] });
  if (!payload.sub || payload.role !== 'authenticated') throw new Error('Érvénytelen token');
  requirePasswordSession(payload);
  return { userId: payload.sub };
}

/** Új, egyszer használható jelszóbeállító link; a munkatárs korábbi linkjei érvénytelenek lesznek. */
export async function createSetupLink(userId: string): Promise<string> {
  const token = newToken();
  await db.runTransaction(async (tx) => {
    const old = await tx.get(col.setupTokens().where('userId', '==', userId));
    for (const d of old.docs) tx.delete(d.ref);
    tx.set(col.setupTokens().doc(hashToken(token)), { userId, createdAt: FieldValue.serverTimestamp(), expiresAt: msToTs(Date.now() + SETUP_LINK_TTL_MS) });
  });
  return `${appBaseUrl()}/jelszo-beallitas/${encodeURIComponent(token)}`;
}

interface AccountResult {
  id?: string;
  error?: string;
}
/**
 * A hívást egyszer használható igazolás hitelesíti: a szerver az adatbázisba írja a lenyomatát, a függvény onnan
 * váltja be. Így nincs a két rendszer közt megosztott, tartós titok.
 */
async function accountFunction(body: Record<string, unknown>): Promise<AccountResult> {
  const ticket = newToken();
  await col.accountTickets().doc(hashToken(ticket)).set({ expiresAt: msToTs(Date.now() + 60_000) });
  const res = await fetch(`${supabaseUrl()}/functions/v1/account`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-fieldfact-ticket': ticket },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const r = (await res.json().catch(() => ({}))) as AccountResult;
  if (!res.ok && !r.error) throw new Error(`account függvény: HTTP ${res.status}`);
  if (res.status === 401) throw new Error('account függvény: elutasított hívóigazolás');
  return r;
}

const accountError = (code: string): never => {
  if (code === 'weak_password') return fail('VALIDATION', 'Ez a jelszó túl gyenge vagy ismert, kiszivárgott jelszó. Válassz másikat.');
  if (code === 'same_password') return fail('VALIDATION', 'Az új jelszó nem egyezhet meg a régivel.');
  throw new Error(`account függvény: ${code}`);
};

/** Jelszó beállítása linkről: létrehozza vagy frissíti a belépési fiókot; az e-mail-címet adja vissza a belépéshez. */
export async function redeemSetupToken(token: string, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD_LENGTH) fail('VALIDATION', 'A jelszó legalább 10 karakter legyen.');
  // A jelszó bcrypt-lenyomata 72 bájtig tart; a hosszabbat a Supabase elutasítaná.
  if (Buffer.byteLength(password, 'utf8') > 72) fail('VALIDATION', 'A jelszó túl hosszú (legfeljebb 72 bájt).');
  return db.runTransaction(async (tx) => {
    const invalid = () => fail('LINK_EXPIRED', 'A jelszóbeállító link érvénytelen vagy lejárt. Kérj új linket az adminisztrátortól.');
    // A sor zárolása miatt ugyanaz a link egyszerre csak egyszer váltható be.
    const link = await tx.get(col.setupTokens().doc(hashToken(token)));
    const l = link.data();
    if (!l || l.usedAt || tsToMs(l.expiresAt) < Date.now()) return invalid();
    const userRef = col.users().doc(l.userId);
    const u = (await tx.get(userRef)).data();
    if (!u?.email || u.active !== true) return invalid();
    if (u.authUserId) {
      const r = await accountFunction({ action: 'update', id: u.authUserId, email: u.email, password, banned: false });
      if (r.error) accountError(r.error);
    } else {
      // Külön kapcsolaton, hogy az Auth szerver azonnal lássa (private.block_public_signup).
      await col.signupAllowlist().doc(String(u.email).toLowerCase()).set({ expiresAt: msToTs(Date.now() + 60_000) });
      const r = await accountFunction({ action: 'create', email: u.email, password });
      if (r.error || !r.id) accountError(r.error ?? 'nincs azonosító');
      tx.update(userRef, { authUserId: r.id });
    }
    tx.update(link.ref, { usedAt: FieldValue.serverTimestamp() });
    return String(u.email);
  });
}

/** A belépési fiók követi a munkatárs letiltását és e-mail-címét. */
export async function syncLoginAccount(authUserId: string, change: { banned: boolean; email?: string }): Promise<void> {
  const r = await accountFunction({ action: 'update', id: authUserId, ...change });
  if (r.error === 'email_exists') fail('ALREADY_EXISTS');
  if (r.error) throw new Error(`account függvény: ${r.error}`);
}
