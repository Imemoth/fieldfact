// Éles build előtti ellenőrzés: ki vannak-e töltve az éles környezet értékei (docs/NETLIFY.md).
import { readFileSync } from 'node:fs';
const file = new URL('../web/src/environments/environment.live.ts', import.meta.url);
const text = readFileSync(file, 'utf8');
if (text.includes('CSERÉLD')) {
  console.error('Hiba: a web/src/environments/environment.live.ts még tartalmaz „CSERÉLD” helyőrzőt. Töltsd ki a Firebase webes konfigurációt és a Netlify címét (docs/NETLIFY.md, 3. lépés).');
  process.exit(1);
}
console.log('environment.live.ts rendben.');
