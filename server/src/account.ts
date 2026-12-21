import { callable, reqString } from './lib/callable';
import { redeemSetupToken } from './lib/auth';
import { fail } from './lib/errors';

/** Jelszó beállítása az admintól kapott linkről (belépés nélkül hívható, a link tokenje igazol). */
export const setupPassword = callable<{ token: string; password: string }, { email: string }>(async (req) => {
  const token = reqString(req.data?.token, 'token', 200);
  if (typeof req.data?.password !== 'string') fail('VALIDATION', 'Hiányzó jelszó.');
  return { email: await redeemSetupToken(token, req.data.password) };
});
