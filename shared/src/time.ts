import { DateTime } from 'luxon';
import { LOCALE, TIME_ZONE } from './constants';
import type { LocalDate, LocalTime } from './model';

const MINUTE = 60_000;
export const minutes = (n: number) => n * MINUTE;

export function toZoned(ms: number): DateTime {
  return DateTime.fromMillis(ms, { zone: TIME_ZONE });
}

/** Helyi (Europe/Budapest) dátum yyyy-MM-dd formában. */
export function localDateOf(ms: number): LocalDate {
  return toZoned(ms).toISODate()!;
}

/** Helyi dátum + "HH:mm" → epoch ms (Europe/Budapest, DST-helyesen). */
export function zonedMs(date: LocalDate, time: LocalTime): number {
  const [h, m] = time.split(':').map(Number);
  const dt = DateTime.fromISO(date, { zone: TIME_ZONE }).set({ hour: h, minute: m, second: 0, millisecond: 0 });
  if (!dt.isValid) throw new Error(`Érvénytelen dátum/idő: ${date} ${time}`);
  return dt.toMillis();
}

export function startOfLocalDay(date: LocalDate): number {
  return DateTime.fromISO(date, { zone: TIME_ZONE }).startOf('day').toMillis();
}

export function addDays(date: LocalDate, n: number): LocalDate {
  return DateTime.fromISO(date, { zone: TIME_ZONE }).plus({ days: n }).toISODate()!;
}

/** ISO hét napja: 1 = hétfő … 7 = vasárnap. */
export function isoWeekday(date: LocalDate): number {
  return DateTime.fromISO(date, { zone: TIME_ZONE }).weekday;
}

/** A hét hétfője (helyi dátum). */
export function startOfWeek(date: LocalDate): LocalDate {
  return DateTime.fromISO(date, { zone: TIME_ZONE }).startOf('week').toISODate()!;
}

export function eachDate(from: LocalDate, toInclusive: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  let d = from;
  while (d <= toInclusive) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export function timeToMinutes(t: LocalTime): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/** "HH:mm" helyi idő egy időpontból. */
export function localTimeOf(ms: number): LocalTime {
  return toZoned(ms).toFormat('HH:mm');
}

/** Perc a helyi nap kezdetétől (DST-napon is a falióra szerint). */
export function minuteOfLocalDay(ms: number): number {
  const z = toZoned(ms);
  return z.hour * 60 + z.minute;
}

// ---------- Magyar formázás (24 órás) ----------
export function formatDateHu(d: Date | number): string {
  return toZoned(+d).setLocale(LOCALE).toFormat('yyyy. MM. dd.');
}
export function formatTimeHu(d: Date | number): string {
  return toZoned(+d).toFormat('HH:mm');
}
export function formatDateTimeHu(d: Date | number): string {
  return `${formatDateHu(d)} ${formatTimeHu(d)}`;
}
export function formatWeekdayHu(d: Date | number | LocalDate): string {
  const z = typeof d === 'string' ? DateTime.fromISO(d, { zone: TIME_ZONE }) : toZoned(+d);
  return z.setLocale(LOCALE).toFormat('cccc');
}
export function formatLocalDateHu(date: LocalDate): string {
  return DateTime.fromISO(date, { zone: TIME_ZONE }).toFormat('yyyy. MM. dd.');
}
/** pl. "2026. 12. 18. (péntek) 10:30–11:30" */
export function formatRangeHu(start: Date | number, end: Date | number): string {
  return `${formatDateHu(start)} (${formatWeekdayHu(start)}) ${formatTimeHu(start)}–${formatTimeHu(end)}`;
}
export const WEEKDAY_NAMES_HU = ['hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat', 'vasárnap'];
