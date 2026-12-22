import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { catchError, of, switchMap } from 'rxjs';
import { VISIT_OUTCOME_LABELS, canPerform, formatDateTimeHu, type Contact, type DomainEvent, type Visit, type WorkOrder } from '@shared';
import { CatalogRepository, CustomerRepository, MinicrmSyncApi, OperationsApi, StaffRepository, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI, downloadBlob } from '../../ui/ui';
import { environment } from '../../../environments/environment';
import { SchedulingPanelComponent } from './scheduling-panel.component';
import { PageHeaderComponent } from '../../ui/page-header.component';

interface NextStep {
  title: string;
  text: string;
  icon: string;
  tone: 'action' | 'wait' | 'done';
}

interface TimelineItem {
  key: string;
  at: number;
  visit?: Visit;
  event?: DomainEvent;
}
import { minicrmContactUrl } from '../../core/minicrm-links';

@Component({
  selector: 'ff-work-order-detail-page',
  imports: [FormsModule, RouterLink, SchedulingPanelComponent, PageHeaderComponent, ...UI],
  template: `
    <div class="container-fluid ff-main">
      @if (loadError()) {
        <a routerLink="/szervezes" class="ff-back-link">‹ Naptár</a>
        <ff-error [text]="loadError()!" />
      } @else if (wo() === undefined) {
        <a routerLink="/szervezes" class="ff-back-link">‹ Naptár</a>
        <ff-loading />
      } @else if (wo() === null) {
        <a routerLink="/szervezes" class="ff-back-link">‹ Naptár</a>
        <ff-empty text="A munkalap nem található."><a routerLink="/munkalapok" class="btn btn-sm btn-primary">Munkalapok</a></ff-empty>
      } @else {
        @let w = wo()!;
        <ff-page-header [title]="'Munkalap ' + w.number" backLink="/szervezes" backLabel="Naptár">
          <ff-status ffHeaderBadge [status]="w.status" />
          @if (w.external) {
            <a ffHeaderBadge class="badge text-bg-info ms-1 text-decoration-none" [href]="minicrmUrl + '/#Project-71/' + w.external.projectId" target="_blank" rel="noopener noreferrer" title="A munkalap a MiniCRM-ből szinkronizálódik; a változásokat a MiniCRM-ben kell rögzíteni. Megnyitás a MiniCRM-ben.">MiniCRM · #{{ w.external.projectId }} <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>
            @if (minicrmChecking()) { <span ffHeaderBadge class="small ff-muted ms-2 text-nowrap" data-testid="minicrm-checking" role="status"><span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>MiniCRM ellenőrzése…</span> }
          }
          <p ffHeaderMeta class="ff-page-desc">{{ w.snapshot.serviceName }} · {{ w.snapshot.customerName }} · {{ w.snapshot.siteName }}</p>
          @if (w.external) {
            <a class="btn btn-ff" [href]="w.external.url" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right me-1" aria-hidden="true"></i>Megnyitás a MiniCRM-ben</a>
          }
          @if (customerLinks && canPerform(w.status, 'sendLink') && !w.external) {
            <button type="button" class="btn btn-mint" (click)="sendLink()" [disabled]="busy()"><i class="bi bi-send me-1" aria-hidden="true"></i>{{ w.bookingLinkExpiresAt ? 'Új foglalási link küldése' : 'Foglalási link küldése' }}</button>
          }
          @if (customerLinks && w.bookingLinkExpiresAt && canPerform(w.status, 'sendLink') && !w.external) {
            <button type="button" class="btn btn-ff" (click)="revokeLink()" [disabled]="busy()">Link visszavonása</button>
          }
          @if (hasCompletedVisit()) {
            <button type="button" class="btn btn-ff" (click)="pdf('customer')" [disabled]="busy()"><i class="bi bi-file-earmark-pdf me-1" aria-hidden="true"></i>PDF – ügyfélpéldány</button>
            <button type="button" class="btn btn-ff" (click)="pdf('internal')" [disabled]="busy()"><i class="bi bi-file-earmark-lock me-1" aria-hidden="true"></i>PDF – belső példány</button>
          }
        </ff-page-header>

        <section class="ff-next-step ff-next-step-{{ next().tone }}" aria-labelledby="wo-next">
          <i class="bi {{ next().icon }} ff-next-step-icon" aria-hidden="true"></i>
          <div class="flex-grow-1">
            <div class="ff-section-title mb-0">Következő lépés</div>
            <h2 id="wo-next" class="h6 mb-1">{{ next().title }}</h2>
            <p class="small mb-0">{{ next().text }}</p>
          </div>
          @if (w.status === 'unscheduled' || w.status === 'scheduled') {
            <a class="btn btn-sm btn-ff align-self-center" href="#utemezes" (click)="focusScheduling($event)">{{ w.status === 'scheduled' ? 'Átütemezés' : 'Időpont kiválasztása' }}</a>
          }
        </section>
        @if (actionError()) { <div class="alert alert-danger" role="alert">{{ actionError() }}</div> }

        <div class="row g-3">
          <div class="col-xl-5">
            <div class="ff-group-grid">
              <section class="ff-card" aria-labelledby="g-site">
                <h2 id="g-site" class="ff-group-title"><i class="bi bi-geo-alt" aria-hidden="true"></i>Helyszín</h2>
                <div class="fw-semibold"><a [routerLink]="['/objektumok', w.siteId]">{{ w.snapshot.siteName }}</a></div>
                <div class="small">{{ w.snapshot.siteAddress }}</div>
                <ff-map-link [address]="w.snapshot.siteAddress" />
                <div class="small ff-muted">Ügyfél: <a [routerLink]="['/ugyfelek', w.customerId]">{{ w.snapshot.customerName }}</a>
                  @if (contactUrl(w.customerId); as cu) { <a class="ms-2 text-nowrap" [href]="cu" target="_blank" rel="noopener noreferrer" title="Az ügyfél megnyitása a MiniCRM címjegyzékében">MiniCRM <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a> }
                </div>
                @if (w.snapshot.accessNotes) { <div class="ff-callout small mt-2"><strong>Bejutás:</strong> {{ w.snapshot.accessNotes }}</div> }
              </section>
              <section class="ff-card" aria-labelledby="g-contact">
                <h2 id="g-contact" class="ff-group-title"><i class="bi bi-person-lines-fill" aria-hidden="true"></i>Kapcsolattartó</h2>
                @if (w.external) {
                  <p class="small ff-muted mb-0">MiniCRM-ből szinkronizált munka: a kapcsolattartó adatai nem kerülnek át (személyes adat). Ügyféllevél nem megy ki. A részletek a MiniCRM-ben: {{ w.external.todoType }}, határnap: {{ w.external.deadlineDate || '–' }}.</p>
                  @if (w.cancelReason) { <div class="ff-callout small mt-2">{{ w.cancelReason }}</div> }
                } @else {
                <div class="fw-semibold">{{ w.snapshot.contactName }}</div>
                <div class="small text-break">{{ w.snapshot.contactEmail }}</div>
                }
                @if (w.snapshot.contactPhone) { <div class="small"><a [href]="'tel:' + w.snapshot.contactPhone.replaceAll(' ', '')">{{ w.snapshot.contactPhone }}</a></div> }
              </section>
              <section class="ff-card" aria-labelledby="g-task">
                <h2 id="g-task" class="ff-group-title"><i class="bi bi-tools" aria-hidden="true"></i>Feladat</h2>
                <div class="fw-semibold">{{ w.snapshot.serviceName }}</div>
                <div class="small ff-muted mb-2">{{ w.snapshot.durationMinutes }} perc munka + {{ w.snapshot.travelBufferMinutes }} perc utazás</div>
                <div class="ff-pre"><ff-linked-text [text]="w.snapshot.description" /></div>
                <div class="small ff-muted mt-2">Létrehozta: {{ w.createdByName }}, {{ w.createdAt | huDateTime }}</div>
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
                      <button type="button" class="btn btn-sm btn-mint" (click)="saveEdit()" [disabled]="busy()">Mentés</button>
                    </div>
                  </details>
                }
              </section>
              <section class="ff-card" aria-labelledby="g-sched">
                <h2 id="g-sched" class="ff-group-title"><i class="bi bi-calendar-event" aria-hidden="true"></i>Ütemezés</h2>
                <dl class="ff-kv mb-0">
                  <dt>Időpont</dt>
                  <dd>
                    @if (w.activeVisitStart) {
                      <strong>{{ w.activeVisitStart | huDateTime }}</strong>
                      <div class="small">{{ w.activeTechnicianName }}</div>
                    } @else { <span class="ff-muted">Nincs kiosztott időpont</span> }
                  </dd>
                  <dt>Kiszállások</dt><dd>{{ visits().length }}</dd>
                  @if (w.bookingLinkExpiresAt) {
                    <dt>Foglalási link</dt><dd>aktív, lejár: {{ w.bookingLinkExpiresAt | huDateTime }}</dd>
                  }
                  @if (w.completedAt) {
                    <dt>Lezárva</dt><dd>{{ w.completedAt | huDateTime }}</dd>
                  }
                </dl>
                @if (w.status === 'completed' || w.status === 'cancelled') { <p class="small ff-muted mt-2 mb-0">A munkalap le van zárva, további ütemezés nem lehetséges.</p> }
                @if (w.status === 'in_progress') { <p class="small ff-muted mt-2 mb-0">A technikus dolgozik a munkán; a lezárást a technikus végzi.</p> }
              </section>
            </div>

            @if (canPerform(w.status, 'cancelVisit') || canPerform(w.status, 'cancelWorkOrder') || canDelete(w)) {
              <section class="ff-danger-zone mt-3" aria-labelledby="g-danger">
                <h2 id="g-danger" class="ff-group-title"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i>Veszélyes műveletek</h2>
                @if (confirming(); as c) {
                  <div class="ff-danger-confirm" data-testid="danger-confirm">
                    <p class="mb-2 fw-semibold">{{ c === 'visit' ? 'Biztosan lemondod a kiszállást? A munkalap újra ütemezésre vár.' : c === 'delete' ? deleteQuestion(w) : 'Biztosan visszavonod a munkalapot? Ezután nem ütemezhető, és nem vonható vissza.' }}</p>
                    <div class="d-flex flex-wrap gap-2">
                      <button type="button" class="btn btn-danger" (click)="c === 'visit' ? cancelVisit() : c === 'delete' ? deleteWorkOrder() : cancelWorkOrder()" [disabled]="busy()">{{ c === 'visit' ? 'Igen, lemondom a kiszállást' : c === 'delete' ? 'Igen, véglegesen törlöm' : 'Igen, visszavonom a munkalapot' }}</button>
                      <button type="button" class="btn btn-ff" (click)="confirming.set(null)">Mégse</button>
                    </div>
                  </div>
                } @else {
                  <p class="small ff-muted">Ezek a műveletek véglegesek, ezért megerősítést kérünk. Levél nem megy ki, a MiniCRM-ben nem változik semmi.</p>
                  <div class="d-flex flex-wrap gap-2">
                    @if (canPerform(w.status, 'cancelVisit')) {
                      <button type="button" class="btn btn-outline-danger" (click)="confirming.set('visit')" [disabled]="busy()">Kiszállás lemondása</button>
                    }
                    @if (canPerform(w.status, 'cancelWorkOrder')) {
                      <button type="button" class="btn btn-outline-danger" (click)="confirming.set('workOrder')" [disabled]="busy()">Munkalap visszavonása</button>
                    }
                    @if (canDelete(w)) {
                      <button type="button" class="btn btn-outline-danger" (click)="confirming.set('delete')" [disabled]="busy()"><i class="bi bi-trash me-1" aria-hidden="true"></i>Munkalap törlése</button>
                    }
                  </div>
                }
              </section>
            }
          </div>

          <div class="col-xl-7">
            @if (w.status === 'unscheduled' || w.status === 'scheduled') {
              <div class="mb-3">
                <ff-scheduling-panel [wo]="w" [technicians]="technicians()" [areas]="areas()" [skills]="skills()" />
              </div>
            }
            <section class="ff-card" aria-labelledby="wo-history">
              <h2 id="wo-history" class="h5">Előzmények <span class="ff-muted fw-normal small">· {{ visits().length }} kiszállás, {{ events().length }} esemény</span></h2>
              <ol class="ff-timeline" aria-label="Kiszállások és események időrendben">
                @for (item of timeline(); track item.key) {
                  @if (item.visit; as v) {
                    <li class="ff-tl-item ff-tl-visit">
                      <span class="ff-tl-dot" aria-hidden="true"><i class="bi bi-truck"></i></span>
                      <div class="ff-tl-body">
                        <div class="d-flex flex-wrap gap-2 align-items-center">
                          <span class="ff-tl-kind">Kiszállás</span>
                          <strong>{{ v.start | huRange: v.end }}</strong><ff-status [status]="v.status" kind="visit" /><span>{{ v.technicianName }}</span>
                        </div>
                        @if (v.status === 'completed') {
                          <div class="small mt-1">
                            <div><strong>Eredmény:</strong> {{ outcome(v) }}</div>
                            <div><strong>Elvégzett munka:</strong> {{ v.workDone }}</div>
                            @if (v.customerNote) { <div><span class="badge ff-badge-public me-1">Ügyfélnek látható</span>{{ v.customerNote }}</div> }
                            @if (v.internalNote) { <div><span class="badge ff-badge-internal me-1">Belső megjegyzés</span>{{ v.internalNote }}</div> }
                            @if (v.followupReason) { <div><strong>További kiszállás oka:</strong> {{ v.followupReason }}</div> }
                            <div class="ff-muted">Kezdés: {{ v.startedAt | huDateTime }} · Befejezés: {{ v.finishedAt | huDateTime }}</div>
                          </div>
                        }
                      </div>
                    </li>
                  } @else if (item.event; as e) {
                    <li class="ff-tl-item">
                      <span class="ff-tl-dot" aria-hidden="true"></span>
                      <div class="ff-tl-body small"><span class="ff-muted">{{ e.at | huDateTime }}</span> · <strong>{{ e.actor.name }}</strong> · {{ e.message }}</div>
                    </li>
                  }
                } @empty { <li class="ff-muted">Még nincs kiszállás vagy esemény.</li> }
              </ol>
            </section>
          </div>
        </div>
      }
    </div>
  `,
})
export class WorkOrderDetailPage {
  /** Ügyféllinkes foglalás (éles, MiniCRM-mel összekötött üzemben kikapcsolva – docs/VERCEL-SUPABASE.md). */
  protected readonly customerLinks = environment.features.customerLinks;
  protected readonly minicrmUrl = environment.minicrmUrl;
  protected readonly contactUrl = (customerId: string) => minicrmContactUrl(environment.minicrmUrl, customerId);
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
  protected readonly confirming = signal<'visit' | 'workOrder' | 'delete' | null>(null);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  /** Végleges törlés: csak admin, és nem folyamatban lévő munkánál. */
  protected canDelete(w: WorkOrder): boolean {
    return this.session.has('admin') && w.status !== 'in_progress';
  }
  protected deleteQuestion(w: WorkOrder): string {
    return w.external
      ? 'Biztosan véglegesen törlöd a munkalapot a kiszállásaival együtt? A MiniCRM-ben nem változik semmi, és a szinkron sem hozza vissza.'
      : 'Biztosan véglegesen törlöd a munkalapot a kiszállásaival együtt? Ez nem vonható vissza.';
  }
  /** Kiszállások (a tervezett kezdésnél) és események egy időrendi idővonalon. */
  protected readonly timeline = computed<TimelineItem[]>(() =>
    [
      ...this.visits().map((v): TimelineItem => ({ key: 'v-' + v.id, at: +v.start, visit: v })),
      ...this.events().map((e): TimelineItem => ({ key: 'e-' + e.id, at: +e.at, event: e })),
    ].sort((a, b) => a.at - b.at || (a.visit ? -1 : 1)),
  );
  protected readonly next = computed<NextStep>(() => {
    const w = this.wo();
    if (!w) return { title: '', text: '', icon: 'bi-info-circle', tone: 'wait' };
    switch (w.status) {
      case 'unscheduled':
        return w.bookingLinkExpiresAt
          ? { title: 'Várakozás az ügyfél foglalására', text: `Az ügyfél a levélben kapott linken választhat időpontot (lejár: ${formatDateTimeHu(w.bookingLinkExpiresAt)}). Közben te is kioszthatod.`, icon: 'bi-hourglass-split', tone: 'wait' }
          : { title: 'Időpont kiválasztása', text: this.customerLinks ? 'Válassz az ajánlott időpontok közül, osszd ki kézzel, vagy küldj foglalási linket az ügyfélnek.' : 'Válassz az ajánlott időpontok közül, vagy osszd ki kézzel.', icon: 'bi-calendar-plus', tone: 'action' };
      case 'scheduled':
        return { title: 'Kiszállás a technikusnál', text: `${w.activeTechnicianName ?? ''} ${w.activeVisitStart ? formatDateTimeHu(w.activeVisitStart) : ''} időpontra van beosztva. Szükség esetén átütemezheted.`.trim(), icon: 'bi-truck', tone: 'wait' };
      case 'in_progress':
        return { title: 'A munka folyamatban', text: 'A technikus a helyszínen dolgozik; a lezárást ő végzi.', icon: 'bi-tools', tone: 'wait' };
      case 'completed':
        return { title: 'A munkalap lezárva', text: w.external ? 'MiniCRM-ből szinkronizált munka: ügyféllevél nem ment ki. A PDF fent letölthető.' : 'Az ügyfélpéldányt e-mailben elküldtük. A PDF fent letölthető.', icon: 'bi-check2-circle', tone: 'done' };
      default:
        return { title: 'A munkalap visszavonva', text: 'Ehhez a munkalaphoz nincs további teendő.', icon: 'bi-x-circle', tone: 'done' };
    }
  });
  protected readonly hasCompletedVisit = computed(() => this.visits().some((v) => v.status === 'completed'));
  protected readonly canEdit = computed(() => {
    const w = this.wo();
    return !!w && !w.external && canPerform(w.status, 'edit');
  });

  private readonly minicrm = inject(MinicrmSyncApi);
  private readonly minicrmChecked = new Set<string>();
  protected readonly minicrmChecking = signal(false);

  constructor() {
    // MiniCRM-ből jött munkánál megnyitáskor megnézzük, változott-e az adatlap (időpont, karbantartó).
    // A változás a munkalap élő figyelésén át magától megjelenik; itt csak jelezzük.
    effect(() => {
      const w = this.wo();
      const id = this.id();
      if (!w || w.external?.source !== 'minicrm' || w.status === 'completed' || this.minicrmChecked.has(id)) return;
      this.minicrmChecked.add(id);
      this.minicrmChecking.set(true);
      this.minicrm
        .refreshWorkOrder(id)
        .then((r) => {
          if (r.changed) this.toast.show('Frissítve a MiniCRM-ből.');
          else if (r.error) this.toast.show('A MiniCRM most nem érhető el, a munkalap a legutóbbi szinkron szerinti.', 'danger');
        })
        .catch(() => undefined)
        .finally(() => this.minicrmChecking.set(false));
    });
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
  focusScheduling(e: Event) {
    e.preventDefault();
    const el = document.getElementById('utemezes');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el?.focus({ preventScroll: true });
  }
  cancelVisit() {
    this.confirming.set(null);
    return this.run(async () => {
      await this.ops.cancelVisit(this.id());
      this.toast.show('A kiszállás lemondva, a munkalap újra ütemezésre vár.');
    });
  }
  cancelWorkOrder() {
    this.confirming.set(null);
    return this.run(async () => {
      await this.ops.cancelWorkOrder(this.id());
      this.toast.show('A munkalap visszavonva.');
    });
  }
  deleteWorkOrder() {
    this.confirming.set(null);
    return this.run(async () => {
      await this.ops.deleteWorkOrder(this.id());
      this.toast.show('A munkalap törölve.');
      await this.router.navigateByUrl('/munkalapok');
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
