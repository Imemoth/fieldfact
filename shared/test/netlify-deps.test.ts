// A Netlify-függvények függőségei egyezzenek a Firebase Functions kódéval (docs/NETLIFY.md).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')) as { dependencies: Record<string, string> };

describe('Netlify függőségek', () => {
  it('netlify/package.json = functions/package.json futásidejű függőségei', () => {
    expect(read('../../netlify/package.json').dependencies).toEqual(read('../../functions/package.json').dependencies);
  });
});
