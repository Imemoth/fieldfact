import { Injectable } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { collection, limit, orderBy, query } from 'firebase/firestore';
import type { Observable } from 'rxjs';
import type { SyncRun } from '@shared';
import { watchQuery } from './convert';
import { environment } from '../../../environments/environment';
import { DevMailboxApi, MinicrmSyncApi, OperationsApi, PublicBookingApi, type MinicrmSyncResult, type DevMail, type DevMailSummary, type PublicBookingContext, type SuggestedSlotDto } from '../../core/ports';
import { toAppError } from '../../core/errors';
import type { Role, VisitOutcome, WeeklyHours } from '@shared';
import { emulatorHost, firebase } from './firebase-app';
import { base64ToBlob } from '../../ui/ui';

async function call<R>(name: string, data: unknown): Promise<R> {
  try {
    const res = await httpsCallable(firebase().functions, name)(data);
    return res.data as R;
  } catch (e) {
    throw toAppError(e);
  }
}


@Injectable()
export class FirebaseOperationsApi extends OperationsApi {
  async inviteStaff(input: { email: string; displayName: string; roles: Role[] }) {
    await call('inviteStaff', input);
  }
  async updateStaff(input: { uid: string; roles?: Role[]; active?: boolean; displayName?: string }) {
    await call('updateStaff', input);
  }
  async resendInvite(uid: string) {
    await call('resendInvite', { uid });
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
  sendBookingLink(workOrderId: string) {
    return call<{ expiresAt: number }>('sendBookingLink', { workOrderId });
  }
  async revokeBookingLinks(workOrderId: string) {
    await call('revokeBookingLinks', { workOrderId });
  }
  suggestSlots(input: { workOrderId: string; fromDate?: string; days?: number; technicianId?: string }) {
    return call<{ slots: SuggestedSlotDto[]; explanation: string[]; fromDate: string; toDate: string }>('suggestSlots', input);
  }
  scheduleVisit(input: { workOrderId: string; technicianId: string; start: number }) {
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
}
