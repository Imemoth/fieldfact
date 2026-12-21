import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ROLE_LABELS } from '@shared';
import { DevMailboxApi } from '../core/ports';
import { SessionService } from '../core/session.service';
import { environment } from '../../environments/environment';
import { BrandMarkComponent, MonogramComponent } from './brand';

interface NavItem {
  path: string;
  label: string;
  icon: string;
  show: () => boolean;
}

/** Petrol oldalsáv – mindkét témában sötét marad (data-bs-theme="dark"). */
@Component({
  selector: 'ff-sidebar',
  imports: [RouterLink, RouterLinkActive, BrandMarkComponent, MonogramComponent],
  host: { class: 'ff-sidebar', 'data-bs-theme': 'dark', role: 'navigation', 'aria-label': 'Fő navigáció' },
  template: `
    <a class="ff-brand" [routerLink]="session.homeRoute()" (click)="navigate.emit()"><ff-brand-mark /><span class="ff-brand-name">FieldFact</span></a>
    <div class="ff-org" [title]="org"><i class="bi bi-buildings" aria-hidden="true"></i><span class="ff-org-name">{{ org }}</span></div>
    <ul class="ff-nav">
      @for (item of items(); track item.path) {
        <li>
          <a [routerLink]="item.path" routerLinkActive="active" [attr.title]="collapsed() ? item.label : null" (click)="navigate.emit()">
            <i class="bi {{ item.icon }}" aria-hidden="true"></i><span class="ff-label">{{ item.label }}</span>
          </a>
        </li>
      }
    </ul>
    <div class="ff-side-spacer">
      <svg class="ff-side-motif" viewBox="0 0 260 70" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 30 C 50 0, 90 10, 110 30 S 170 70, 200 45 S 240 20, 260 15" fill="none" stroke="#5EEAD4" stroke-width="2" stroke-dasharray="2 7" stroke-linecap="round" />
        <circle cx="110" cy="30" r="4" fill="#5EEAD4" /><circle cx="200" cy="45" r="4" fill="#5EEAD4" />
      </svg>
    </div>
    <div class="ff-side-footer">
      @if (session.has('admin')) {
        <a class="ff-side-btn" routerLink="/admin/beallitasok" routerLinkActive="active" [attr.title]="collapsed() ? 'Rendszerbeállítások' : null" (click)="navigate.emit()">
          <i class="bi bi-gear" aria-hidden="true"></i><span class="ff-label">Rendszerbeállítások</span>
        </a>
      }
      <button type="button" class="ff-side-btn ff-collapse-toggle" (click)="toggleCollapse.emit()" [attr.aria-expanded]="!collapsed()" aria-controls="ff-sidebar">
        <i class="bi" [class.bi-chevron-double-left]="!collapsed()" [class.bi-chevron-double-right]="collapsed()" aria-hidden="true"></i>
        <span class="ff-label">{{ collapsed() ? 'Oldalsáv kinyitása' : 'Oldalsáv összecsukása' }}</span>
        @if (collapsed()) { <span class="visually-hidden">Oldalsáv kinyitása</span> }
      </button>
      <div class="ff-side-user">
        <ff-monogram [name]="session.user()?.displayName ?? ''" />
        <div class="ff-side-user-text"><strong class="d-block text-truncate">{{ session.user()?.displayName }}</strong><small>{{ roleText() }}</small></div>
      </div>
      <button type="button" class="ff-side-btn" (click)="session.signOut()" [attr.title]="collapsed() ? 'Kilépés' : null">
        <i class="bi bi-box-arrow-left" aria-hidden="true"></i><span class="ff-label">Kilépés</span>
      </button>
    </div>
  `,
})
export class SidebarComponent {
  protected readonly session = inject(SessionService);
  private readonly mailbox = inject(DevMailboxApi);
  collapsed = input(false);
  toggleCollapse = output<void>();
  navigate = output<void>();
  protected readonly org = environment.organizationName;

  private readonly nav: NavItem[] = [
    { path: '/szervezes', label: 'Naptár', icon: 'bi-calendar3', show: () => this.session.has('dispatcher', 'viewer') },
    { path: '/terkep', label: 'Térkép', icon: 'bi-map', show: () => this.session.has('dispatcher', 'viewer') },
    { path: '/munkalapok', label: 'Munkalapok', icon: 'bi-file-earmark-text', show: () => this.session.has('dispatcher', 'viewer') },
    { path: '/ugyfelek', label: 'Ügyfelek', icon: 'bi-people', show: () => this.session.has('dispatcher', 'viewer') },
    { path: '/objektumok', label: 'Objektumok', icon: 'bi-stack', show: () => this.session.has('dispatcher', 'viewer') },
    { path: '/technikusok', label: 'Technikusok', icon: 'bi-person-gear', show: () => this.session.has('dispatcher', 'admin', 'viewer') },
    { path: '/feladataim', label: 'Feladataim', icon: 'bi-list-check', show: () => this.session.has('technician') },
    { path: '/admin/minicrm', label: 'MiniCRM szinkron', icon: 'bi-arrow-repeat', show: () => this.session.has('admin', 'dispatcher') },
    { path: '/admin/munkatarsak', label: 'Munkatársak', icon: 'bi-person-lines-fill', show: () => this.session.has('admin') },
    { path: '/fejleszto/levelek', label: 'Levélnézet (teszt)', icon: 'bi-envelope-paper', show: () => this.mailbox.enabled },
  ];
  protected readonly items = computed(() => {
    this.session.roles();
    return this.nav.filter((n) => n.show());
  });
  protected readonly roleText = computed(() => this.session.roles().map((r) => ROLE_LABELS[r]).join(', '));
}
