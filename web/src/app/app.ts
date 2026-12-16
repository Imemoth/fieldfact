import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { ROLE_LABELS } from '@shared';
import { SessionService } from './core/session.service';
import { ToastService } from './core/toast.service';
import { DevMailboxApi } from './core/ports';

interface NavItem {
  path: string;
  label: string;
  show: () => boolean;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <a class="visually-hidden-focusable position-absolute top-0 start-0 p-2 bg-white" href="#fo-tartalom">Ugrás a tartalomra</a>
    @if (showNav()) {
      <nav class="navbar navbar-expand-lg ff-topbar no-print" aria-label="Fő navigáció">
        <div class="ff-route-motif"></div>
        <div class="container-fluid position-relative">
          <a class="navbar-brand" [routerLink]="session.homeRoute()">FieldFact</a>
          <button class="navbar-toggler" type="button" (click)="menuOpen.set(!menuOpen())" [attr.aria-expanded]="menuOpen()" aria-controls="ff-nav" aria-label="Menü">
            <span class="navbar-toggler-icon"></span>
          </button>
          <div class="collapse navbar-collapse" [class.show]="menuOpen()" id="ff-nav">
            <ul class="navbar-nav me-auto gap-1">
              @for (item of visibleNav(); track item.path) {
                <li class="nav-item"><a class="nav-link" [routerLink]="item.path" routerLinkActive="active" (click)="menuOpen.set(false)">{{ item.label }}</a></li>
              }
            </ul>
            <div class="d-flex align-items-center gap-2 text-white small py-2 py-lg-0">
              <span><strong>{{ session.user()?.displayName }}</strong> · {{ roleText() }}</span>
              <button type="button" class="btn btn-sm btn-outline-light" (click)="session.signOut()">Kilépés</button>
            </div>
          </div>
        </div>
      </nav>
    }
    <main id="fo-tartalom" tabindex="-1">
      <router-outlet />
    </main>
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
})
export class App {
  protected readonly session = inject(SessionService);
  protected readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly mailbox = inject(DevMailboxApi);
  protected readonly menuOpen = signal(false);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => (e as NavigationEnd).urlAfterRedirects),
    ),
    { initialValue: '' },
  );
  protected readonly showNav = computed(() => !!this.session.user() && !/^\/(foglalas|belepes|jelszo-beallitas)/.test(this.url()));
  private readonly nav: NavItem[] = [
    { path: '/szervezes', label: 'Naptár', show: () => this.session.has('dispatcher') },
    { path: '/munkalapok', label: 'Munkalapok', show: () => this.session.has('dispatcher') },
    { path: '/ugyfelek', label: 'Ügyfelek', show: () => this.session.has('dispatcher') },
    { path: '/objektumok', label: 'Objektumok', show: () => this.session.has('dispatcher') },
    { path: '/technikusok', label: 'Technikusok', show: () => this.session.has('dispatcher', 'admin') },
    { path: '/feladataim', label: 'Feladataim', show: () => this.session.has('technician') },
    { path: '/admin/munkatarsak', label: 'Munkatársak', show: () => this.session.has('admin') },
    { path: '/admin/beallitasok', label: 'Beállítások', show: () => this.session.has('admin') },
    { path: '/fejleszto/levelek', label: 'Levélnézet (teszt)', show: () => this.mailbox.enabled },
  ];
  protected readonly visibleNav = computed(() => {
    this.session.roles();
    return this.nav.filter((n) => n.show());
  });
  protected readonly roleText = computed(() => this.session.roles().map((r) => ROLE_LABELS[r]).join(', '));
}
