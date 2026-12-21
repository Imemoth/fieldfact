/** A felület listáinak indexfrissítése (lib/listIndex.ts): a kliens ezután a szilánk-dokumentumokat olvassa. */
import { callable, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { refreshIndex, type IndexKind, type RefreshResult } from './lib/listIndex';

const KINDS: IndexKind[] = ['workOrders', 'sites', 'customers', 'technicians'];

export const refreshLists = callable<{ kinds?: string[]; force?: boolean }, { results: RefreshResult[] }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher', 'viewer', 'admin');
  // Saját módosítás után (pl. kiosztás) a 30 mp-es korlát nélkül: a lista azonnal frissüljön.
  const force = req.data?.force === true && (actor.roles.includes('dispatcher') || actor.roles.includes('admin'));
  const asked = Array.isArray(req.data?.kinds) && req.data.kinds.length ? req.data.kinds : KINDS;
  if (!asked.every((k): k is IndexKind => (KINDS as string[]).includes(String(k)))) fail('VALIDATION', 'Ismeretlen lista.');
  const results: RefreshResult[] = [];
  for (const k of [...new Set(asked)] as IndexKind[]) results.push(await refreshIndex(k, { force }));
  return { results };
});
