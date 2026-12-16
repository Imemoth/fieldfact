import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import type { Booking, SchedArea, SchedTechnician } from '../../../shared/src/scheduling';
import type { WeeklyHours } from '../../../shared/src/model';
import { capacityId, col, tsToMs } from './firebase';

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

export function bookingsOf(snap: DocumentSnapshot | undefined): Booking[] {
  if (!snap?.exists) return [];
  return ((snap.data()?.bookings ?? []) as Record<string, unknown>[]).map((b) => ({
    visitId: String(b.visitId),
    start: tsToMs(b.start),
    end: tsToMs(b.end),
    bufferMinutes: Number(b.bufferMinutes ?? 0),
  }));
}

export async function loadAreas(tx?: Transaction): Promise<SchedArea[]> {
  const snap = tx ? await tx.get(col.areas()) : await col.areas().get();
  return snap.docs.map((d) => ({ id: d.id, name: String(d.data().name), postalCodes: (d.data().postalCodes ?? []) as string[] }));
}

export async function loadSkillNames(): Promise<Record<string, string>> {
  const snap = await col.skills().get();
  return Object.fromEntries(snap.docs.map((d) => [d.id, String(d.data().name)]));
}

export async function loadTechnicians(tx?: Transaction): Promise<SchedTechnician[]> {
  const q = col.technicians().where('isTechnician', '==', true).where('active', '==', true);
  const snap = tx ? await tx.get(q) : await q.get();
  return snap.docs.map(toSchedTechnician);
}

/** Kapacitás-dokumentumok (technikus × nap) tömeges betöltése tranzakció nélkül (ajánláshoz). */
export async function loadCapacity(techIds: string[], dates: string[]): Promise<Map<string, Booking[]>> {
  const refs = techIds.flatMap((t) => dates.map((d) => col.capacityDays().doc(capacityId(t, d))));
  const map = new Map<string, Booking[]>();
  for (let i = 0; i < refs.length; i += 300) {
    const chunk = refs.slice(i, i + 300);
    if (!chunk.length) continue;
    const snaps = await col.capacityDays().firestore.getAll(...chunk);
    for (const s of snaps) map.set(s.id, bookingsOf(s));
  }
  return map;
}
