/**
 * Közös környezet a szkriptekhez és tesztekhez: közvetlen adatbázis-kapcsolat a helyi Supabase-hez.
 * Más adatbázis csak kifejezetten, a FIELDFACT_DATABASE_URL változóval adható meg (docs/VERCEL-SUPABASE.md).
 */
import { createSetupLink, redeemSetupToken } from '../server/src/lib/auth';
import { closePool, db, getPool } from '../server/src/lib/db';
import { createStaffAccount } from '../server/src/staff';

export const LOCAL_DB = '127.0.0.1:54322/postgres';
export const LOCAL_SUPABASE_URL = 'http://127.0.0.1:54321';
/** A CLI rögzített helyi kulcsa (supabase status); nem titok. */
export const LOCAL_PUBLISHABLE_KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

process.env.DATABASE_URL = process.env.FIELDFACT_DATABASE_URL || `postgresql://postgres:postgres@${LOCAL_DB}`;
process.env.SUPABASE_URL ??= LOCAL_SUPABASE_URL;
process.env.SUPABASE_PUBLISHABLE_KEY ??= LOCAL_PUBLISHABLE_KEY;

export const IS_LOCAL = /@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL);
export { closePool, db, getPool };

export const DEFAULT_HOURS = Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, [{ start: '08:00', end: '16:00' }]]));

/** Munkatárs létrehozása; jelszóval együtt belépési fiókot is kap (ugyanazon az úton, mint a felületről). */
export async function createStaff(input: { email: string; displayName: string; roles: string[]; password?: string; uid?: string }): Promise<string> {
  const uid = await createStaffAccount({ id: input.uid, email: input.email, displayName: input.displayName, roles: input.roles as never });
  if (input.password) await setPassword(uid, input.password);
  return uid;
}

export async function setPassword(uid: string, password: string): Promise<void> {
  const token = new URL(await createSetupLink(uid)).searchParams.get('token')!;
  await redeemSetupToken(token, password);
}

export { createSetupLink };

/** Minden adat és belépési fiók törlése – csak a helyi adatbázisban. */
export async function clearAll(): Promise<void> {
  if (!IS_LOCAL) throw new Error('Törölni csak a helyi adatbázisban lehet.');
  const { rows } = await getPool().query<{ t: string }>("select string_agg(format('public.%I', tablename), ', ') as t from pg_tables where schemaname = 'public'");
  await getPool().query(`truncate ${rows[0].t} cascade`);
  await getPool().query('delete from auth.users');
}
