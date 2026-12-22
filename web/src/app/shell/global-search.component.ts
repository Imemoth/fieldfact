import { Component, ElementRef, computed, inject, signal, type OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { combineLatest, type Subscription } from 'rxjs';
import { externalSearchText, matchesSearch, type Customer, type Site, type WorkOrder } from '@shared';
import { CustomerRepository, WorkOrderRepository } from '../core/ports';

interface Hit {
  group: 'Munkalapok' | 'Objektumok' | 'Ügyfelek';
  label: string;
  sub: string;
  url: string[];
  icon: string;
}

/**
 * Fejléc-keresés munkaszervezőnek (V11-05, terv S14): csak a már jogosult adatokból,
 * első fókuszkor tölt be, és leiratkozik, amikor a kereső bezárul.
 */
@Component({
  selector: 'ff-global-search',
  host: { class: 'ff-search', '(document:click)': 'onDocClick($event)' },
  template: `
    <label for="ff-global-search" class="visually-hidden">Globális kereső: munkalapszám, objektum vagy ügyfél</label>
    <i class="bi bi-search ff-search-icon" aria-hidden="true"></i>
    <input id="ff-global-search" type="search" class="form-control ff-search-input" placeholder="Keresés: munkalapszám, objektum, ügyfél…" autocomplete="off"
           role="combobox" aria-autocomplete="list" [attr.aria-expanded]="showResults()" aria-controls="ff-search-list" [attr.aria-activedescendant]="activeId()"
           [value]="q()" (input)="onInput($event)" (focus)="onFocus()" (keydown)="onKey($event)" />
    @if (showResults()) {
      <div class="ff-search-results" id="ff-search-list" role="listbox" aria-label="Találatok">
        @if (loading()) { <div class="ff-search-item ff-muted">Betöltés…</div> }
        @else if (!hits().length) { <div class="ff-search-item ff-muted">Nincs találat erre: „{{ q() }}”.</div> }
        @for (h of hits(); track h.url.join('/'); let i = $index) {
          @if (i === 0 || hits()[i - 1].group !== h.group) { <div class="ff-search-group" role="presentation">{{ h.group }}</div> }
          <div class="ff-search-item" role="option" [id]="'ff-hit-' + i" [attr.aria-selected]="i === active()" tabindex="-1" (mousedown)="$event.preventDefault()" (click)="go(h)" (keydown.enter)="go(h)">
            <i class="bi {{ h.icon }}" aria-hidden="true"></i>
            <span class="text-truncate"><strong>{{ h.label }}</strong> <span class="ff-muted small">{{ h.sub }}</span></span>
          </div>
        }
      </div>
    }
  `,
})
export class GlobalSearchComponent implements OnDestroy {
  private readonly woRepo = inject(WorkOrderRepository);
  private readonly customers = inject(CustomerRepository);
  private readonly router = inject(Router);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly q = signal('');
  protected readonly open = signal(false);
  protected readonly active = signal(0);
  private readonly data = signal<{ wos: WorkOrder[]; sites: Site[]; customers: Customer[] } | null>(null);
  private sub?: Subscription;

  protected readonly loading = computed(() => this.data() === null);
  protected readonly showResults = computed(() => this.open() && this.q().trim().length >= 2);
  protected readonly activeId = computed(() => (this.showResults() && this.hits().length ? 'ff-hit-' + this.active() : null));
  protected readonly hits = computed<Hit[]>(() => {
    const q = this.q().trim();
    const d = this.data();
    if (!d || q.length < 2) return [];
    const wos = d.wos
      .filter((w) => matchesSearch(`${w.number} ${w.snapshot.siteName} ${w.snapshot.customerName} ${w.snapshot.serviceName} ${externalSearchText(w)}`, q))
      .slice(0, 6)
      .map<Hit>((w) => ({ group: 'Munkalapok', label: w.number, sub: `${w.snapshot.siteName} · ${w.snapshot.serviceName}`, url: ['/munkalapok', w.id], icon: 'bi-file-earmark-text' }));
    const sites = d.sites
      .filter((s) => matchesSearch(`${s.name} ${s.customerName} ${s.postalCode} ${s.city} ${s.street}`, q))
      .slice(0, 5)
      .map<Hit>((s) => ({ group: 'Objektumok', label: s.name, sub: `${s.postalCode} ${s.city}, ${s.street}`, url: ['/objektumok', s.id], icon: 'bi-stack' }));
    const custs = d.customers
      .filter((c) => matchesSearch(c.name, q))
      .slice(0, 5)
      .map<Hit>((c) => ({ group: 'Ügyfelek', label: c.name, sub: '', url: ['/ugyfelek', c.id], icon: 'bi-people' }));
    return [...wos, ...sites, ...custs];
  });

  onFocus() {
    this.open.set(true);
    this.ensureData();
  }
  /** Adatok feliratkozása, ha még (vagy bezárás után újra) nincs; a fókusz a mezőben maradhat bezáráskor is. */
  private ensureData() {
    if (!this.sub) {
      this.sub = combineLatest([this.woRepo.workOrders(), this.customers.sites(), this.customers.customers()]).subscribe({
        next: ([wos, sites, customers]) => this.data.set({ wos, sites, customers }),
        error: () => this.data.set({ wos: [], sites: [], customers: [] }),
      });
    }
  }
  onInput(e: Event) {
    this.q.set((e.target as HTMLInputElement).value);
    this.active.set(0);
    this.open.set(true);
    this.ensureData();
  }
  onKey(e: KeyboardEvent) {
    const n = this.hits().length;
    if (e.key === 'ArrowDown' && n) { this.active.set((this.active() + 1) % n); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && n) { this.active.set((this.active() - 1 + n) % n); e.preventDefault(); }
    else if (e.key === 'Enter' && n) { this.go(this.hits()[this.active()]); e.preventDefault(); }
    else if (e.key === 'Escape') { this.closeAll(); }
  }
  go(h: Hit) {
    this.closeAll();
    this.q.set('');
    void this.router.navigate(h.url);
  }
  onDocClick(e: Event) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.closeAll();
  }
  private closeAll() {
    this.open.set(false);
    this.sub?.unsubscribe();
    this.sub = undefined;
    this.data.set(null);
  }
  ngOnDestroy() {
    this.sub?.unsubscribe();
  }
}
