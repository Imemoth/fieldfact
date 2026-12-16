import { describe, expect, it } from 'vitest';
import { canPerform, homeRouteFor, nextWorkOrderStatus } from '../src/status';
import { customerBookingWindow, customerCanChange, extendedExpiry, linkExpiry, linkState } from '../src/links';
import { formatDateHu, formatDateTimeHu, formatRangeHu, zonedMs } from '../src/time';
import { matchesSearch, normalizeSearch } from '../src/text';
import { errorMessage } from '../src/errors';

describe('Munkalap-állapotgép', () => {
  it('megengedett átmenetek', () => {
    expect(nextWorkOrderStatus('unscheduled', 'schedule')).toBe('scheduled');
    expect(nextWorkOrderStatus('scheduled', 'cancelVisit')).toBe('unscheduled');
    expect(nextWorkOrderStatus('scheduled', 'start')).toBe('in_progress');
    expect(nextWorkOrderStatus('in_progress', 'completeDone')).toBe('completed');
    expect(nextWorkOrderStatus('in_progress', 'completeFollowup')).toBe('unscheduled');
  });
  it('tiltott átmenetek', () => {
    expect(canPerform('in_progress', 'cancelVisit')).toBe(false);
    expect(canPerform('in_progress', 'reschedule')).toBe(false);
    expect(canPerform('completed', 'schedule')).toBe(false);
    expect(canPerform('scheduled', 'schedule')).toBe(false);
    expect(canPerform('unscheduled', 'start')).toBe(false);
    expect(canPerform('scheduled', 'cancelWorkOrder')).toBe(false);
  });
  it('kezdőoldal szerepkör szerint', () => {
    expect(homeRouteFor(['technician', 'dispatcher'])).toBe('/szervezes');
    expect(homeRouteFor(['technician'])).toBe('/feladataim');
    expect(homeRouteFor(['admin'])).toBe('/admin/munkatarsak');
  });
});

describe('Ügyféllink szabályai', () => {
  const now = zonedMs('2027-03-01', '12:00');
  it('állapotok', () => {
    expect(linkState({ expiresAt: now + 1000 }, 'unscheduled', now)).toBe('active');
    expect(linkState({ expiresAt: now - 1 }, 'unscheduled', now)).toBe('expired');
    expect(linkState({ expiresAt: now + 1000, revokedAt: now - 5 }, 'scheduled', now)).toBe('revoked');
    expect(linkState({ expiresAt: now + 1000 }, 'completed', now)).toBe('closed');
  });
  it('7 napos lejárat, foglaláskor meghosszabbodik', () => {
    expect(linkExpiry(now) - now).toBe(7 * 24 * 3600_000);
    expect(extendedExpiry(now + 10, now + 1000)).toBe(now + 1000);
    expect(extendedExpiry(now + 1000, now + 10)).toBe(now + 1000);
  });
  it('foglalási ablak holnaptól 21 napig', () => {
    const w = customerBookingWindow(now);
    expect(w.fromDate).toBe('2027-03-02');
    expect(w.toDate).toBe('2027-03-22');
    expect(w.earliest).toBeGreaterThanOrEqual(zonedMs('2027-03-02', '00:00'));
    expect(customerCanChange(w.earliest, now)).toBe(true); // a legkorábbi foglalható időpont is módosítható marad
  });
  it('24 órán belül nem módosítható', () => {
    expect(customerCanChange(now + 25 * 3600_000, now)).toBe(true);
    expect(customerCanChange(now + 23 * 3600_000, now)).toBe(false);
  });
});

describe('Magyar formázás és keresés', () => {
  it('24 órás magyar dátum Europe/Budapest szerint', () => {
    const ms = Date.UTC(2027, 6, 1, 13, 5); // nyár: UTC+2
    expect(formatDateHu(ms)).toBe('2027. 07. 01.');
    expect(formatDateTimeHu(ms)).toBe('2027. 07. 01. 15:05');
    expect(formatRangeHu(ms, ms + 3600_000)).toBe('2027. 07. 01. (csütörtök) 15:05–16:05');
  });
  it('ékezetfüggetlen keresés', () => {
    expect(normalizeSearch('  Példa ÜZLETLÁNC  ')).toBe('pelda uzletlanc');
    expect(matchesSearch('Példa Üzletlánc – Pécs, Rákóczi út', 'pecs rakoczi')).toBe(true);
    expect(matchesSearch('Példa Üzletlánc', 'győr')).toBe(false);
  });
  it('hibakód → magyar üzenet', () => {
    expect(errorMessage('SLOT_TAKEN')).toContain('közben lefoglalták');
    expect(errorMessage('valami')).toContain('Váratlan hiba');
  });
});
