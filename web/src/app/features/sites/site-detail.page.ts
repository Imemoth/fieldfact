import { Component, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of, switchMap } from 'rxjs';
import { POSTAL_CODE_RE, VISIT_OUTCOME_LABELS, type DomainEvent, type Site, type Visit, type WorkOrder } from '@shared';
import { CustomerRepository, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-site-detail-page',
  imports: [ReactiveFormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      @if (site() === undefined) { <a routerLink="/objektumok" class="ff-back-link">‹ Objektumok</a><ff-loading /> }
      @else if (site() === null) { <a routerLink="/objektumok" class="ff-back-link">‹ Objektumok</a><ff-empty text="Az objektum nem található." /> }
      @else {
        @let s = site()!;
        <ff-page-header [title]="s.name" backLink="/objektumok" backLabel="Objektumok">
          <p ffHeaderMeta class="ff-page-desc">{{ s.postalCode }} {{ s.city }}, {{ s.street }} · {{ s.customerName }}</p>
          <a class="btn btn-mint" [routerLink]="['/munkalapok/uj']" [queryParams]="{ customerId: s.customerId, siteId: s.id }">+ Új munkalap ide</a>
        </ff-page-header>
        <div class="row g-3">
          <div class="col-lg-5">
            <form class="ff-card" [formGroup]="form" (ngSubmit)="save()" novalidate>
              <h2 class="h5">Adatlap</h2>
              <p class="small">Ügyfél: <a [routerLink]="['/ugyfelek', s.customerId]">{{ s.customerName }}</a></p>
              <div class="mb-2"><label class="form-label" for="s-name">Megnevezés *</label><input id="s-name" class="form-control" formControlName="name" /></div>
              <div class="row g-2 mb-2">
                <div class="col-4"><label class="form-label" for="s-zip">Irányítószám *</label><input id="s-zip" class="form-control" formControlName="postalCode" [class.is-invalid]="form.controls.postalCode.invalid" /><div class="invalid-feedback">4 számjegy</div></div>
                <div class="col-8"><label class="form-label" for="s-city">Település *</label><input id="s-city" class="form-control" formControlName="city" /></div>
              </div>
              <div class="mb-2"><label class="form-label" for="s-street">Utca, házszám *</label><input id="s-street" class="form-control" formControlName="street" /></div>
              <div class="mb-3"><label class="form-label" for="s-access">Bejutási információ</label><textarea id="s-access" class="form-control" rows="2" formControlName="accessNotes"></textarea></div>
              @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }
              <button class="btn btn-primary" [disabled]="busy()">Mentés</button>
            </form>
          </div>
          <div class="col-lg-7">
            <section class="ff-card mb-3" aria-labelledby="h-visits">
              <h2 id="h-visits" class="h5">Kiszállás-előzmények</h2>
              <ul class="list-unstyled mb-0">
                @for (v of visits(); track v.id) {
                  <li class="border-top py-2">
                    <div class="d-flex flex-wrap gap-2 align-items-center">
                      <strong>{{ v.start | huRange: v.end }}</strong> <ff-status [status]="v.status" kind="visit" />
                      <a [routerLink]="['/munkalapok', v.workOrderId]">{{ v.workOrderNumber }}</a>
                    </div>
                    <div class="small">{{ v.snapshot.serviceName }} · {{ v.technicianName }}@if (v.outcome) { · {{ outcome(v) }} }</div>
                    @if (v.workDone) { <div class="small ff-muted">{{ v.workDone }}</div> }
                  </li>
                } @empty { <li class="ff-muted">Még nem volt kiszállás.</li> }
              </ul>
            </section>
            <section class="ff-card mb-3" aria-labelledby="h-wo">
              <h2 id="h-wo" class="h5">Munkalapok</h2>
              <ul class="list-unstyled mb-0">
                @for (w of workOrders(); track w.id) {
                  <li class="border-top py-2 d-flex gap-2 flex-wrap align-items-center"><a [routerLink]="['/munkalapok', w.id]" class="fw-semibold">{{ w.number }}</a><ff-status [status]="w.status" /><span class="small">{{ w.snapshot.serviceName }} · {{ w.createdAt | huDate }}</span></li>
                } @empty { <li class="ff-muted">Nincs munkalap.</li> }
              </ul>
            </section>
            <section class="ff-card" aria-labelledby="h-events">
              <h2 id="h-events" class="h5">Eseménynapló</h2>
              <ol class="list-unstyled small mb-0" style="max-height: 320px; overflow: auto">
                @for (e of events(); track e.id) { <li class="border-top py-1"><span class="ff-muted">{{ e.at | huDateTime }}</span> · <strong>{{ e.actor.name }}</strong> · {{ e.message }}</li> }
                @empty { <li class="ff-muted">Nincs esemény.</li> }
              </ol>
            </section>
          </div>
        </div>
      }
    </div>
  `,
})
export class SiteDetailPage {
  id = input.required<string>();
  private readonly repo = inject(CustomerRepository);
  private readonly woRepo = inject(WorkOrderRepository);
  private readonly visitRepo = inject(VisitRepository);
  private readonly toast = inject(ToastService);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly id$ = toObservable(this.id);
  protected readonly site = toSignal<Site | null | undefined>(this.id$.pipe(switchMap((id) => this.repo.site(id).pipe(catchError(() => of(null))))));
  protected readonly visits = toSignal(this.id$.pipe(switchMap((id) => this.visitRepo.ofSite(id).pipe(catchError(() => of([] as Visit[]))))), { initialValue: [] as Visit[] });
  protected readonly workOrders = toSignal(this.id$.pipe(switchMap((id) => this.woRepo.bySite(id).pipe(catchError(() => of([] as WorkOrder[]))))), { initialValue: [] as WorkOrder[] });
  protected readonly events = toSignal(this.id$.pipe(switchMap((id) => this.woRepo.siteEvents(id).pipe(catchError(() => of([] as DomainEvent[]))))), { initialValue: [] as DomainEvent[] });
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', Validators.required],
    postalCode: ['', [Validators.required, Validators.pattern(POSTAL_CODE_RE)]],
    city: ['', Validators.required],
    street: ['', Validators.required],
    accessNotes: [''],
  });

  constructor() {
    effect(() => {
      const s = this.site();
      if (s && !this.form.dirty) this.form.reset({ name: s.name, postalCode: s.postalCode, city: s.city, street: s.street, accessNotes: s.accessNotes ?? '' });
    });
  }

  outcome(v: Visit) {
    return v.outcome ? VISIT_OUTCOME_LABELS[v.outcome] : '';
  }

  async save() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const s = this.site()!;
      const v = this.form.getRawValue();
      await this.repo.saveSite({ id: s.id, customerId: s.customerId, customerName: s.customerName, name: v.name.trim(), postalCode: v.postalCode.trim(), city: v.city.trim(), street: v.street.trim(), accessNotes: v.accessNotes.trim() });
      this.form.markAsPristine();
      this.toast.show('Objektum mentve. A már meglévő munkalapok a rögzítéskori címet őrzik.');
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
