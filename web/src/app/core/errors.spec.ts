import { describe, expect, it } from 'vitest';
import { toAppError } from './errors';

describe('toAppError', () => {
  it('a szerver domain-hibakódját magyar üzenetre fordítja', () => {
    const e = toAppError({ code: 'failed-precondition', message: 'internal', details: { code: 'SLOT_TAKEN' } });
    expect(e.code).toBe('SLOT_TAKEN');
    expect(e.message).not.toMatch(/internal/i);
    expect(e.message.length).toBeGreaterThan(5);
  });

  it('hibás belépési adatokra érthető üzenetet ad', () => {
    expect(toAppError({ code: 'invalid_credentials' }).message).toBe('Hibás e-mail-cím vagy jelszó.');
  });

  it('elérhetetlen szervernél a helyi környezetre utal', () => {
    expect(toAppError({ code: 'unavailable' }).message).toMatch(/helyi Supabase/);
    expect(toAppError(new TypeError('Failed to fetch')).code).toBe('UNAVAILABLE');
  });

  it('az adatbázis jogosultsági hibáját magyarul mondja', () => {
    expect(toAppError({ code: '42501', message: 'new row violates row-level security policy' }).code).toBe('PERMISSION_DENIED');
  });

  it('ismeretlen hibát általános üzenetté alakít, technikai részlet nélkül', () => {
    const e = toAppError(new Error('TypeError: x is undefined'));
    expect(e.code).toBe('INTERNAL');
    expect(e.message).not.toMatch(/TypeError/);
  });
});
