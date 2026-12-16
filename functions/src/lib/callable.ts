import { onCall, type CallableRequest } from 'firebase-functions/v2/https';
import type { Role } from '../../../shared/src/model';
import { fail, toHttpsError } from './errors';
import { REGION, col } from './firebase';

export interface Actor {
  uid: string;
  name: string;
  roles: Role[];
}

/** Bejelentkezett, aktív belső felhasználó a megadott szerepkörök egyikével. */
export async function requireUser(req: CallableRequest, ...roles: Role[]): Promise<Actor> {
  if (!req.auth) fail('UNAUTHENTICATED');
  const snap = await col.users().doc(req.auth.uid).get();
  const data = snap.data();
  if (!snap.exists || !data || data.active !== true) fail('PERMISSION_DENIED');
  const userRoles = (data.roles ?? []) as Role[];
  if (roles.length && !roles.some((r) => userRoles.includes(r))) fail('PERMISSION_DENIED');
  return { uid: req.auth.uid, name: String(data.displayName ?? ''), roles: userRoles };
}

/** Callable burkoló: régió, hibakezelés egységesen. */
export function callable<T, R>(handler: (req: CallableRequest<T>) => Promise<R>) {
  return onCall<T, Promise<R>>({ region: REGION, cors: true }, async (req) => {
    try {
      return await handler(req);
    } catch (e) {
      throw toHttpsError(e);
    }
  });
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
