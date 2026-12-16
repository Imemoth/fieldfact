import { describe, expect, it } from 'vitest';
import { toAppError } from './errors';

describe('toAppError', () => {
  it('a szerver domain-hibakódját magyar üzenetre fordítja', () => {
    const e = toAppError({ code: 'functions/failed-precondition', message: 'internal', details: { code: 'SLOT_TAKEN' } });
    expect(e.code).toBe('SLOT_TAKEN');
    expect(e.message).not.toMatch(/internal/i);
    expect(e.message.length).toBeGreaterThan(5);
  });

  it('hibás belépési adatokra érthető üzenetet ad', () => {
    expect(toAppError({ code: 'auth/invalid-credential' }).message).toBe('Hibás e-mail-cím vagy jelszó.');
  });

  it('elérhetetlen szervernél az emulátorra utal', () => {
    expect(toAppError({ code: 'functions/unavailable' }).message).toMatch(/emulátor/);
  });

  it('ismeretlen hibát általános üzenetté alakít, technikai részlet nélkül', () => {
    const e = toAppError(new Error('TypeError: x is undefined'));
    expect(e.code).toBe('INTERNAL');
    expect(e.message).not.toMatch(/TypeError/);
  });
});
