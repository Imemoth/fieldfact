/**
 * Telepítő-párosítás MiniCRM felhasználó ↔ FieldFact technikus (docs/MINICRM-SYNC.md, 4. fejezet).
 * Bemenet: pontosvesszős CSV (minicrmUserId;nev;email;...), a projektfájlok közt átadott lista.
 * Alapból csak javaslatot ír ki; `--apply` esetén a párosítatlan technikusokra beírja az azonosítót.
 *   npm run minicrm:pairing -- <fájl.csv> [--apply]
 * A CSV személyes adatot tartalmaz: nem kerül verziókezelésbe.
 */
import { readFileSync } from 'node:fs';
import { suggestPairing, type PairingRow } from '../shared/src/minicrm';
import { closePool, db } from './admin-env';

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error('Használat: npm run minicrm:pairing -- <fájl.csv> [--apply]');
  process.exit(2);
}
const apply = flags.includes('--apply');
const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const head = lines[0].split(';');
const idx = (k: string) => head.indexOf(k);
const rows: PairingRow[] = lines.slice(1).map((l) => {
  const c = l.split(';');
  return { minicrmUserId: c[idx('minicrmUserId')].trim(), name: c[idx('nev')].trim(), email: (c[idx('email')] ?? '').trim() };
});

const techs = await db.collection('technicians').get();
const users = new Map((await db.collection('users').get()).docs.map((d) => [d.id, d.data()]));
const list = techs.docs.map((d) => ({ id: d.id, displayName: String(d.data().displayName ?? ''), email: String(users.get(d.id)?.email ?? ''), current: String(d.data().minicrmUserId ?? '') }));
const taken = new Set(list.map((t) => t.current).filter(Boolean));
let applied = 0;
for (const s of suggestPairing(rows, list)) {
  const t = list.find((x) => x.id === s.technicianId);
  const label = t ? `${t.displayName} (${s.by === 'email' ? 'e-mail' : 'név'} alapján)` : '– nincs FieldFact technikus –';
  let note = '';
  if (t && t.current === s.row.minicrmUserId) note = 'már párosítva';
  else if (t && t.current) note = `ütközik: a technikushoz már #${t.current} tartozik`;
  else if (t && taken.has(s.row.minicrmUserId)) note = 'ütközik: ez a MiniCRM felhasználó már másé';
  else if (t && apply) {
    await db.collection('technicians').doc(t.id).update({ minicrmUserId: s.row.minicrmUserId });
    taken.add(s.row.minicrmUserId);
    applied++;
    note = 'BEÍRVA';
  }
  console.log(`#${s.row.minicrmUserId}\t${s.row.name}\t→ ${label}${note ? `\t[${note}]` : ''}`);
}
console.log(apply ? `\n${applied} párosítás beírva.` : '\nCsak javaslat (beíráshoz: --apply).');
await closePool();
