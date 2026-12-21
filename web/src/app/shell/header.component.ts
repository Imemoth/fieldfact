import { Component, inject, output } from '@angular/core';
import { ROLE_LABELS } from '@shared';
import { SessionService } from '../core/session.service';
import { MonogramComponent } from './brand';
import { GlobalSearchComponent } from './global-search.component';
import { ThemeMenuComponent } from './theme-menu.component';

/** Felső sáv: mobil menü, szerepkörhöz kötött keresés, témaválasztó, felhasználó. */
@Component({
  selector: 'ff-header',
  imports: [GlobalSearchComponent, ThemeMenuComponent, MonogramComponent],
  host: { class: 'ff-header no-print' },
  template: `
    <button type="button" class="ff-icon-btn ff-mobile-toggle" (click)="openMenu.emit()" aria-label="Menü megnyitása" aria-controls="ff-sidebar">
      <i class="bi bi-list" aria-hidden="true"></i>
    </button>
    @if (session.has('dispatcher', 'viewer')) {
      <ff-global-search class="ff-search" />
    }
    <div class="ff-header-actions">
      <ff-theme-menu />
      <div class="ff-header-user" [title]="roleText()">
        <ff-monogram [name]="session.user()?.displayName ?? ''" size="sm" />
        <span class="ff-header-user-name d-none d-md-inline">{{ session.user()?.displayName }}</span>
      </div>
    </div>
  `,
})
export class HeaderComponent {
  protected readonly session = inject(SessionService);
  openMenu = output<void>();
  protected roleText(): string {
    return this.session.roles().map((r) => ROLE_LABELS[r]).join(', ');
  }
}
