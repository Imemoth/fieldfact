import { Component, computed, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of, switchMap, tap } from 'rxjs';
import { addDays, formatLocalDateHu, formatWeekdayHu, localDateOf, startOfLocalDay, startOfWeek, type LocalDate, type Visit } from '@shared';
import { CatalogRepository, StaffRepository, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { CalendarComponent } from './calendar.component';

@Component({
  selector: 'ff-dispatch-page',
  imports: [FormsModule, RouterLink, CalendarComponent, ...UI],
  template: `
    <div class="container-fluid ff-main">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 class="ff-page-title">Munkaszervezés</h1>
        <a routerLink="/munkalapok/uj" class="btn btn-mint">+ Új munkalap</a>
      </div>
      <div class="row g-3">
        <section class="col-xl-9" aria-labelledby="cal-title">
          <div class="ff-card mb-3">
            <div class="d-flex flex-wrap gap-2 align-items-end">
              <div class="btn-group" role="group" aria-label="Nézet">
                <button type="button" class="btn" [class.btn-primary]="mode() === 'day'" [class.btn-outline-primary]="mode() !== 'day'" (click)="mode.set('day')" [attr.aria-pressed]="mode() === 'day'">Nap</button>
                <button type="button" class="btn" [class.btn-primary]="mode() === 'week'" [class.btn-outline-primary]="mode() !== 'week'" (click)="mode.set('week')" [attr.aria-pressed]="mode() === 'week'">Hét</button>
              </div>
              <div class="btn-group" role="group" aria-label="Lapozás">
                <button type="button" class="btn btn-outline-secondary" (click)="shift(-1)" aria-label="Előző">‹</button>
                <button type="button" class="btn btn-outline-secondary" (click)="today()">Ma</button>
                <button type="button" class="btn btn-outline-secondary" (click)="shift(1)" aria-label="Következő">›</button>
              </div>
              <div>
                <label class="form-label small mb-0" for="cal-date">Dátum</label>
                <input id="cal-date" type="date" class="form-control" [ngModel]="date()" (ngModelChange)="date.set($event || date())" />
              </div>
              <div>
                <label class="form-label small mb-0" for="f-tech">Technikus</label>
                <select id="f-tech" class="form-select" [ngModel]="techFilter()" (ngModelChange)="techFilter.set($event)">
                  <option value="">Mindenki</option>
                  @for (t of technicians(); track t.uid) { <option [value]="t.uid">{{ t.displayName }}</option> }
                </select>
              </div>
              <div>
                <label class="form-label small mb-0" for="f-area">Terület</label>
                <select id="f-area" class="form-select" [ngModel]="areaFilter()" (ngModelChange)="areaFilter.set($event)">
                  <option value="">Minden terület</option>
                  @for (a of areas(); track a.id) { <option [value]="a.id">{{ a.name }}</option> }
                </select>
              </div>
            </div>
          </div>
          <h2 id="cal-title" class="h5">{{ title() }}</h2>
          @if (error()) {
            <ff-error [text]="error()!" />
          } @else if (visits() === undefined) {
            <ff-loading />
          } @else {
            <ff-calendar [mode]="mode()" [date]="date()" [weekDates]="weekDates()" [technicians]="visibleTechs()" [visits]="visibleVisits()" />
          }
        </section>
        <aside class="col-xl-3" aria-labelledby="unsched-title">
          <div class="ff-card">
            <h2 id="unsched-title" class="h5 d-flex justify-content-between">Ütemezésre vár <span class="badge text-bg-warning">{{ unscheduled()?.length ?? '…' }}</span></h2>
            @if (unscheduled() === undefined) {
              <ff-loading />
            } @else {
              <ul class="list-unstyled mb-0">
                @for (w of unscheduled(); track w.id) {
                  <li class="border-top py-2">
                    <a [routerLink]="['/munkalapok', w.id]" class="fw-semibold">{{ w.number }}</a>
                    <div class="small">{{ w.snapshot.siteName }}</div>
                    <div class="small ff-muted">{{ w.snapshot.serviceName }} · {{ w.snapshot.durationMinutes }} perc</div>
                    @if (w.bookingLinkExpiresAt) { <div class="small text-success">Foglalási link kiküldve</div> }
                  </li>
                } @empty {
                  <li class="ff-muted small">Nincs ütemezésre váró munka.</li>
                }
              </ul>
            }
          </div>
        </aside>
      </div>
    </div>
  `,
})
export class DispatchPage {
  private readonly staff = inject(StaffRepository);
  private readonly catalog = inject(CatalogRepository);
  private readonly visitRepo = inject(VisitRepository);
  private readonly woRepo = inject(WorkOrderRepository);

  protected readonly mode = signal<'day' | 'week'>('day');
  protected readonly date = signal<LocalDate>(localDateOf(Date.now()));
  protected readonly techFilter = signal('');
  protected readonly areaFilter = signal('');
  protected readonly error = signal<string | null>(null);

  protected readonly technicians = toSignal(this.staff.technicians(), { initialValue: [] });
  protected readonly areas = toSignal(this.catalog.areas(), { initialValue: [] });
  protected readonly unscheduled = toSignal(this.woRepo.workOrders('unscheduled'));

  protected readonly weekDates = computed(() => {
    const mon = startOfWeek(this.date());
    return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  });
  private readonly range = computed(() => {
    const from = this.mode() === 'day' ? this.date() : this.weekDates()[0];
    const to = addDays(from, this.mode() === 'day' ? 1 : 7);
    return { from: new Date(startOfLocalDay(from)), to: new Date(startOfLocalDay(to)) };
  });
  protected readonly visits = toSignal<Visit[] | undefined>(
    toObservable(this.range).pipe(
      tap(() => this.error.set(null)),
      switchMap((r) =>
        this.visitRepo.inRange(r.from, r.to).pipe(
          catchError((e) => {
            this.error.set(errorText(e));
            return of([] as Visit[]);
          }),
        ),
      ),
    ),
  );
  protected readonly visibleTechs = computed(() => {
    const area = this.areaFilter();
    const tech = this.techFilter();
    return this.technicians().filter((t) => t.active && (!tech || t.uid === tech) && (!area || t.areaIds.includes(area)));
  });
  protected readonly visibleVisits = computed(() => {
    const area = this.areas().find((a) => a.id === this.areaFilter());
    const tech = this.techFilter();
    return (this.visits() ?? []).filter((v) => (!tech || v.technicianId === tech) && (!area || area.postalCodes.includes(v.postalCode)));
  });
  protected readonly title = computed(() =>
    this.mode() === 'day'
      ? `${formatLocalDateHu(this.date())} (${formatWeekdayHu(this.date())})`
      : `${formatLocalDateHu(this.weekDates()[0])} – ${formatLocalDateHu(this.weekDates()[6])}`,
  );

  shift(dir: number) {
    this.date.set(addDays(this.date(), dir * (this.mode() === 'day' ? 1 : 7)));
  }
  today() {
    this.date.set(localDateOf(Date.now()));
  }
}
