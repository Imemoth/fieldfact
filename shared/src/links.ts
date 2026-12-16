import { CUSTOMER_CHANGE_CUTOFF_HOURS, CUSTOMER_MAX_DAYS_AHEAD, CUSTOMER_MIN_DAYS_AHEAD, LINK_TTL_DAYS } from './constants';
import type { WorkOrderStatus } from './model';
import { addDays, localDateOf, startOfLocalDay } from './time';

export type LinkState = 'active' | 'expired' | 'revoked' | 'closed';

export function linkState(
  link: { expiresAt: number; revokedAt?: number | null },
  workOrderStatus: WorkOrderStatus,
  now: number,
): LinkState {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt <= now) return 'expired';
  if (workOrderStatus !== 'unscheduled' && workOrderStatus !== 'scheduled') return 'closed';
  return 'active';
}

export function linkExpiry(now: number): number {
  return now + LINK_TTL_DAYS * 24 * 3600_000;
}

/** Foglaláskor a link lejárata legalább a kezdésig tart (D-22). */
export function extendedExpiry(currentExpiry: number, visitStart: number): number {
  return Math.max(currentExpiry, visitStart);
}

/** Ügyfél foglalási ablaka: holnaptól 21 napig (D-08). */
export function customerBookingWindow(now: number): { earliest: number; latest: number; fromDate: string; toDate: string } {
  const today = localDateOf(now);
  const fromDate = addDays(today, CUSTOMER_MIN_DAYS_AHEAD);
  const toDate = addDays(today, CUSTOMER_MAX_DAYS_AHEAD);
  // Legkorábban holnap, és legalább 24 órával később: így az ügyfél a saját foglalását még módosíthatja (audit #5).
  const earliest = Math.max(startOfLocalDay(fromDate), now + CUSTOMER_CHANGE_CUTOFF_HOURS * 3600_000 + 60_000);
  return { earliest, latest: startOfLocalDay(addDays(toDate, 1)), fromDate, toDate };
}

/** Ügyfél módosíthat-e még (kezdés előtt 24 órán túl). */
export function customerCanChange(visitStart: number, now: number): boolean {
  return visitStart - now > CUSTOMER_CHANGE_CUTOFF_HOURS * 3600_000;
}
