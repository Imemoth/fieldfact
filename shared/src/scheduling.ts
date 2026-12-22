/**
 * Foglalási és kapacitásszabályok (docs/WORKFLOWS.md 5. fejezet).
 * Tiszta függvények: a kézi kiosztás, az automatikus ajánlás és az ügyféllink
 * ugyanezeket hívja, a szerver a mentéskor tranzakcióban ismét lefuttatja.
 * Minden időpont epoch ms; a napi bontás Europe/Budapest szerint történik.
 */
import { SLOT_STEP_MINUTES } from './constants';
import type { LocalDate, WeeklyHours } from './model';
import { compareHu } from './text';
import {
  eachDate,
  formatTimeHu,
  isoWeekday,
  localDateOf,
  minuteOfLocalDay,
  minutes,
  timeToMinutes,
  zonedMs,
} from './time';

export interface SchedTechnician {
  id: string;
  displayName: string;
  active: boolean;
  isTechnician: boolean;
  areaIds: string[];
  skillIds: string[];
  workingHours: WeeklyHours;
  absences: { start: number; end: number }[];
}
export interface SchedArea {
  id: string;
  name: string;
  postalCodes: string[];
}
export interface JobSpec {
  postalCode: string;
  durationMinutes: number;
  travelBufferMinutes: number;
  requiredSkillIds: string[];
}
/** Egy foglalás a technikus napi kapacitásában. */
export interface Booking {
  visitId: string;
  start: number;
  end: number;
  bufferMinutes: number;
}
export type BookingLookup = (technicianId: string, date: LocalDate) => Booking[];

export type IneligibilityCode = 'NOT_TECHNICIAN' | 'INACTIVE' | 'NOT_ELIGIBLE_AREA' | 'NOT_ELIGIBLE_SKILL';
export interface IneligibilityReason {
  code: IneligibilityCode;
  missingSkillIds?: string[];
}
export interface EligibilityResult {
  eligible: boolean;
  reasons: IneligibilityReason[];
}

/** Illetékesség + kompetencia (WORKFLOWS 5. / 1–3. szabály). */
export function checkEligibility(tech: SchedTechnician, job: JobSpec, areas: SchedArea[]): EligibilityResult {
  const reasons: IneligibilityReason[] = [];
  if (!tech.isTechnician) reasons.push({ code: 'NOT_TECHNICIAN' });
  if (!tech.active) reasons.push({ code: 'INACTIVE' });
  if (!coversPostalCode(tech, job.postalCode, areas)) reasons.push({ code: 'NOT_ELIGIBLE_AREA' });
  const missing = job.requiredSkillIds.filter((s) => !tech.skillIds.includes(s));
  if (missing.length) reasons.push({ code: 'NOT_ELIGIBLE_SKILL', missingSkillIds: missing });
  return { eligible: reasons.length === 0, reasons };
}

export function coversPostalCode(tech: Pick<SchedTechnician, 'areaIds'>, postalCode: string, areas: SchedArea[]): boolean {
  return areas.some((a) => tech.areaIds.includes(a.id) && a.postalCodes.includes(postalCode));
}

export type SlotFailureCode = 'IN_PAST' | 'OFF_GRID' | 'OUT_OF_RANGE' | 'OUTSIDE_WORKING_HOURS' | 'ABSENCE' | 'CONFLICT';
export type SlotCheck = { ok: true } | { ok: false; code: SlotFailureCode; conflict?: Booking };

export interface SlotOptions {
  now: number;
  /** Átütemezésnél a saját kiszállás nem ütközik önmagával. */
  excludeVisitId?: string;
  /** Legkorábbi megengedett kezdés (pl. ügyfélnél holnap 00:00). */
  earliest?: number;
  /** A kezdésnek ennél korábbinak kell lennie. */
  latest?: number;
  /** Ha true, a távollétet nem vizsgálja (csak indoklás-diagnosztikához). */
  ignoreAbsences?: boolean;
  /** Ha true, a foglalásokat nem vizsgálja (csak indoklás-diagnosztikához). */
  ignoreBookings?: boolean;
}

/** Két munka közti minimális szabad idő: max(b1, b2) perc (D-04). */
export function requiredGapMs(b1: number, b2: number): number {
  return minutes(Math.max(b1, b2));
}

/** Érvényes-e a `start` kezdés a technikusnak (WORKFLOWS 5. / 4–8. szabály). */
export function checkSlot(tech: SchedTechnician, job: JobSpec, start: number, dayBookings: Booking[], opts: SlotOptions): SlotCheck {
  const end = start + minutes(job.durationMinutes);
  const b = minutes(job.travelBufferMinutes);
  if (start <= opts.now) return { ok: false, code: 'IN_PAST' };
  if (minuteOfLocalDay(start) % SLOT_STEP_MINUTES !== 0) return { ok: false, code: 'OFF_GRID' };
  if ((opts.earliest !== undefined && start < opts.earliest) || (opts.latest !== undefined && start >= opts.latest)) {
    return { ok: false, code: 'OUT_OF_RANGE' };
  }
  const windowStart = start - b;
  const windowEnd = end + b;
  const date = localDateOf(start);
  const intervals = workingIntervals(tech.workingHours, date);
  if (!intervals.some((iv) => windowStart >= iv.start && windowEnd <= iv.end)) {
    return { ok: false, code: 'OUTSIDE_WORKING_HOURS' };
  }
  if (!opts.ignoreAbsences && tech.absences.some((a) => a.start < windowEnd && a.end > windowStart)) {
    return { ok: false, code: 'ABSENCE' };
  }
  if (!opts.ignoreBookings) {
    for (const e of dayBookings) {
      if (e.visitId === opts.excludeVisitId) continue;
      const gap = requiredGapMs(job.travelBufferMinutes, e.bufferMinutes);
      const fitsBefore = end + gap <= e.start;
      const fitsAfter = e.end + gap <= start;
      if (!fitsBefore && !fitsAfter) return { ok: false, code: 'CONFLICT', conflict: e };
    }
  }
  return { ok: true };
}

/** A technikus munkaidő-intervallumai egy helyi napon, epoch ms-ben. */
export function workingIntervals(hours: WeeklyHours, date: LocalDate): { start: number; end: number }[] {
  const key = String(isoWeekday(date)) as keyof WeeklyHours;
  return (hours[key] ?? [])
    .filter((r) => timeToMinutes(r.end) > timeToMinutes(r.start))
    .map((r) => ({ start: zonedMs(date, r.start), end: zonedMs(date, r.end) }));
}

/** Egy nap összes érvényes kezdési időpontja egy technikusra. */
export function daySlots(tech: SchedTechnician, job: JobSpec, date: LocalDate, dayBookings: Booking[], opts: SlotOptions): number[] {
  const out: number[] = [];
  const key = String(isoWeekday(date)) as keyof WeeklyHours;
  for (const r of tech.workingHours[key] ?? []) {
    const from = timeToMinutes(r.start) + job.travelBufferMinutes;
    const to = timeToMinutes(r.end) - job.travelBufferMinutes - job.durationMinutes;
    const first = Math.ceil(from / SLOT_STEP_MINUTES) * SLOT_STEP_MINUTES;
    for (let m = first; m <= to; m += SLOT_STEP_MINUTES) {
      const hhmm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const start = zonedMs(date, hhmm);
      if (checkSlot(tech, job, start, dayBookings, opts).ok) out.push(start);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

export function bookedMinutes(dayBookings: Booking[], excludeVisitId?: string): number {
  return dayBookings
    .filter((b) => b.visitId !== excludeVisitId)
    .reduce((sum, b) => sum + Math.round((b.end - b.start) / 60_000), 0);
}

export interface Candidate {
  id: string;
  displayName: string;
  bookedMinutes: number;
}
/** Determinisztikus választás (D-06): legkisebb aznapi terhelés → név (hu) → azonosító. */
export function pickTechnician<T extends Candidate>(candidates: T[]): T | undefined {
  return [...candidates].sort(
    (a, b) => a.bookedMinutes - b.bookedMinutes || compareHu(a.displayName, b.displayName) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0];
}

export interface SuggestedSlot {
  start: number;
  end: number;
  technicianId: string;
  technicianName: string;
}
export interface SuggestInput {
  technicians: SchedTechnician[];
  areas: SchedArea[];
  job: JobSpec;
  fromDate: LocalDate;
  toDate: LocalDate;
  bookingsFor: BookingLookup;
  options: SlotOptions;
  limit?: number;
  technicianId?: string;
  skillNames?: Record<string, string>;
}
export interface SuggestResult {
  slots: SuggestedSlot[];
  eligibleTechnicianIds: string[];
  /** Magyar nyelvű indoklás, ha nincs egyetlen időpont sem. */
  explanation: string[];
}

/** Automatikus időpontajánlás (időrendben, időpontonként egy választott technikus). */
export function suggestSlots(input: SuggestInput): SuggestResult {
  const pool = input.technicians.filter((t) => !input.technicianId || t.id === input.technicianId);
  const eligible = pool.filter((t) => checkEligibility(t, input.job, input.areas).eligible);
  const slots: SuggestedSlot[] = [];
  const limit = input.limit ?? Number.POSITIVE_INFINITY;
  for (const date of eachDate(input.fromDate, input.toDate)) {
    const byStart = new Map<number, Candidate[]>();
    for (const t of eligible) {
      const bookings = input.bookingsFor(t.id, date);
      const load = bookedMinutes(bookings, input.options.excludeVisitId);
      for (const s of daySlots(t, input.job, date, bookings, input.options)) {
        const list = byStart.get(s) ?? [];
        list.push({ id: t.id, displayName: t.displayName, bookedMinutes: load });
        byStart.set(s, list);
      }
    }
    for (const start of [...byStart.keys()].sort((a, b) => a - b)) {
      const chosen = pickTechnician(byStart.get(start)!)!;
      slots.push({ start, end: start + minutes(input.job.durationMinutes), technicianId: chosen.id, technicianName: chosen.displayName });
      if (slots.length >= limit) break;
    }
    if (slots.length >= limit) break;
  }
  const explanation = slots.length ? [] : explainNoSlots(input, pool, eligible);
  return { slots, eligibleTechnicianIds: eligible.map((t) => t.id), explanation };
}

function explainNoSlots(input: SuggestInput, pool: SchedTechnician[], eligible: SchedTechnician[]): string[] {
  const { job, areas } = input;
  const names = (ids: string[]) => ids.map((id) => input.skillNames?.[id] ?? id).join(', ');
  const active = pool.filter((t) => t.isTechnician && t.active);
  if (!active.length) return ['Nincs aktív technikus a kiválasztott körben.'];
  const inArea = active.filter((t) => coversPostalCode(t, job.postalCode, areas));
  if (!inArea.length) {
    if (!job.postalCode) return ['A helyszín címéből hiányzik az irányítószám, ezért nem tudható, melyik területhez tartozik. Kézi kiosztással így is beosztható.'];
    const covering = areas.filter((a) => a.postalCodes.includes(job.postalCode));
    if (!covering.length) return [`A(z) ${job.postalCode} irányítószám egyik területhez sincs felvéve (Rendszerbeállítások → Területek).`];
    return [`Nincs illetékes technikus a(z) ${job.postalCode} irányítószámra (terület: ${covering.map((a) => a.name).join(', ')}).`];
  }
  const out: string[] = [];
  if (!eligible.length) {
    out.push('Az illetékes technikusok közül senki nem rendelkezik az összes szükséges kompetenciával:');
    for (const t of inArea) {
      const missing = job.requiredSkillIds.filter((s) => !t.skillIds.includes(s));
      out.push(`${t.displayName}: hiányzik – ${names(missing)}`);
    }
    return out;
  }
  const windowMin = job.durationMinutes + 2 * job.travelBufferMinutes;
  out.push(
    `Van alkalmas technikus, de a vizsgált időszakban (${input.fromDate} – ${input.toDate}) nincs ${job.durationMinutes} perces munkára (utazással együtt ${windowMin} perc) elegendő szabad idősávja.`,
  );
  for (const t of eligible) {
    let noHours = 0;
    let tooShort = 0;
    let absent = 0;
    let booked = 0;
    let outOfRange = 0;
    for (const date of eachDate(input.fromDate, input.toDate)) {
      const bookings = input.bookingsFor(t.id, date);
      if (!workingIntervals(t.workingHours, date).length) {
        noHours++;
        continue;
      }
      const free = { ...input.options, ignoreAbsences: true, ignoreBookings: true };
      if (!daySlots(t, job, date, bookings, free).length) {
        const loose = { ...free, now: Number.NEGATIVE_INFINITY, earliest: undefined, latest: undefined };
        if (daySlots(t, job, date, bookings, loose).length) outOfRange++;
        else tooShort++;
        continue;
      }
      if (!daySlots(t, job, date, bookings, { ...input.options, ignoreBookings: true }).length) {
        absent++;
        continue;
      }
      booked++;
    }
    const parts: string[] = [];
    if (booked) parts.push(`${booked} nap foglalt`);
    if (absent) parts.push(`${absent} nap távollét`);
    if (noHours) parts.push(`${noHours} nap nincs munkaidő`);
    if (tooShort) parts.push(`${tooShort} nap a munkaidő túl rövid`);
    if (outOfRange) parts.push(`${outOfRange} nap már nem foglalható (múlt / foglalási ablakon kívül)`);
    out.push(`${t.displayName}: ${parts.join(', ') || 'nincs szabad idősáv'}.`);
  }
  return out;
}

export interface AssignmentCheck {
  ok: boolean;
  code?: IneligibilityCode | SlotFailureCode;
  message?: string;
  missingSkillIds?: string[];
  conflict?: Booking;
}

/** Kézi kiosztás ellenőrzése: illetékesség, kompetencia, majd időpont (ugyanaz a szabály). */
export function checkAssignment(
  tech: SchedTechnician,
  job: JobSpec,
  areas: SchedArea[],
  start: number,
  dayBookings: Booking[],
  opts: SlotOptions,
  skillNames?: Record<string, string>,
): AssignmentCheck {
  const el = checkEligibility(tech, job, areas);
  if (!el.eligible) {
    const r = el.reasons[0];
    return { ok: false, code: r.code, missingSkillIds: r.missingSkillIds, message: describeIneligibility(r, job, skillNames) };
  }
  const s = checkSlot(tech, job, start, dayBookings, opts);
  if (!s.ok) return { ok: false, code: s.code, conflict: s.conflict, message: describeSlotFailure(s.code, s.conflict) };
  return { ok: true };
}

export function describeIneligibility(r: IneligibilityReason, job: JobSpec, skillNames?: Record<string, string>): string {
  switch (r.code) {
    case 'NOT_TECHNICIAN':
      return 'Nem technikus.';
    case 'INACTIVE':
      return 'Nem aktív.';
    case 'NOT_ELIGIBLE_AREA':
      return `Nem illetékes: ${job.postalCode}`;
    case 'NOT_ELIGIBLE_SKILL':
      return `Hiányzó kompetencia: ${(r.missingSkillIds ?? []).map((id) => skillNames?.[id] ?? id).join(', ')}`;
  }
}

export function describeSlotFailure(code: SlotFailureCode, conflict?: Booking): string {
  switch (code) {
    case 'IN_PAST':
      return 'Múltbeli időpontra nem lehet foglalni.';
    case 'OFF_GRID':
      return 'Az időpont csak egész vagy fél órára eshet.';
    case 'OUT_OF_RANGE':
      return 'Ez az időpont a foglalható időszakon kívül esik.';
    case 'OUTSIDE_WORKING_HOURS':
      return 'Az időpont (utazással együtt) kívül esik a technikus munkaidején.';
    case 'ABSENCE':
      return 'A technikus ebben az időszakban távol van.';
    case 'CONFLICT':
      return conflict
        ? `Ütközik egy másik kiszállással (${formatTimeHu(conflict.start)}–${formatTimeHu(conflict.end)}), az utazási időt is figyelembe véve.`
        : 'Ütközik egy másik kiszállással.';
  }
}

/** Mely foglalások ütköznek egy tervezett távolléttel (DOMAIN 3.5). */
export function absenceConflicts(absence: { start: number; end: number }, bookings: Booking[]): Booking[] {
  return bookings.filter((b) => b.start - minutes(b.bufferMinutes) < absence.end && b.end + minutes(b.bufferMinutes) > absence.start);
}

/** Megjelenítéshez: egy kiszállás ütközése ugyanannak a technikusnak egy másik kiszállásával. */
export interface VisitConflict {
  /** overlap: az időpontok fedik egymást; travel: nem fedik, de az utazási idő nem fér közéjük. */
  kind: 'overlap' | 'travel';
  withIds: string[];
}
export interface ConflictCandidate {
  id: string;
  technicianId: string;
  start: number | Date;
  end: number | Date;
  status: string;
  travelBufferMinutes?: number;
}
/**
 * Ütköző kiszállások (pl. tudatos, megerősített kézi kiosztás után). A visszavont és a lezárt
 * kiszállások nem számítanak. Az eredmény: kiszállás-azonosító → ütközés.
 */
export function visitConflicts(visits: ConflictCandidate[]): Map<string, VisitConflict> {
  const active = visits.filter((v) => v.status !== 'cancelled' && v.status !== 'completed');
  const byTech = new Map<string, ConflictCandidate[]>();
  for (const v of active) byTech.set(v.technicianId, [...(byTech.get(v.technicianId) ?? []), v]);
  const out = new Map<string, VisitConflict>();
  const add = (id: string, other: string, kind: VisitConflict['kind']) => {
    const c = out.get(id) ?? { kind, withIds: [] };
    if (kind === 'overlap') c.kind = 'overlap';
    if (!c.withIds.includes(other)) c.withIds.push(other);
    out.set(id, c);
  };
  for (const list of byTech.values()) {
    const sorted = [...list].sort((a, b) => +a.start - +b.start);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        const gap = requiredGapMs(a.travelBufferMinutes ?? 0, b.travelBufferMinutes ?? 0);
        if (+b.start >= +a.end + gap) continue;
        const kind = +b.start < +a.end ? 'overlap' : 'travel';
        add(a.id, b.id, kind);
        add(b.id, a.id, kind);
      }
    }
  }
  return out;
}

export function describeVisitConflict(c: VisitConflict): string {
  return c.kind === 'overlap' ? 'Időpontütközés: egy másik kiszállással fedi egymást.' : 'Ütközés: a két kiszállás között nem fér bele az utazási idő.';
}
