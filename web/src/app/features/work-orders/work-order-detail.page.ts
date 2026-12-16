import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of, switchMap } from 'rxjs';
import { VISIT_OUTCOME_LABELS, canPerform, type Contact, type DomainEvent, type Visit, type WorkOrder } from '@shared';
import { CatalogRepository, CustomerRepository, OperationsApi, StaffRepository, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI, downloadBlob } from '../../ui/ui';
import { SchedulingPanelComponent } from './scheduling-panel.component';

@Component({
  selector: 'ff-work-order-detail-page',
  imports: [FormsModule, RouterLink, SchedulingPanelComponent, ...UI],
  template: `
    <div class="container-fluid ff-main">
      <a routerLink="/szervezes" class="small">‹ Naptár</a>
      @if (loadError()) {
        <ff-error [text]="loadError()!" />
      } @else if (wo() === undefined) {
        <ff-loading />
      } @else if (wo() === null) {
        <ff-empty text="A munkalap nem található."><a routerLink="/munkalapok" class="btn btn-sm btn-primary">Munkalapok</a></ff-empty>
      } @else {
        @let w = wo()!;
        <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
          <h1 class="ff-page-title">Munkalap {{ w.number }}</h1>
          <ff-status [status]="w.status" />
        </div>
        <div class="row g-3">
          <div class="col-lg-5">
            <section class="ff-card mb-3" aria-labelledby="wo-data">
              <h2 id="wo-data" class="h5">Adatok</h2>
              <dl class="ff-kv mb-0">
                <dt>Ügyfél</dt><dd><a [routerLink]="['/ugyfelek', w.customerId]">{{ w.snapshot.customerName }}</a></dd>
                <dt>Objektum</dt><dd><a [routerLink]="['/objektumok', w.siteId]">{{ w.snapshot.siteName }}</a><div class="small ff-muted">{{ w.snapshot.siteAddress }}</div></dd>
                <dt>Szolgáltatás</dt><dd>{{ w.snapshot.serviceName }} <span class="ff-muted">({{ w.snapshot.durationMinutes }} perc + {{ w.snapshot.travelBufferMinutes }} perc utazás)</span></dd>
                <dt>Kapcsolattartó</dt><dd>{{ w.snapshot.contactName }}<div class="small ff-muted">{{ w.snapshot.contactEmail }} {{ w.snapshot.contactPhone }}</div></dd>
                <dt>Leírás</dt><dd style="white-space: pre-line">{{ w.snapshot.description || '–' }}</dd>
                <dt>Létrehozta</dt><dd>{{ w.createdByName }}, {{ w.createdAt | huDateTime }}</dd>
                @if (w.activeVisitStart) {
                  <dt>Időpont</dt><dd><strong>{{ w.activeVisitStart | huDateTime }}</strong> · {{ w.activeTechnicianName }}</dd>
                }
                @if (w.bookingLinkExpiresAt) {
                  <dt>Foglalási link</dt><dd>aktív, lejár: {{ w.bookingLinkExpiresAt | huDateTime }}</dd>
                }
              </dl>
              @if (canEdit()) {
                <details class="mt-3">
                  <summary>Címzett vagy leírás módosítása</summary>
                  <div class="mt-2">
                    <label class="form-label small" for="e-contact">Címzett kapcsolattartó</label>
                    <select id="e-contact" class="form-select mb-2" [(ngModel)]="editContact">
                      @for (c of contacts(); track c.id) { <option [value]="c.id">{{ c.name }} ({{ c.email }})</option> }
                    </select>
                    <label class="form-label small" for="e-desc">Leírás</label>
                    <textarea id="e-desc" class="form-control mb-2" rows="3" [(ngModel)]="editDesc"></textarea>
                    <button type="button" class="btn btn-sm btn-primary" (click)="saveEdit()" [disabled]="busy()">Mentés</button>
                  </div>
                </details>
              }
            </section>

            <section class="ff-card mb-3" aria-labelledby="wo-actions">
              <h2 id="wo-actions" class="h5">Műveletek</h2>
              <div class="d-flex flex-wrap gap-2">
                @if (canPerform(w.status, 'sendLink')) {
                  <button type="button" class="btn btn-mint" (click)="sendLink()" [disabled]="busy()">{{ w.bookingLinkExpiresAt ? 'Új foglalási link küldése' : 'Foglalási link küldése' }}</button>
                }
                @if (w.bookingLinkExpiresAt && canPerform(w.status, 'sendLink')) {
                  <button type="button" class="btn btn-outline-secondary" (click)="revokeLink()" [disabled]="busy()">Link visszavonása</button>
                }
                @if (canPerform(w.status, 'cancelVisit')) {
                  <button type="button" class="btn btn-outline-danger" (click)="cancelVisit()" [disabled]="busy()">Kiszállás lemondása</button>
                }
                @if (canPerform(w.status, 'cancelWorkOrder')) {
                  <button type="button" class="btn btn-outline-danger" (click)="cancelWorkOrder()" [disabled]="busy()">Munkalap visszavonása</button>
                }
                @if (hasCompletedVisit()) {
                  <button type="button" class="btn btn-outline-primary" (click)="pdf('customer')" [disabled]="busy()">PDF – ügyfélpéldány</button>
                  <button type="button" class="btn btn-outline-primary" (click)="pdf('internal')" [disabled]="busy()">PDF – belső példány</button>
                }
              </div>
              @if (actionError()) { <div class="alert alert-danger mt-3 mb-0" role="alert">{{ actionError() }}</div> }
              @if (w.status === 'completed' || w.status === 'cancelled') { <p class="small ff-muted mt-2 mb-0">A munkalap le van zárva, további ütemezés nem lehetséges.</p> }
              @if (w.status === 'in_progress') { <p class="small ff-muted mt-2 mb-0">A technikus dolgozik a munkán; a lezárást a technikus végzi.</p> }
            </section>
          </div>

          <div class="col-lg-7">
            @if (w.status === 'unscheduled' || w.status === 'scheduled') {
              <div class="mb-3">
                <ff-scheduling-panel [wo]="w" [technicians]="technicians()" [areas]="areas()" [skills]="skills()" />
              </div>
            }
            <section class="ff-card mb-3" aria-labelledby="wo-visits">
              <h2 id="wo-visits" class="h5">Kiszállások ({{ visits().length }})</h2>
              @for (v of visits(); track v.id) {
                <div class="border-top py-2">
                  <div class="d-flex flex-wrap gap-2 align-items-center">
                    <strong>{{ v.start | huRange: v.end }}</strong><ff-status [status]="v.status" kind="visit" /><span>{{ v.technicianName }}</span>
                  </div>
                  @if (v.status === 'completed') {
                    <div class="small mt-1">
                      <div><strong>Eredmény:</strong> {{ outcome(v) }}</div>
                      <div><strong>Elvégzett munka:</strong> {{ v.workDone }}</div>
                      @if (v.customerNote) { <div><strong>Ügyfélnek:</strong> {{ v.customerNote }}</div> }
                      @if (v.internalNote) { <div class="text-danger-emphasis"><strong>Belső megjegyzés:</strong> {{ v.internalNote }}</div> }
                      @if (v.followupReason) { <div><strong>További kiszállás oka:</strong> {{ v.followupReason }}</div> }
                      <div class="ff-muted">Kezdés: {{ v.startedAt | huDateTime }} · Befejezés: {{ v.finishedAt | huDateTime }}</div>
                    </div>
                  }
                </div>
              } @empty {
                <p class="ff-muted mb-0">Még nincs kiszállás.</p>
              }
            </section>
            <section class="ff-card" aria-labelledby="wo-events">
              <h2 id="wo-events" class="h5">Eseménynapló</h2>
              <ol class="list-unstyled mb-0 small">
                @for (e of events(); track e.id) {
                  <li class="border-top py-1"><span class="ff-muted">{{ e.at | huDateTime }}</span> · <strong>{{ e.actor.name }}</strong> · {{ e.message }}</li>
                } @empty { <li class="ff-muted">Nincs esemény.</li> }
              </ol>
            </section>
          </div>
        </div>
      }
    </div>
  `,
})
export class WorkOrderDetailPage {
  id = input.required<string>();
  private readonly woRepo = inject(WorkOrderRepository);
  private readonly visitRepo = inject(VisitRepository);
  private readonly staff = inject(StaffRepository);
  private readonly catalog = inject(CatalogRepository);
  private readonly customers = inject(CustomerRepository);
  private readonly ops = inject(OperationsApi);
  private readonly toast = inject(ToastService);
  protected readonly canPerform = canPerform;
  protected readonly busy = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected editContact = '';
  protected editDesc = '';

  private readonly id$ = toObservable(this.id);
  protected readonly wo = toSignal<WorkOrder | null | undefined>(
    this.id$.pipe(
      switchMap((id) =>
        this.woRepo.workOrder(id).pipe(
          catchError((e) => {
            this.loadError.set(errorText(e));
            return of(null);
          }),
        ),
      ),
    ),
  );
  protected readonly visits = toSignal(this.id$.pipe(switchMap((id) => this.visitRepo.ofWorkOrder(id).pipe(catchError(() => of([] as Visit[]))))), { initialValue: [] as Visit[] });
  protected readonly events = toSignal(this.id$.pipe(switchMap((id) => this.woRepo.events(id).pipe(catchError(() => of([] as DomainEvent[]))))), { initialValue: [] as DomainEvent[] });
  protected readonly technicians = toSignal(this.staff.technicians(), { initialValue: [] });
  protected readonly areas = toSignal(this.catalog.areas(), { initialValue: [] });
  protected readonly skills = toSignal(this.catalog.skills(), { initialValue: [] });
  protected readonly contacts = toSignal(
    toObservable(computed(() => this.wo()?.customerId)).pipe(switchMap((cid) => (cid ? this.customers.contacts(cid) : of([] as Contact[])))),
    { initialValue: [] as Contact[] },
  );
  protected readonly hasCompletedVisit = computed(() => this.visits().some((v) => v.status === 'completed'));
  protected readonly canEdit = computed(() => {
    const w = this.wo();
    return !!w && canPerform(w.status, 'edit');
  });

  constructor() {
    effect(() => {
      const w = this.wo();
      if (w && !this.editContact) {
        this.editContact = w.contactId;
        this.editDesc = w.description;
      }
    });
  }

  outcome(v: Visit) {
    return v.outcome ? VISIT_OUTCOME_LABELS[v.outcome] : '–';
  }

  private async run(fn: () => Promise<void>) {
    this.busy.set(true);
    this.actionError.set(null);
    try {
      await fn();
    } catch (e) {
      this.actionError.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  sendLink() {
    return this.run(async () => {
      await this.ops.sendBookingLink(this.id());
      this.toast.show(`Foglalási link elküldve: ${this.wo()!.snapshot.contactEmail}`);
    });
  }
  revokeLink() {
    return this.run(async () => {
      await this.ops.revokeBookingLinks(this.id());
      this.toast.show('A foglalási link visszavonva.');
    });
  }
  cancelVisit() {
    if (!confirm('Biztosan lemondod a kiszállást? A kapcsolattartó értesítést kap.')) return;
    return this.run(async () => {
      await this.ops.cancelVisit(this.id());
      this.toast.show('A kiszállás lemondva, a munkalap újra ütemezésre vár.');
    });
  }
  cancelWorkOrder() {
    if (!confirm('Biztosan visszavonod a munkalapot?')) return;
    return this.run(async () => {
      await this.ops.cancelWorkOrder(this.id());
      this.toast.show('A munkalap visszavonva.');
    });
  }
  saveEdit() {
    return this.run(async () => {
      await this.ops.updateWorkOrder({ id: this.id(), contactId: this.editContact, description: this.editDesc });
      this.toast.show('Munkalap módosítva.');
    });
  }
  pdf(variant: 'customer' | 'internal') {
    return this.run(async () => {
      const r = await this.ops.workOrderPdf(this.id(), variant);
      downloadBlob(r.blob, r.filename);
    });
  }
}
