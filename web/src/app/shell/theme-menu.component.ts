import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { PreferencesService } from '../core/preferences.service';
import type { ThemeChoice } from '../core/preferences';
import { ToastService } from '../core/toast.service';

const OPTIONS: { value: ThemeChoice; label: string; icon: string }[] = [
  { value: 'dark', label: 'Sötét', icon: 'bi-moon-stars' },
  { value: 'light', label: 'Világos', icon: 'bi-sun' },
  { value: 'system', label: 'Rendszer', icon: 'bi-circle-half' },
];

/** Személyes megjelenés: témaválasztó a fejlécben + visszaállítás (V11-04). */
@Component({
  selector: 'ff-theme-menu',
  host: { class: 'position-relative', '(document:click)': 'onDocClick($event)', '(keydown.escape)': 'close(true)' },
  template: `
    <button #trigger type="button" class="ff-icon-btn" (click)="toggle()" [attr.aria-expanded]="open()" aria-haspopup="menu" aria-controls="ff-theme-menu" data-testid="theme-menu">
      <i class="bi {{ current().icon }}" aria-hidden="true"></i><span class="ff-label">Téma: {{ current().label }}</span>
      <span class="visually-hidden d-lg-none">Téma: {{ current().label }}</span>
    </button>
    @if (open()) {
      <div id="ff-theme-menu" class="ff-menu" role="menu" tabindex="-1" aria-label="Megjelenés" (keydown)="onKey($event)">
        <div class="ff-menu-label">Téma</div>
        @for (o of options; track o.value) {
          <button type="button" role="menuitemradio" [attr.aria-checked]="prefs.prefs().theme === o.value" (click)="choose(o.value)">
            <i class="bi {{ o.icon }}" aria-hidden="true"></i>{{ o.label }}<i class="bi bi-check2 ff-check" aria-hidden="true"></i>
          </button>
        }
        <div class="ff-menu-sep" role="separator"></div>
        <button type="button" role="menuitem" (click)="reset()"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>Megjelenés visszaállítása</button>
        @if (!prefs.storageOk()) { <p class="small ff-muted px-2 mb-1 mt-1">A böngésző nem engedi menteni a beállítást – a választás csak erre a munkamenetre érvényes.</p> }
      </div>
    }
  `,
})
export class ThemeMenuComponent {
  protected readonly prefs = inject(PreferencesService);
  private readonly toast = inject(ToastService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  protected readonly options = OPTIONS;
  protected readonly open = signal(false);
  protected readonly current = computed(() => OPTIONS.find((o) => o.value === this.prefs.prefs().theme) ?? OPTIONS[0]);

  toggle() {
    this.open.set(!this.open());
    // nyitáskor a fókusz a kiválasztott elemre kerül (menü-minta), Escape / választás után vissza a gombra
    if (this.open())
      setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"], [role^="menuitem"]')?.focus());
  }
  choose(t: ThemeChoice) {
    this.prefs.update({ theme: t });
    this.close(true);
  }
  reset() {
    this.prefs.reset();
    this.toast.show('A megjelenés visszaállt az alapértékre (sötét, vízszintes).');
    this.close(true);
  }
  close(focus = false) {
    if (!this.open()) return;
    this.open.set(false);
    if (focus) this.trigger().nativeElement.focus();
  }
  onDocClick(e: Event) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }
  onKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
    e.preventDefault();
  }
}
