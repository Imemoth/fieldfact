import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { WorkOrder } from '@shared';

/** „Ütemezésre vár” várólista (jobb oldali panel, összecsukható; összecsukva is látszik a darabszám). */
@Component({
  selector: 'ff-queue',
  imports: [RouterLink],
  host: { class: 'ff-queue', '[class.collapsed]': 'collapsed()' },
  template: `
    <div class="ff-queue-head">
      <button type="button" class="ff-queue-toggle" (click)="toggleCollapse.emit()" [attr.aria-expanded]="!collapsed()" aria-controls="ff-queue-body"
              [attr.aria-label]="(collapsed() ? 'Várólista kinyitása' : 'Várólista összecsukása') + ', ' + jobs().length + ' ütemezésre váró munka'">
        <i class="bi" [class.bi-chevron-double-right]="!collapsed()" [class.bi-chevron-double-left]="collapsed()" aria-hidden="true"></i>
      </button>
      <h2 id="queue-title" class="ff-queue-title">Ütemezésre vár</h2>
      <span class="ff-count" data-testid="queue-count">{{ jobs().length }}</span>
    </div>
    @if (!collapsed()) {
      <div id="ff-queue-body" class="ff-queue-body">
        @if (scopeNote()) { <p class="small ff-muted mb-2">{{ scopeNote() }}</p> }
        @if (loading()) {
          <p class="ff-muted small"><span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Betöltés…</p>
        } @else {
          <ul class="ff-queue-list" aria-labelledby="queue-title">
            @for (w of jobs(); track w.id) {
              <li class="ff-job" [class.selected]="selectedId() === w.id" [attr.data-job-id]="w.id">
                <div class="ff-job-main">
                  <span class="ff-job-grip" aria-hidden="true" title="Húzd a naptárba" (pointerdown)="dragStart.emit({ job: w, event: $event })"><i class="bi bi-grip-vertical"></i></span>
                  <button type="button" class="ff-job-select" (click)="pick.emit({ job: w, el: $any($event.currentTarget) })" [attr.aria-pressed]="selectedId() === w.id"
                          [attr.aria-label]="w.number + ', ' + w.snapshot.siteName + ', ' + w.snapshot.serviceName + ', ' + w.snapshot.durationMinutes + ' perc – kijelölés, alkalmas kollégák kiemelése'">
                    <span class="ff-job-top"><strong>{{ w.snapshot.serviceName }}</strong><span class="ff-job-dur">{{ w.snapshot.durationMinutes }} perc</span></span>
                    <span class="ff-job-site text-truncate">{{ w.snapshot.siteName }}</span>
                    <span class="ff-job-meta text-truncate">{{ w.number }} · {{ w.snapshot.siteAddress }}</span>
                    @if (w.bookingLinkExpiresAt) { <span class="ff-job-link"><i class="bi bi-envelope-check" aria-hidden="true"></i> Foglalási link kiküldve</span> }
                  </button>
                </div>
                <div class="ff-job-actions">
                  <button type="button" class="btn btn-sm btn-mint" (click)="assign.emit({ job: w, el: $any($event.currentTarget) })">Kiosztás…</button>
                  <button type="button" class="btn btn-sm btn-ff" (click)="place.emit(w)" [attr.aria-pressed]="placingId() === w.id" title="Koppints a naptár egy idősávjára">
                    <i class="bi bi-hand-index" aria-hidden="true"></i> Elhelyezés
                  </button>
                  <a class="btn btn-sm btn-link px-1" [routerLink]="['/munkalapok', w.id]">Munkalap</a>
                </div>
              </li>
            } @empty {
              <li class="ff-muted small py-2">Nincs ütemezésre váró munka{{ scopeNote() ? ' ezen a területen' : '' }}.</li>
            }
          </ul>
        }
      </div>
    }
  `,
})
export class QueueComponent {
  jobs = input.required<WorkOrder[]>();
  loading = input(false);
  collapsed = input(false);
  selectedId = input<string | null>(null);
  placingId = input<string | null>(null);
  scopeNote = input<string>('');

  toggleCollapse = output<void>();
  pick = output<{ job: WorkOrder; el: HTMLElement }>();
  assign = output<{ job: WorkOrder; el: HTMLElement }>();
  place = output<WorkOrder>();
  dragStart = output<{ job: WorkOrder; event: PointerEvent }>();
}
