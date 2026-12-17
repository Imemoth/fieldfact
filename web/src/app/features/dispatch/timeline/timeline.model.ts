/**
 * Napi idővonal geometriája (V1.1 S3–S5, docs/V1.1-PLAN.md 2. fejezet).
 * Tiszta függvények: a vízszintes és a függőleges nézet ugyanezt használja, csak a tengely más.
 * A pozíció az ablak kezdete óta ELTELT idő (nem a helyi perc), így a 23 és 25 órás DST-nap is pontos.
 */
import { SLOT_STEP_MINUTES, formatTimeHu, localDateOf, minuteOfLocalDay, workingIntervals, zonedMs, type LocalDate, type WeeklyHours } from '@shared';

export type Axis = 'horizontal' | 'vertical';

/** 30 perc egysége pixelben (megbízás: a kártya pontosan időarányos). */
export const UNIT_PX: Record<Axis, number> = { horizontal: 48, vertical: 36 };
/** Sűrűség: sormagasság (vízszintes) / oszlopszélesség (függőleges). Az időléptéket NEM változtatja. */
export const CROSS_PX: Record<Axis, Record<'compact' | 'normal' | 'detailed', number>> = {
  horizontal: { compact: 56, normal: 80, detailed: 108 },
  vertical: { compact: 140, normal: 180, detailed: 240 },
};

export const DEFAULT_WINDOW = { startHour: 7, endHour: 19 };

const pad = (n: number) => String(n).padStart(2, '0');
const hourTime = (h: number) => `${pad(h)}:00`;

export class TimeScale {
  readonly startMs: number;
  readonly endMs: number;
  readonly pxPerMin: number;

  constructor(
    readonly date: LocalDate,
    readonly startHour: number,
    readonly endHour: number,
    axis: Axis,
  ) {
    this.startMs = zonedMs(date, hourTime(startHour));
    // 24 óra = következő nap 00:00
    this.endMs = endHour >= 24 ? zonedMs(nextDate(date), '00:00') : zonedMs(date, hourTime(endHour));
    this.pxPerMin = UNIT_PX[axis] / SLOT_STEP_MINUTES;
  }

  get totalMinutes(): number {
    return (this.endMs - this.startMs) / 60_000;
  }
  get totalPx(): number {
    return this.totalMinutes * this.pxPerMin;
  }
  /** Epoch ms → px az ablak elejétől (az ablakra vágva). */
  pos(ms: number): number {
    const clamped = Math.min(Math.max(ms, this.startMs), this.endMs);
    return ((clamped - this.startMs) / 60_000) * this.pxPerMin;
  }
  size(startMs: number, endMs: number): number {
    return this.pos(endMs) - this.pos(startMs);
  }
  /** px → a legközelebbi korábbi 30 perces rácspont (epoch ms), az ablakon belül. */
  snap(px: number): number {
    const min = Math.floor(px / this.pxPerMin / SLOT_STEP_MINUTES) * SLOT_STEP_MINUTES;
    const clamped = Math.min(Math.max(min, 0), this.totalMinutes - SLOT_STEP_MINUTES);
    return this.startMs + clamped * 60_000;
  }
  /** Félórás osztások; az egész órák felirattal. Feliratok a valós időpontból (DST-helyes). */
  ticks(): { px: number; label: string | null; major: boolean }[] {
    const out: { px: number; label: string | null; major: boolean }[] = [];
    for (let ms = this.startMs; ms < this.endMs; ms += SLOT_STEP_MINUTES * 60_000) {
      const major = minuteOfLocalDay(ms) % 60 === 0;
      out.push({ px: this.pos(ms), label: major ? formatTimeHu(ms) : null, major });
    }
    return out;
  }
  contains(ms: number): boolean {
    return ms >= this.startMs && ms <= this.endMs;
  }
}

function nextDate(date: LocalDate): LocalDate {
  return localDateOf(zonedMs(date, '12:00') + 24 * 3600_000);
}

export interface WindowInput {
  hours: WeeklyHours[];
  intervals: { start: number; end: number }[];
}

/**
 * Az ablak 07–19, kibővítve minden betöltött technikus aznapi munkaidejére, a kiszállásokra
 * (pufferrel együtt) és a távollétekre – egész órára kerekítve, 0–24 között (S4).
 */
export function computeWindow(date: LocalDate, hours: WeeklyHours[], items: { start: number; end: number }[]): { startHour: number; endHour: number } {
  let start = DEFAULT_WINDOW.startHour * 60;
  let end = DEFAULT_WINDOW.endHour * 60;
  const dayStart = zonedMs(date, '00:00');
  const dayEnd = zonedMs(nextDate(date), '00:00');
  const consider = (s: number, e: number) => {
    const cs = Math.max(s, dayStart);
    const ce = Math.min(e, dayEnd);
    if (ce <= cs) return;
    start = Math.min(start, minuteOfLocalDay(cs));
    end = Math.max(end, ce >= dayEnd ? 24 * 60 : minuteOfLocalDay(ce));
  };
  for (const h of hours) for (const iv of workingIntervals(h, date)) consider(iv.start, iv.end);
  for (const it of items) consider(it.start, it.end);
  return { startHour: Math.floor(start / 60), endHour: Math.min(24, Math.ceil(end / 60)) };
}

/** Munkaidőn kívüli sávok az ablakon belül (epoch ms párok). */
export function offHours(hours: WeeklyHours, scale: TimeScale): { start: number; end: number }[] {
  const ivs = workingIntervals(hours, scale.date).sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  let cursor = scale.startMs;
  for (const iv of ivs) {
    if (iv.start > cursor) out.push({ start: cursor, end: Math.min(iv.start, scale.endMs) });
    cursor = Math.max(cursor, iv.end);
  }
  if (cursor < scale.endMs) out.push({ start: cursor, end: scale.endMs });
  return out.filter((o) => o.end > o.start);
}

/** Kártya tartalmi mérete az időtartamból (S5): xs < 30 perc, sm < 60 perc. */
export function sizeClass(durationMin: number): 'xs' | 'sm' | 'md' {
  return durationMin < 30 ? 'xs' : durationMin < 60 ? 'sm' : 'md';
}
