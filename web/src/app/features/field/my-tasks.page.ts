import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { formatLocalDateHu, formatWeekdayHu, localDateOf, startOfLocalDay, type Visit } from '@shared';
import { VisitRepository } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { UI } from '../../ui/ui';

/** Technikus mobil kezdőképernyő: következő feladat + napi lista (R-19). */
@Component({
  selector: 'ff-my-tasks-page',
  imports: [RouterLink, ...UI],
  template: `
    <div class="container ff-main" style="max-width: 640px">
      <h1 class="ff-page-title mb-3">Feladataim</h1>
      @if (visits() === undefined) { <ff-loading /> }
      @else if (failed()) { <ff-error text="A feladatok nem tölthetők be. Ellenőrizd a kapcsolatot, majd frissítsd az oldalt." /> }
      @else {
        @if (next(); as n) {
          <a class="d-block text-decoration-none mb-4" [routerLink]="['/feladataim', n.id]" [attr.aria-label]="'Következő feladat: ' + n.snapshot.siteName">
            <div class="ff-next-card">
              <div class="ff-route-motif"></div>
              <div class="position-relative">
                <div class="small text-uppercase" style="color: var(--ff-mint)">{{ n.status === 'in_progress' ? 'Folyamatban' : 'Következő feladat' }}</div>
                <div class="fs-4 fw-bold">{{ n.start | huTime }}–{{ n.end | huTime }}</div>
                <div class="small mb-2">{{ n.start | huDate }}</div>
                <div class="fw-semibold">{{ n.snapshot.siteName }}</div>
                <div class="small">{{ n.snapshot.siteAddress }}</div>
                <div class="small mt-1" style="color: var(--ff-mint-light)">{{ n.snapshot.serviceName }} · {{ n.workOrderNumber }}</div>
              </div>
            </div>
          </a>
        }
        @for (g of groups(); track g.date) {
          <h2 class="h6 mt-3 text-capitalize">{{ g.label }}</h2>
          <div class="list-group mb-2">
            @for (v of g.visits; track v.id) {
              <a class="list-group-item list-group-item-action ff-touch" [routerLink]="['/feladataim', v.id]">
                <div class="d-flex justify-content-between gap-2"><strong>{{ v.start | huTime }}–{{ v.end | huTime }}</strong><ff-status [status]="v.status" kind="visit" /></div>
                <div>{{ v.snapshot.siteName }}</div>
                <div class="small ff-muted">{{ v.snapshot.serviceName }}</div>
              </a>
            }
          </div>
        } @empty {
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
  protected readonly next = computed(() => (this.visits() ?? []).find((v) => v.status === 'in_progress') ?? (this.visits() ?? []).find((v) => v.status === 'scheduled'));
  protected readonly groups = computed(() => {
    const today = localDateOf(Date.now());
    const map = new Map<string, Visit[]>();
    for (const v of this.visits() ?? []) {
      const d = localDateOf(+v.start);
      map.set(d, [...(map.get(d) ?? []), v]);
    }
    return [...map.entries()].map(([date, visits]) => ({ date, visits, label: date === today ? `Ma – ${formatLocalDateHu(date)}` : `${formatWeekdayHu(date)} – ${formatLocalDateHu(date)}` }));
  });
}
