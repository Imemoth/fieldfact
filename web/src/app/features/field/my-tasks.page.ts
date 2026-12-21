import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { describeVisitConflict, formatLocalDateHu, formatWeekdayHu, localDateOf, startOfLocalDay, visitConflicts, type Visit } from '@shared';
import { VisitRepository } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

/** Technikus mobil kezdőképernyő: következő feladat + napi lista (R-19). */
@Component({
  selector: 'ff-my-tasks-page',
  imports: [RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main ff-field" style="max-width: 640px">
      <ff-page-header title="Feladataim" [description]="todayLabel" />
      @if (visits() === undefined) { <ff-loading /> }
      @else if (failed()) { <ff-error text="A feladatok nem tölthetők be. Ellenőrizd a kapcsolatot, majd frissítsd az oldalt." /> }
      @else {
        @if (conflictCount()) {
          <div class="alert alert-danger d-flex gap-2 align-items-start" role="alert" data-testid="my-conflicts">
            <i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>
            <div><strong>{{ conflictCount() }} feladatod ütközik</strong> egy másikkal (az időpontok fedik egymást, vagy nem fér közéjük az utazás). Egyeztess a munkaszervezővel.</div>
          </div>
        }
        @if (next(); as n) {
          <a class="d-block text-decoration-none mb-4 ff-next-link" [routerLink]="['/feladataim', n.id]" [attr.aria-label]="'Következő feladat: ' + n.snapshot.siteName + ', ' + (n.start | huDate) + ' ' + (n.start | huTime)">
            <div class="ff-next-card">
              <div class="ff-route-motif"></div>
              <div class="position-relative">
                <div class="ff-next-kicker">{{ n.status === 'in_progress' ? 'Folyamatban' : 'Következő feladat' }}</div>
                <div class="ff-next-time">{{ n.start | huTime }}–{{ n.end | huTime }}</div>
                <div class="ff-next-date">{{ dayName(n.start) }}</div>
                <div class="ff-next-site">{{ n.snapshot.siteName }}</div>
                <div class="ff-next-address"><i class="bi bi-geo-alt me-1" aria-hidden="true"></i>{{ n.snapshot.siteAddress }}</div>
                <div class="ff-next-meta">{{ n.snapshot.serviceName }} · {{ n.workOrderNumber }}</div>
                @if (conflictText(n); as ct) { <div class="small text-danger fw-semibold mt-1"><i class="bi bi-exclamation-triangle-fill me-1" aria-hidden="true"></i>{{ ct }}</div> }
                <div class="ff-next-cta">{{ n.status === 'in_progress' ? 'Munkalap folytatása' : 'Részletek és indítás' }} <i class="bi bi-arrow-right" aria-hidden="true"></i></div>
              </div>
            </div>
          </a>
        }
        <section aria-labelledby="t-today" class="mb-3">
          <h2 id="t-today" class="ff-section-title">Ma · {{ todayCount() }} feladat</h2>
          @if (today().length) {
            <div class="list-group">
              @for (v of today(); track v.id) {
                <a class="list-group-item list-group-item-action ff-task-item" [routerLink]="['/feladataim', v.id]">
                  <div class="d-flex justify-content-between gap-2"><strong class="ff-tnum">{{ v.start | huTime }}–{{ v.end | huTime }}</strong><ff-status [status]="v.status" kind="visit" /></div>
                  <div class="fw-semibold">{{ v.snapshot.siteName }}</div>
                  <div class="small ff-muted">{{ v.snapshot.siteAddress }} · {{ v.snapshot.serviceName }}</div>
                  @if (conflictText(v); as ct) { <div class="small text-danger fw-semibold mt-1" data-testid="task-conflict"><i class="bi bi-exclamation-triangle-fill me-1" aria-hidden="true"></i>{{ ct }}</div> }
                </a>
              }
            </div>
          } @else { <p class="ff-muted small mb-0">Mára nincs több feladatod.</p> }
        </section>
        @for (g of upcoming(); track g.date) {
          <section class="mb-3" [attr.aria-label]="g.label">
            <h2 class="ff-section-title">{{ g.label }}</h2>
            <div class="list-group">
              @for (v of g.visits; track v.id) {
                <a class="list-group-item list-group-item-action ff-task-item" [routerLink]="['/feladataim', v.id]">
                  <div class="d-flex justify-content-between gap-2"><strong class="ff-tnum">{{ v.start | huTime }}–{{ v.end | huTime }}</strong><ff-status [status]="v.status" kind="visit" /></div>
                  <div class="fw-semibold">{{ v.snapshot.siteName }}</div>
                  <div class="small ff-muted">{{ v.snapshot.siteAddress }} · {{ v.snapshot.serviceName }}</div>
                  @if (conflictText(v); as ct) { <div class="small text-danger fw-semibold mt-1" data-testid="task-conflict"><i class="bi bi-exclamation-triangle-fill me-1" aria-hidden="true"></i>{{ ct }}</div> }
                </a>
              }
            </div>
          </section>
        }
        @if (!visits()!.length) {
          <ff-empty text="Nincs ütemezett feladatod." />
        }
      }
    </div>
  `,
})
export class MyTasksPage {
  private readonly repo = inject(VisitRepository);
  private readonly session = inject(SessionService);
  protected failed = () => this.loadFailed;
  private loadFailed = false;
  protected readonly visits = toSignal(
    this.repo.mine(this.session.user()!.uid, new Date(startOfLocalDay(localDateOf(Date.now())))).pipe(
      catchError(() => {
        this.loadFailed = true;
        return of([] as Visit[]);
      }),
    ),
  );
  private readonly conflicts = computed(() => visitConflicts(this.visits() ?? []));
  protected readonly conflictCount = computed(() => this.conflicts().size);
  protected conflictText(v: Visit): string {
    const c = this.conflicts().get(v.id);
    return c ? describeVisitConflict(c) : '';
  }
  protected readonly next = computed(() => (this.visits() ?? []).find((v) => v.status === 'in_progress') ?? (this.visits() ?? []).find((v) => v.status === 'scheduled'));
  private readonly todayDate = localDateOf(Date.now());
  protected readonly todayLabel = `Ma: ${formatLocalDateHu(this.todayDate)}, ${formatWeekdayHu(this.todayDate)}`;
  protected readonly today = computed(() => (this.visits() ?? []).filter((v) => localDateOf(+v.start) === this.todayDate));
  protected readonly todayCount = computed(() => this.today().length);
  /** A következő napok, naponként csoportosítva. */
  protected readonly upcoming = computed(() => {
    const map = new Map<string, Visit[]>();
    for (const v of this.visits() ?? []) {
      const d = localDateOf(+v.start);
      if (d === this.todayDate) continue;
      map.set(d, [...(map.get(d) ?? []), v]);
    }
    return [...map.entries()].map(([date, visits]) => ({ date, visits, label: `${formatWeekdayHu(date)} · ${formatLocalDateHu(date)}` }));
  });
  protected dayName(d: Date) {
    const ld = localDateOf(+d);
    return ld === this.todayDate ? `Ma, ${formatLocalDateHu(ld)}` : `${formatWeekdayHu(ld)}, ${formatLocalDateHu(ld)}`;
  }
}
