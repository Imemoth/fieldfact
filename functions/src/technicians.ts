import { ABSENCE_MAX_DAYS } from '../../shared/src/constants';
import type { WeeklyHours } from '../../shared/src/model';
import { absenceConflicts, checkAssignment } from '../../shared/src/scheduling';
import { TIME_RE } from '../../shared/src/text';
import { eachDate, formatDateTimeHu, formatRangeHu, localDateOf, timeToMinutes } from '../../shared/src/time';
import { callable, optString, reqNumber, reqString, reqStringArray, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, userActor } from './lib/events';
import { FieldValue, capacityId, col, db, msToTs, tsToMs } from './lib/firebase';
import { bookingsOf, loadAreas, loadSkillNames, toSchedTechnician } from './lib/repo';
import { jobOf } from './lib/booking';
import { newToken } from './lib/tokens';

function parseHours(v: unknown): WeeklyHours {
  if (!v || typeof v !== 'object') fail('VALIDATION', 'Hibás munkaidő.');
  const out: WeeklyHours = {};
  for (const [day, ranges] of Object.entries(v as Record<string, unknown>)) {
    if (!['1', '2', '3', '4', '5', '6', '7'].includes(day) || !Array.isArray(ranges)) fail('VALIDATION', 'Hibás munkaidő.');
    const list = (ranges as { start: string; end: string }[]).map((r) => {
      if (!TIME_RE.test(r?.start) || !TIME_RE.test(r?.end) || timeToMinutes(r.end) <= timeToMinutes(r.start)) {
        fail('VALIDATION', 'A munkaidő kezdete legyen korábbi a végénél (ÓÓ:PP).');
      }
      return { start: r.start, end: r.end };
    });
    list.sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));
    for (let i = 1; i < list.length; i++) {
      if (timeToMinutes(list[i].start) < timeToMinutes(list[i - 1].end)) fail('VALIDATION', 'Egy napon belül a munkaidő-sávok nem fedhetik egymást.');
    }
    if (list.length) out[day as keyof WeeklyHours] = list;
  }
  return out;
}

export const saveTechnicianProfile = callable<{ uid: string; areaIds: string[]; skillIds: string[]; workingHours: WeeklyHours }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'admin', 'dispatcher');
  const uid = reqString(req.data?.uid, 'uid', 128);
  const areaIds = reqStringArray(req.data.areaIds, 'területek');
  const skillIds = reqStringArray(req.data.skillIds, 'kompetenciák');
  const workingHours = parseHours(req.data.workingHours);
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const ref = col.technicians().doc(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('NOT_FOUND');
    // A jövőbeli, már lefoglalt kiszállásoknak az új profillal is meg kell felelniük (audit #8).
    const visits = (await tx.get(col.visits().where('technicianId', '==', uid).where('start', '>', msToTs(now)))).docs
      .filter((v) => v.data().status === 'scheduled');
    const areas = await loadAreas(tx);
    const skillNames = await loadSkillNames();
    const dates = [...new Set(visits.map((v) => String(v.data().localDate)))];
    const caps = new Map<string, ReturnType<typeof bookingsOf>>();
    for (const d of dates) caps.set(d, bookingsOf(await tx.get(col.capacityDays().doc(capacityId(uid, d)))));
    const tech = { ...toSchedTechnician(snap), areaIds, skillIds, workingHours };
    const broken: string[] = [];
    for (const v of visits) {
      const d = v.data();
      const chk = checkAssignment(tech, jobOf(d.snapshot), areas, tsToMs(d.start), caps.get(String(d.localDate)) ?? [], { now, excludeVisitId: v.id }, skillNames);
      if (!chk.ok) broken.push(`${d.workOrderNumber} (${formatDateTimeHu(tsToMs(d.start))}): ${chk.message}`);
    }
    if (broken.length) {
      fail('VALIDATION', `A módosítás után ${broken.length} meglévő kiszállás már nem felelne meg – előbb ütemezd át őket: ${broken.slice(0, 5).join('; ')}`);
    }
    tx.update(ref, { areaIds, skillIds, workingHours, updatedAt: FieldValue.serverTimestamp() });
    addEvent(tx, { type: 'TECHNICIAN_PROFILE_UPDATED', message: `Technikusi profil módosítva: ${snap.data()!.displayName}`, actor: userActor(actor), data: { uid } });
  });
  return { ok: true };
});

export const addAbsence = callable<{ uid: string; start: number; end: number; reason?: string }, { id: string }>(async (req) => {
  const actor = await requireUser(req, 'admin', 'dispatcher');
  const uid = reqString(req.data?.uid, 'uid', 128);
  const start = reqNumber(req.data.start, 'kezdet');
  const end = reqNumber(req.data.end, 'vég');
  const reason = optString(req.data.reason, 'ok', 200) ?? 'Távollét';
  if (end <= start) fail('VALIDATION', 'A távollét vége legyen későbbi a kezdeténél.');
  const dates = eachDate(localDateOf(start), localDateOf(end - 1));
  if (dates.length > ABSENCE_MAX_DAYS) fail('VALIDATION', `Egy távollét legfeljebb ${ABSENCE_MAX_DAYS} nap lehet.`);
  const id = newToken().slice(0, 12);
  await db.runTransaction(async (tx) => {
    const ref = col.technicians().doc(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('NOT_FOUND');
    const caps = await tx.getAll(...dates.map((d) => col.capacityDays().doc(capacityId(uid, d))));
    const conflicts = caps.flatMap((c) => absenceConflicts({ start, end }, bookingsOf(c)));
    if (conflicts.length) {
      fail('ABSENCE_CONFLICT', `A távollét ütközik ${conflicts.length} kiszállással (${conflicts.map((c) => formatRangeHu(c.start, c.end)).join('; ')}). Előbb ütemezd át őket.`);
    }
    const absences = [...(snap.data()!.absences ?? []), { id, start: msToTs(start), end: msToTs(end), reason }];
    tx.update(ref, { absences, updatedAt: FieldValue.serverTimestamp() });
    addEvent(tx, { type: 'ABSENCE_ADDED', message: `Távollét rögzítve: ${snap.data()!.displayName}, ${formatDateTimeHu(start)} – ${formatDateTimeHu(end)} (${reason})`, actor: userActor(actor), data: { uid } });
  });
  return { id };
});

export const removeAbsence = callable<{ uid: string; absenceId: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'admin', 'dispatcher');
  const uid = reqString(req.data?.uid, 'uid', 128);
  const absenceId = reqString(req.data?.absenceId, 'távollét', 64);
  await db.runTransaction(async (tx) => {
    const ref = col.technicians().doc(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('NOT_FOUND');
    const list = (snap.data()!.absences ?? []) as { id: string; start: unknown; end: unknown }[];
    const a = list.find((x) => x.id === absenceId);
    if (!a) fail('NOT_FOUND');
    tx.update(ref, { absences: list.filter((x) => x.id !== absenceId), updatedAt: FieldValue.serverTimestamp() });
    addEvent(tx, { type: 'ABSENCE_REMOVED', message: `Távollét törölve: ${snap.data()!.displayName}, ${formatDateTimeHu(tsToMs(a.start))} – ${formatDateTimeHu(tsToMs(a.end))}`, actor: userActor(actor), data: { uid } });
  });
  return { ok: true };
});
