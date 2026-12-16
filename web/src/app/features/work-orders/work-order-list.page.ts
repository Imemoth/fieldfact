import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { WORK_ORDER_STATUS_LABELS, matchesSearch, type WorkOrder, type WorkOrderStatus } from '@shared';
import { WorkOrderRepository } from '../../core/ports';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';

@Component({
  selector: 'ff-work-order-list-page',
  imports: [FormsModule, RouterLink, ...UI],
  template: `
    <div class="container-fluid ff-main">
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <h1 class="ff-page-title">Munkalapok</h1>
        <a routerLink="/munkalapok/uj" class="btn btn-mint">+ Új munkalap</a>
      </div>
      <div class="ff-card mb-3 d-flex flex-wrap gap-2">
        <div class="flex-grow-1">
          <label class="visually-hidden" for="q">Keresés</label>
          <input id="q" class="form-control" placeholder="Keresés sorszámra, ügyfélre, objektumra…" [ngModel]="q()" (ngModelChange)="q.set($event)" />
        </div>
        <div>
          <label class="visually-hidden" for="st">Állapot</label>
          <select id="st" class="form-select" [ngModel]="status()" (ngModelChange)="status.set($event)">
            <option value="">Minden állapot</option>
            @for (s of statuses; track s) { <option [value]="s">{{ labels[s] }}</option> }
          </select>
        </div>
      </div>
      @if (error()) { <ff-error [text]="error()!" /> }
      @else if (all() === undefined) { <ff-loading /> }
      @else if (!filtered().length) {
        <ff-empty text="Nincs a szűrésnek megfelelő munkalap."><a routerLink="/munkalapok/uj" class="btn btn-sm btn-primary">Új munkalap</a></ff-empty>
      } @else {
        <div class="table-responsive ff-card p-0">
          <table class="table table-hover align-middle mb-0">
            <thead><tr><th>Sorszám</th><th>Objektum</th><th>Szolgáltatás</th><th>Állapot</th><th>Időpont</th><th>Technikus</th></tr></thead>
            <tbody>
              @for (w of filtered(); track w.id) {
                <tr>
                  <td><a [routerLink]="['/munkalapok', w.id]" class="fw-semibold">{{ w.number }}</a></td>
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
  protected readonly error = signal<string | null>(null);
  protected readonly all = toSignal(
    this.repo.workOrders().pipe(
      catchError((e) => {
        this.error.set(errorText(e));
        return of([] as WorkOrder[]);
      }),
    ),
  );
  protected readonly filtered = computed(() =>
    (this.all() ?? []).filter(
      (w) => (!this.status() || w.status === this.status()) && matchesSearch(`${w.number} ${w.snapshot.customerName} ${w.snapshot.siteName} ${w.snapshot.siteAddress} ${w.snapshot.serviceName}`, this.q()),
    ),
  );
}
