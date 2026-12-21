import { SUGGESTION_DEFAULT_DAYS, SUGGESTION_LIMIT } from '../../shared/src/constants';
import { suggestSlots as suggest } from '../../shared/src/scheduling';
import { addDays, eachDate, localDateOf } from '../../shared/src/time';
import { callable, reqNumber, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { userActor } from './lib/events';
import { capacityId, col } from './lib/firebase';
import { bookVisit, cancelActiveVisit, jobOf, type BookResult } from './lib/booking';
import { loadAreas, loadCapacity, loadSkillNames, loadTechnicians } from './lib/repo';

export interface SlotDto {
  start: number;
  end: number;
  technicianId: string;
  technicianName: string;
}

export const suggestSlots = callable<{ workOrderId: string; fromDate?: string; days?: number; technicianId?: string }, { slots: SlotDto[]; explanation: string[]; fromDate: string; toDate: string }>(async (req) => {
  await requireUser(req, 'dispatcher');
  const id = reqString(req.data?.workOrderId, 'munkalap', 128);
  const wo = (await col.workOrders().doc(id).get()).data();
  if (!wo) fail('NOT_FOUND');
  if (wo.status !== 'unscheduled' && wo.status !== 'scheduled') fail('INVALID_STATE');
  const now = Date.now();
  const today = localDateOf(now);
  const fromDate = req.data.fromDate && req.data.fromDate > today ? req.data.fromDate : today;
  const days = Math.min(Math.max(Number(req.data.days ?? SUGGESTION_DEFAULT_DAYS), 1), 31);
  const toDate = addDays(fromDate, days - 1);
  const [areas, techs, skillNames] = await Promise.all([loadAreas(), loadTechnicians(), loadSkillNames()]);
  const dates = eachDate(fromDate, toDate);
  const cap = await loadCapacity(techs.map((t) => t.id), dates);
  const res = suggest({
    technicians: techs,
    areas,
    job: jobOf(wo.snapshot),
    fromDate,
    toDate,
    bookingsFor: (t, d) => cap.get(capacityId(t, d)) ?? [],
    options: { now, excludeVisitId: wo.activeVisitId ?? undefined },
    limit: SUGGESTION_LIMIT,
    technicianId: req.data.technicianId || undefined,
    skillNames,
  });
  return { slots: res.slots, explanation: res.explanation, fromDate, toDate };
});

/** Kézi vagy ajánlásból választott foglalás / átütemezés (munkaszervező). */
export const scheduleVisit = callable<{ workOrderId: string; technicianId: string; start: number; allowConflict?: boolean }, BookResult>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const workOrderId = reqString(req.data?.workOrderId, 'munkalap', 128);
  const technicianId = reqString(req.data?.technicianId, 'technikus', 128);
  const start = reqNumber(req.data?.start, 'kezdés');
  const skillNames = await loadSkillNames();
  const allowConflict = req.data?.allowConflict === true;
  return bookVisit({ workOrderId, technicianId, start, actor: userActor(actor), channel: 'dispatcher', skillNames, allowConflict });
});

export const cancelVisit = callable<{ workOrderId: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher');
  const workOrderId = reqString(req.data?.workOrderId, 'munkalap', 128);
  await cancelActiveVisit({ workOrderId, actor: userActor(actor), channel: 'dispatcher' });
  return { ok: true };
});
