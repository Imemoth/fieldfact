/** Közös, kis felületi elemek: állapotdobozok, státuszjelvény, formázó pipe-ok. */
import { Component, Pipe, input, output, type PipeTransform } from '@angular/core';
import { WORK_ORDER_STATUS_LABELS, VISIT_STATUS_LABELS, formatDateHu, formatDateTimeHu, formatRangeHu, formatTimeHu, type VisitStatus, type WorkOrderStatus } from '@shared';

@Component({
  selector: 'ff-loading',
  template: `<div class="d-flex align-items-center gap-2 ff-muted py-3" role="status" aria-live="polite">
    <span class="spinner-border spinner-border-sm" aria-hidden="true"></span><span>{{ text() }}</span>
  </div>`,
})
export class LoadingComponent {
  text = input('Betöltés…');
}

@Component({
  selector: 'ff-empty',
  template: `<div class="text-center ff-muted py-4 px-2 border rounded-3 bg-white">
    <p class="mb-2">{{ text() }}</p>
    <ng-content />
  </div>`,
})
export class EmptyComponent {
  text = input.required<string>();
}

@Component({
  selector: 'ff-error',
  template: `<div class="alert alert-danger d-flex justify-content-between align-items-start gap-2" role="alert">
    <span>{{ text() }}</span>
    @if (retryable()) {
      <button type="button" class="btn btn-sm btn-outline-danger" (click)="retry.emit()">Újra</button>
    }
  </div>`,
})
export class ErrorComponent {
  text = input.required<string>();
  retryable = input(false);
  retry = output<void>();
}

@Component({
  selector: 'ff-status',
  template: `<span class="badge rounded-pill ff-status-{{ status() }}">{{ label() }}</span>`,
})
export class StatusBadgeComponent {
  status = input.required<WorkOrderStatus | VisitStatus>();
  kind = input<'workOrder' | 'visit'>('workOrder');
  label() {
    const s = this.status();
    return this.kind() === 'visit' ? VISIT_STATUS_LABELS[s as VisitStatus] : WORK_ORDER_STATUS_LABELS[s as WorkOrderStatus];
  }
}

@Pipe({ name: 'huDate' })
export class HuDatePipe implements PipeTransform {
  transform(v: Date | number | null | undefined): string {
    return v == null ? '–' : formatDateHu(v);
  }
}
@Pipe({ name: 'huTime' })
export class HuTimePipe implements PipeTransform {
  transform(v: Date | number | null | undefined): string {
    return v == null ? '–' : formatTimeHu(v);
  }
}
@Pipe({ name: 'huDateTime' })
export class HuDateTimePipe implements PipeTransform {
  transform(v: Date | number | null | undefined): string {
    return v == null ? '–' : formatDateTimeHu(v);
  }
}
@Pipe({ name: 'huRange' })
export class HuRangePipe implements PipeTransform {
  transform(start: Date | number | null | undefined, end: Date | number | null | undefined): string {
    return start == null || end == null ? '–' : formatRangeHu(start, end);
  }
}

export { MapLinkComponent } from './map-link.component';
export { PagerComponent, pageOf } from './pager.component';
import { PagerComponent } from './pager.component';
import { MapLinkComponent } from './map-link.component';
import { LinkedTextComponent } from './linked-text.component';
export const UI = [LinkedTextComponent, MapLinkComponent, PagerComponent, LoadingComponent, EmptyComponent, ErrorComponent, StatusBadgeComponent, HuDatePipe, HuTimePipe, HuDateTimePipe, HuRangePipe];

/** Fájl letöltése a böngészőben. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Base64 tartalomból letölthető Blob (PDF, levélmelléklet). */
export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
