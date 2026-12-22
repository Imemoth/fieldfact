import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { WORK_ORDER_STATUS_LABELS, externalSearchText, matchesSearch, type WorkOrder, type WorkOrderStatus } from '@shared';
import { WorkOrderRepository } from '../../core/ports';
import { errorText } from '../../core/errors';
import { UI, pageOf } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-work-order-list-page',
  imports: [FormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container-fluid ff-main">
      <ff-page-header title="Munkalapok" description="Minden munkalap állapot szerint szűrhetően; a sorszámra kattintva nyílik az adatlap.">
        <a routerLink="/munkalapok/uj" class="btn btn-mint">+ Új munkalap</a>
      </ff-page-header>
      <div class="ff-card ff-filterbar mb-3 d-flex flex-wrap gap-2">
        <div class="flex-grow-1">
          <label class="visually-hidden" for="q">Keresés</label>
          <input id="q" class="form-control" placeholder="Keresés sorszámra, MiniCRM-számra, ügyfélre, címre…" [ngModel]="q()" (ngModelChange)="q.set($event); page.set(0)" />
        </div>
        <div>
          <label class="visually-hidden" for="st">Állapot</label>
          <select id="st" class="form-select" [ngModel]="status()" (ngModelChange)="status.set($event); page.set(0)">
            <option value="">Minden állapot</option>
            @for (s of statuses; track s) { <option [value]="s">{{ labels[s] }}</option> }
          </select>
        </div>
        <div>
          <label class="visually-hidden" for="tech">Technikus</label>
          <select id="tech" class="form-select" [ngModel]="tech()" (ngModelChange)="tech.set($event); page.set(0)">
            <option value="">Minden technikus</option>
            <option value="__none">Nincs technikus</option>
            @for (t of techOptions(); track t.id) { <option [value]="t.id">{{ t.name }}</option> }
          </select>
        </div>
      </div>
      @if (error()) { <ff-error [text]="error()!" /> }
      @else if (all() === undefined) { <ff-loading /> }
      @else if (!filtered().length) {
        <ff-empty text="Nincs a szűrésnek megfelelő munkalap."><a routerLink="/munkalapok/uj" class="btn btn-sm btn-primary">Új munkalap</a></ff-empty>
      } @else {
        <ff-pager [total]="all()!.length" [filtered]="filtered().length" [size]="pageSize" unit="munkalap" [(page)]="page" />
        <div class="table-responsive ff-card p-0">
          <table class="table table-hover align-middle mb-0">
            <thead><tr><th>Sorszám</th><th>Objektum</th><th>Szolgáltatás</th><th>Állapot</th><th>Időpont</th><th>Technikus</th></tr></thead>
            <tbody>
              @for (w of paged(); track w.id) {
                <tr>
                  <td class="text-nowrap"><a [routerLink]="['/munkalapok', w.id]" class="fw-semibold">{{ w.number }}</a></td>
                  <td>{{ w.snapshot.siteName }}<div class="small ff-muted">{{ w.snapshot.customerName }}</div></td>
                  <td>{{ w.snapshot.serviceName }}</td>
                  <td><ff-status [status]="w.status" /></td>
                  <td>{{ w.activeVisitStart | huDateTime }}</td>
                  <td>{{ w.activeTechnicianName || '–' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <ff-pager [total]="all()!.length" [filtered]="filtered().length" [size]="pageSize" unit="munkalap" [(page)]="page" />
      }
    </div>
  `,
})
export class WorkOrderListPage {
  private readonly repo = inject(WorkOrderRepository);
  protected readonly labels = WORK_ORDER_STATUS_LABELS;
  protected readonly statuses = Object.keys(WORK_ORDER_STATUS_LABELS) as WorkOrderStatus[];
  protected readonly q = signal('');
  protected readonly status = signal('');
  protected readonly tech = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly all = toSignal(
    this.repo.workOrders().pipe(
      catchError((e) => {
        this.error.set(errorText(e));
        return of([] as WorkOrder[]);
      }),
    ),
  );
  protected readonly pageSize = 50;
  protected readonly page = signal(0);
  protected readonly paged = computed(() => pageOf(this.filtered(), this.page(), this.pageSize));
  /** A munkalapokon szereplő technikusok, név szerint. */
  protected readonly techOptions = computed(() => {
    const m = new Map<string, string>();
    for (const w of this.all() ?? []) if (w.activeTechnicianId) m.set(w.activeTechnicianId, w.activeTechnicianName || w.activeTechnicianId);
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'hu'));
  });
  private readonly techMatch = (w: WorkOrder) => {
    const t = this.tech();
    return !t || (t === '__none' ? !w.activeTechnicianId : w.activeTechnicianId === t);
  };
  protected readonly filtered = computed(() =>
    (this.all() ?? []).filter(
      (w) => (!this.status() || w.status === this.status()) && this.techMatch(w) && matchesSearch(`${w.number} ${w.snapshot.customerName} ${w.snapshot.siteName} ${w.snapshot.siteAddress} ${w.snapshot.serviceName} ${externalSearchText(w)}`, this.q()),
    ),
  );
}
