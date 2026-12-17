/**
 * Napi terheltség a munkaszervezői naptár technikusfejlécéhez (V1.1 S10).
 * x = a nem lemondott kiszállások munkaideje (utazási puffer nélkül),
 * y = a munkaidő perce az adott helyi napon, a távollétekkel csökkentve.
 */
import type { LocalDate, WeeklyHours } from './model';
import { workingIntervals } from './scheduling';
import { localDateOf } from './time';

export interface LoadVisit {
  start: number;
  end: number;
  status: string;
}

export interface DayLoad {
  bookedMinutes: number;
  workMinutes: number;
}



export function dayLoad(
  hours: WeeklyHours,
  absences: { start: number; end: number }[],
  date: LocalDate,
  visits: LoadVisit[],
): DayLoad {
  const intervals = workingIntervals(hours, date);
  let workMs = 0;
  for (const iv of intervals) {
    let len = iv.end - iv.start;
    // A távollétek egymást átfedhetik: az intervallumot darabolva vonjuk le, hogy ne számoljunk kétszer.
    const cuts = absences
      .map((a) => [Math.max(a.start, iv.start), Math.min(a.end, iv.end)] as const)
      .filter(([s, e]) => e > s)
      .sort((x, y) => x[0] - y[0]);
    let cursor = iv.start;
    for (const [s, e] of cuts) {
      const from = Math.max(s, cursor);
      if (e > from) {
        len -= e - from;
        cursor = e;
      }
    }
    workMs += Math.max(0, len);
  }
  const booked = visits
    .filter((v) => v.status !== 'cancelled' && localDateOf(v.start) === date)
    .reduce((sum, v) => sum + (v.end - v.start), 0);

  return { bookedMinutes: Math.round(booked / 60_000), workMinutes: Math.round(workMs / 60_000) };
}

/** „x / y óra” – egész vagy fél órára kerekítve, magyar tizedesvesszővel. */
export function formatLoadHu(l: DayLoad): string {
  const h = (m: number) => {
    const v = Math.round((m / 60) * 2) / 2;
    return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',');
  };
  return `${h(l.bookedMinutes)} / ${h(l.workMinutes)} óra`;
}
