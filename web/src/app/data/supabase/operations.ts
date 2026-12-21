import { Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type { GeoPoint, Role, SyncRun, VisitOutcome, WeeklyHours } from '@shared';
import { toAppError } from '../../core/errors';
import { DevMailboxApi, MinicrmSyncApi, OperationsApi, PublicBookingApi, TravelApi, type DayTravelLegDto, type DevMail, type DevMailSummary, type GeocodeStatusDto, type MapDataDto, type MinicrmSyncResult, type PublicBookingContext, type SuggestedSlotDto, type TravelOptionsDto } from '../../core/ports';
import { environment } from '../../../environments/environment';
import { base64ToBlob } from '../../ui/ui';
import { supabase } from './client';
import { poke, watchRows } from './live';
import { fromRow } from './rows';

/** Csak olvasó műveletek: utánuk nem kell frissíteni a nyitott listákat. */
const READ_ONLY = new Set(['setupPassword', 'suggestSlots', 'getWorkOrderPdf', 'travelOptions', 'dayTravel', 'geocodeStatus', 'mapData', 'publicLinkContext', 'publicLinkSlots', 'publicLinkBook', 'publicLinkCancel']);

/** Szerveroldali művelet hívása (server/src/http): POST /api/<név>, a belépett felhasználó tokenjével. */
export async function call<R>(name: string, data: unknown): Promise<R> {
  try {
    const token = (await supabase().auth.getSession()).data.session?.access_token;
    const res = await fetch(`/api/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ data: data ?? {} }),
    }).catch(() => {
      throw { code: 'unavailable' };
    });
    const body = (await res.json().catch(() => null)) as { result?: R; error?: { status?: string; message?: string; details?: { code?: string } } } | null;
    if (!res.ok || !body || body.error) throw { code: body?.error?.status ?? (res.status >= 500 ? 'unavailable' : 'internal'), message: body?.error?.message, details: body?.error?.details };
    if (!READ_ONLY.has(name)) poke();
    return body.result as R;
  } catch (e) {
    throw toAppError(e);
  }
}

@Injectable()
export class HttpOperationsApi extends OperationsApi {
  async inviteStaff(input: { email: string; displayName: string; roles: Role[] }) {
    const r = await call<{ uid: string; setupLink?: string }>('inviteStaff', input);
    return { setupLink: r?.setupLink };
  }
  async updateStaff(input: { uid: string; roles?: Role[]; active?: boolean; displayName?: string; email?: string }) {
    await call('updateStaff', input);
  }
  async resendInvite(uid: string) {
    const r = await call<{ ok: true; setupLink?: string }>('resendInvite', { uid });
    return { setupLink: r?.setupLink };
  }
  async saveTechnicianProfile(input: { uid: string; areaIds: string[]; skillIds: string[]; workingHours: WeeklyHours }) {
    await call('saveTechnicianProfile', input);
  }
  async addAbsence(input: { uid: string; start: number; end: number; reason: string }) {
    await call('addAbsence', input);
  }
  async removeAbsence(uid: string, absenceId: string) {
    await call('removeAbsence', { uid, absenceId });
  }
  createWorkOrder(input: { siteId: string; serviceId: string; contactId: string; description: string }) {
    return call<{ id: string; number: string }>('createWorkOrder', input);
  }
  async updateWorkOrder(input: { id: string; contactId?: string; description?: string }) {
    await call('updateWorkOrder', input);
  }
  async cancelWorkOrder(id: string) {
    await call('cancelWorkOrder', { id });
  }
  async deleteWorkOrder(id: string) {
    await call('deleteWorkOrder', { id });
  }
  sendBookingLink(workOrderId: string) {
    return call<{ expiresAt: number }>('sendBookingLink', { workOrderId });
  }
  async revokeBookingLinks(workOrderId: string) {
    await call('revokeBookingLinks', { workOrderId });
  }
  suggestSlots(input: { workOrderId: string; fromDate?: string; days?: number; technicianId?: string }) {
    return call<{ slots: SuggestedSlotDto[]; explanation: string[]; fromDate: string; toDate: string }>('suggestSlots', input);
  }
  scheduleVisit(input: { workOrderId: string; technicianId: string; start: number; allowConflict?: boolean }) {
    return call<{ start: number; end: number; technicianName: string; rescheduled: boolean }>('scheduleVisit', input);
  }
  async cancelVisit(workOrderId: string) {
    await call('cancelVisit', { workOrderId });
  }
  async startVisit(visitId: string) {
    await call('startVisit', { visitId });
  }
  completeVisit(input: { visitId: string; workDone: string; customerNote: string; internalNote: string; outcome: VisitOutcome; followupReason?: string }) {
    return call<{ workOrderStatus: string }>('completeVisit', input);
  }
  async workOrderPdf(workOrderId: string, variant: 'customer' | 'internal') {
    const r = await call<{ filename: string; contentBase64: string }>('getWorkOrderPdf', { workOrderId, variant });
    return { filename: r.filename, blob: base64ToBlob(r.contentBase64, 'application/pdf') };
  }
}

@Injectable()
export class HttpPublicBookingApi extends PublicBookingApi {
  context(token: string) {
    return call<PublicBookingContext>('publicLinkContext', { token });
  }
  async slots(token: string) {
    return (await call<{ slots: { start: number; end: number }[] }>('publicLinkSlots', { token })).slots;
  }
  book(token: string, start: number) {
    return call<{ start: number; end: number; rescheduled: boolean }>('publicLinkBook', { token, start });
  }
  async cancel(token: string) {
    await call('publicLinkCancel', { token });
  }
}

@Injectable()
export class LocalDevMailboxApi extends DevMailboxApi {
  readonly enabled = environment.local;
  private readonly url = '/api/dev/mailbox';
  async list(): Promise<DevMailSummary[]> {
    const r = await fetch(this.url);
    if (!r.ok) throw toAppError({ code: 'unavailable' });
    return r.json();
  }
  async get(id: string): Promise<DevMail> {
    const r = await fetch(`${this.url}?id=${encodeURIComponent(id)}`);
    if (!r.ok) throw toAppError({ code: 'unavailable' });
    return r.json();
  }
}

@Injectable()
export class HttpMinicrmSyncApi extends MinicrmSyncApi {
  runs(): Observable<SyncRun[]> {
    return watchRows<SyncRun>({ table: 'sync_runs', query: (q) => q.order('started_at', { ascending: false }).limit(20), map: fromRow });
  }
  runSync(projectId?: string) {
    return call<MinicrmSyncResult>('runMinicrmSync', projectId ? { projectId } : {});
  }
  async setPairing(technicianId: string, minicrmUserId: string | null) {
    await call('setMinicrmPairing', { technicianId, minicrmUserId });
  }
  refreshWorkOrder(workOrderId: string) {
    return call<{ status: 'skip' | 'recent' | 'checked'; changed?: boolean; error?: string }>('refreshFromMinicrm', { workOrderId });
  }
}

@Injectable()
export class HttpTravelApi extends TravelApi {
  travelOptions(input: { workOrderId: string; date: string; start?: number }) {
    return call<TravelOptionsDto>('travelOptions', input);
  }
  dayTravel(date: string) {
    return call<{ legs: DayTravelLegDto[]; travelAvailable: boolean }>('dayTravel', { date });
  }
  setSiteLocation(siteId: string, geo: GeoPoint | null) {
    return call<{ geo: GeoPoint | null }>('setSiteLocation', geo ? { siteId, lat: geo.lat, lng: geo.lng } : { siteId, lat: null });
  }
  setTechnicianHome(uid: string, homeTown: string | null) {
    return call<{ homeTown: string | null; found: boolean }>('setTechnicianHome', { uid, homeTown });
  }
  geocodeSites() {
    return call<{ geocoded: number; notFound: number; remaining: number; queued?: boolean; error?: string }>('geocodeSites', {});
  }
  geocodeStatus() {
    return call<GeocodeStatusDto>('geocodeStatus', {});
  }
  mapData(input: { date?: string; refresh?: boolean }) {
    return call<MapDataDto>('mapData', input);
  }
}
