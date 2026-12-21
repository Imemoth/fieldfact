import { Injectable } from '@angular/core';
import { httpsCallable, httpsCallableFromURL } from 'firebase/functions';
import { sendPasswordResetEmail } from 'firebase/auth';
import { collection, limit, orderBy, query } from 'firebase/firestore';
import type { Observable } from 'rxjs';
import type { SyncRun } from '@shared';
import { watchQuery } from './convert';
import { environment } from '../../../environments/environment';
import { DevMailboxApi, MinicrmSyncApi, OperationsApi, PublicBookingApi, TravelApi, type DayTravelLegDto, type GeocodeStatusDto, type MapDataDto, type TravelOptionsDto, type MinicrmSyncResult, type DevMail, type DevMailSummary, type PublicBookingContext, type SuggestedSlotDto } from '../../core/ports';
import { toAppError } from '../../core/errors';
import type { GeoPoint, Role, VisitOutcome, WeeklyHours } from '@shared';
import { emulatorHost, firebase } from './firebase-app';
import { base64ToBlob } from '../../ui/ui';

/** Módosító műveletek → az érintett listaindexek azonnali frissítése (data/firebase/list-index.ts). */
const INDEX_AFTER: Record<string, string[]> = {
  createWorkOrder: ['workOrders'],
  updateWorkOrder: ['workOrders'],
  cancelWorkOrder: ['workOrders'],
  scheduleVisit: ['workOrders'],
  cancelVisit: ['workOrders'],
  startVisit: ['workOrders'],
  completeVisit: ['workOrders'],
  setSiteLocation: ['sites'],
  saveTechnicianProfile: ['technicians'],
  addAbsence: ['technicians'],
  removeAbsence: ['technicians'],
  setTechnicianHome: ['technicians'],
  setMinicrmPairing: ['technicians'],
  inviteStaff: ['technicians'],
  updateStaff: ['technicians'],
};

export async function call<R>(name: string, data: unknown): Promise<R> {
  try {
    // Élesben (apiBaseUrl) a műveletek Netlify-függvényként futnak, ugyanazzal a callable protokollal (docs/NETLIFY.md).
    const fn = environment.apiBaseUrl ? httpsCallableFromURL(firebase().functions, `${environment.apiBaseUrl}/api/${name}`) : httpsCallable(firebase().functions, name);
    const res = await fn(data);
    const kinds = INDEX_AFTER[name];
    if (kinds) void call('refreshLists', { kinds, force: true }).catch(() => undefined);
    return res.data as R;
  } catch (e) {
    throw toAppError(e);
  }
}


@Injectable()
export class FirebaseOperationsApi extends OperationsApi {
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
  async sendPasswordEmail(email: string) {
    try {
      await sendPasswordResetEmail(firebase().auth, email);
    } catch (e) {
      throw toAppError(e);
    }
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
export class FirebasePublicBookingApi extends PublicBookingApi {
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
export class EmulatorDevMailboxApi extends DevMailboxApi {
  readonly enabled = environment.useEmulators;
  private url() {
    return `http://${emulatorHost()}:${environment.emulatorPorts.functions}/${environment.firebase.projectId}/${environment.functionsRegion}/devMailbox`;
  }
  async list(): Promise<DevMailSummary[]> {
    const r = await fetch(this.url());
    if (!r.ok) throw toAppError({ code: 'unavailable' });
    return r.json();
  }
  async get(id: string): Promise<DevMail> {
    const r = await fetch(`${this.url()}?id=${encodeURIComponent(id)}`);
    if (!r.ok) throw toAppError({ code: 'unavailable' });
    return r.json();
  }
}

@Injectable()
export class FirebaseMinicrmSyncApi extends MinicrmSyncApi {
  runs(): Observable<SyncRun[]> {
    return watchQuery<SyncRun>(query(collection(firebase().db, 'syncRuns'), orderBy('startedAt', 'desc'), limit(20)));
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
export class FirebaseTravelApi extends TravelApi {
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
