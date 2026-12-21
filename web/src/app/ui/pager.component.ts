import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';

/** Lapozó és darabszám-összesítő kliensoldali listákhoz. A `page` 0-tól számol; a túlfutó oldalt a lista vágja vissza. */
@Component({
  selector: 'ff-pager',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="d-flex flex-wrap align-items-center gap-2 my-2 small">
      <span class="ff-muted me-auto" data-testid="list-count">
        @if (filtered() !== total()) { Szűrve: <strong>{{ filtered() }}</strong> / {{ total() }} {{ unit() }} }
        @else { Összesen: <strong>{{ total() }}</strong> {{ unit() }} }
        @if (pages() > 1) { · {{ from() }}–{{ to() }}. }
      </span>
      @if (pages() > 1) {
        <nav aria-label="Lapozás" class="d-flex align-items-center gap-1">
          <button type="button" class="btn btn-sm btn-outline-secondary" (click)="page.set(0)" [disabled]="current() === 0" aria-label="Első oldal">«</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" (click)="page.set(current() - 1)" [disabled]="current() === 0">Előző</button>
          <span class="px-2">{{ current() + 1 }} / {{ pages() }}</span>
          <button type="button" class="btn btn-sm btn-outline-secondary" (click)="page.set(current() + 1)" [disabled]="current() >= pages() - 1">Következő</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" (click)="page.set(pages() - 1)" [disabled]="current() >= pages() - 1" aria-label="Utolsó oldal">»</button>
        </nav>
      }
    </div>
  `,
})
export class PagerComponent {
  total = input(0);
  filtered = input(0);
  size = input(50);
  unit = input('tétel');
  page = model(0);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered() / this.size())));
  protected readonly current = computed(() => clampPage(this.page(), this.filtered(), this.size()));
  protected readonly from = computed(() => this.current() * this.size() + 1);
  protected readonly to = computed(() => Math.min(this.filtered(), (this.current() + 1) * this.size()));
}

export function clampPage(page: number, count: number, size: number): number {
  return Math.min(Math.max(0, page), Math.max(0, Math.ceil(count / size) - 1));
}
/** Az aktuális oldal elemei (a szűrés változásakor a túlfutó oldalt visszavágja). */
export function pageOf<T>(list: T[], page: number, size: number): T[] {
  const p = clampPage(page, list.length, size);
  return list.slice(p * size, (p + 1) * size);
}
