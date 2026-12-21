import type { Role } from '../../../shared/src/model';
import { col } from './db';
import { fail, toApiError } from './errors';

export interface Actor {
  uid: string;
  name: string;
  roles: Role[];
}

/** Egy hívás bemenete. `auth.userId` a Supabase Auth felhasználó azonosítója (a már ellenőrzött tokenből). */
export interface CallRequest<T = unknown> {
  data: T;
  auth?: { userId: string };
}
export type Callable<T = unknown, R = unknown> = (req: CallRequest<T>) => Promise<R>;

/** Bejelentkezett, aktív belső felhasználó a megadott szerepkörök egyikével. */
export async function requireUser(req: CallRequest, ...roles: Role[]): Promise<Actor> {
  if (!req.auth) fail('UNAUTHENTICATED');
  const user = (await col.users().where('authUserId', '==', req.auth.userId).limit(1).get()).docs[0];
  const data = user?.data();
  if (!data || data.active !== true) fail('PERMISSION_DENIED');
  const userRoles = (data.roles ?? []) as Role[];
  if (roles.length && !roles.some((r) => userRoles.includes(r))) fail('PERMISSION_DENIED');
  return { uid: user.id, name: String(data.displayName ?? ''), roles: userRoles };
}

/** Hívható művelet: egységes hibakezelés. */
export function callable<T, R>(handler: (req: CallRequest<T>) => Promise<R>): Callable<T, R> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (e) {
      throw toApiError(e);
    }
  };
}

// ---- egyszerű bemenet-validáció ----
export function reqString(v: unknown, field: string, max = 2000, min = 1): string {
  if (typeof v !== 'string' || v.trim().length < min || v.length > max) fail('VALIDATION', `Hibás vagy hiányzó mező: ${field}`);
  return v.trim();
}
export function optString(v: unknown, field: string, max = 2000): string | null {
  if (v === undefined || v === null || v === '') return null;
  return reqString(v, field, max, 0);
}
export function reqNumber(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('VALIDATION', `Hibás vagy hiányzó mező: ${field}`);
  return v;
}
export function reqStringArray(v: unknown, field: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) fail('VALIDATION', `Hibás mező: ${field}`);
  return [...new Set(v as string[])];
}
