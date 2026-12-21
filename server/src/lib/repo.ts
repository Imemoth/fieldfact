import type { DocumentSnapshot, Transaction } from './db';
import type { Booking, SchedArea, SchedTechnician } from '../../../shared/src/scheduling';
import type { WeeklyHours } from '../../../shared/src/model';
import { capacityId, col, tsToMs } from './db';

export function toSchedTechnician(snap: DocumentSnapshot): SchedTechnician {
  const d = snap.data() ?? {};
  return {
    id: snap.id,
    displayName: String(d.displayName ?? ''),
    active: d.active === true,
    isTechnician: d.isTechnician === true,
    areaIds: (d.areaIds ?? []) as string[],
    skillIds: (d.skillIds ?? []) as string[],
    workingHours: (d.workingHours ?? {}) as WeeklyHours,
    absences: ((d.absences ?? []) as { start: unknown; end: unknown }[]).map((a) => ({ start: tsToMs(a.start), end: tsToMs(a.end) })),
  };
}

export async function loadAreas(tx?: Transaction): Promise<SchedArea[]> {
  const snap = tx ? await tx.get(col.areas()) : await col.areas().get();
  return snap.docs.map((d) => ({ id: d.id, name: String(d.data().name), postalCodes: (d.data().postalCodes ?? []) as string[] }));
}

export async function loadSkillNames(tx?: Transaction): Promise<Record<string, string>> {
  const snap = tx ? await tx.get(col.skills()) : await col.skills().get();
  return Object.fromEntries(snap.docs.map((d) => [d.id, String(d.data().name)]));
}

export async function loadTechnicians(tx?: Transaction): Promise<SchedTechnician[]> {
  const q = col.technicians().where('isTechnician', '==', true).where('active', '==', true);
  const snap = tx ? await tx.get(q) : await q.get();
  return snap.docs.map(toSchedTechnician);
}

/**
 * Technikusok foglalásai naponként (kulcs: capacityId). Forrása maga a kiszállás-tábla (a lemondottak nélkül).
 * Tranzakcióban előbb a technikus sorát kell zárolni (lockTechnicians), különben párhuzamos foglalás
 * csúszhat a beolvasás és az írás közé.
 */
export async function loadBookings(techIds: string[], dates: string[], tx?: Transaction): Promise<Map<string, Booking[]>> {
  const map = new Map<string, Booking[]>();
  if (!techIds.length || !dates.length) return map;
  const q = col.visits().where('technicianId', 'in', techIds).where('localDate', 'in', dates).orderBy('start');
  const snap = tx ? await tx.get(q) : await q.get();
  for (const doc of snap.docs) {
    const v = doc.data();
    if (v.status === 'cancelled') continue;
    const key = capacityId(v.technicianId, v.localDate);
    const list = map.get(key) ?? [];
    list.push({ visitId: doc.id, start: tsToMs(v.start), end: tsToMs(v.end), bufferMinutes: Number(v.travelBufferMinutes ?? 0) });
    map.set(key, list);
  }
  return map;
}

/** Technikusok zárolása mindig azonos (azonosító szerinti) sorrendben; a friss adataikat adja vissza. */
export async function lockTechnicians(tx: Transaction, ids: string[]): Promise<DocumentSnapshot[]> {
  return tx.getAll(...[...new Set(ids)].sort().map((id) => col.technicians().doc(id)));
}
