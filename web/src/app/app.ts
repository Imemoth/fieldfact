import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { PreferencesService } from './core/preferences.service';
import { SessionService } from './core/session.service';
import { ToastService } from './core/toast.service';
import { HeaderComponent } from './shell/header.component';
import { SidebarComponent } from './shell/sidebar.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, SidebarComponent, HeaderComponent],
  template: `
    <a class="visually-hidden-focusable position-absolute top-0 start-0 p-2 ff-skip" href="#fo-tartalom">Ugrás a tartalomra</a>
    @if (!session.ready()) {
      <div class="ff-splash" role="status"><span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Betöltés…</div>
    } @else if (showShell()) {
      <div class="ff-app" [class.nav-collapsed]="prefs.prefs().navCollapsed" [class.mobile-open]="mobileOpen()">
        <ff-sidebar id="ff-sidebar" [collapsed]="prefs.prefs().navCollapsed" (toggleCollapse)="toggleNav()" (navigate)="mobileOpen.set(false)" />
        @if (mobileOpen()) { <div class="ff-backdrop" (click)="mobileOpen.set(false)" aria-hidden="true"></div> }
        <div class="ff-content">
          <ff-header (openMenu)="mobileOpen.set(true)" />
          @if (session.has('viewer') && !session.has('dispatcher', 'admin')) {
            <div class="alert alert-info rounded-0 mb-0 py-2 small" role="status"><i class="bi bi-eye me-1" aria-hidden="true"></i>Megtekintő mód: mindent láthatsz, de módosítani nem tudsz.</div>
          }
          <main id="fo-tartalom" tabindex="-1" class="ff-main-area"><router-outlet /></main>
        </div>
      </div>
    } @else {
      <main id="fo-tartalom" tabindex="-1"><router-outlet /></main>
    }
    <div class="toast-container position-fixed bottom-0 end-0 p-3" aria-live="polite" aria-atomic="true">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast show align-items-center border-0 text-bg-{{ t.kind }}" role="status">
          <div class="d-flex">
            <div class="toast-body">{{ t.text }}</div>
            <button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="Bezárás" (click)="toast.dismiss(t.id)"></button>
          </div>
        </div>
      }
    </div>
  `,
  host: { '(document:keydown.escape)': 'mobileOpen.set(false)' },
})
export class App {
  protected readonly session = inject(SessionService);
  protected readonly toast = inject(ToastService);
  /** A téma-effekt az injektálással indul. */
  protected readonly prefs = inject(PreferencesService);
  private readonly router = inject(Router);
  protected readonly mobileOpen = signal(false);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => (e as NavigationEnd).urlAfterRedirects),
    ),
    { initialValue: '' },
  );
  protected readonly showShell = computed(() => !!this.session.user() && !/^\/(foglalas|belepes|jelszo-beallitas)/.test(this.url()));

  protected toggleNav(): void {
    this.prefs.update({ navCollapsed: !this.prefs.prefs().navCollapsed });
  }
}
