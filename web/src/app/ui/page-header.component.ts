import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Közös oldalfejléc (V11-07): vissza-link, cím, leírás, műveletek.
 * Tartalomvetítés:
 * - `[ffHeaderBadge]` – a cím mellé (pl. státuszjelvény),
 * - `[ffHeaderMeta]` – a leírás alá (pl. ügyfél · objektum),
 * - alapértelmezett – műveletgombok jobbra (mobilon a cím alatt).
 */
@Component({
  selector: 'ff-page-header',
  imports: [RouterLink],
  host: { class: 'ff-page-header' },
  template: `
    @if (backLink()) {
      <a class="ff-back-link" [routerLink]="backLink()">‹ {{ backLabel() }}</a>
    }
    <div class="ff-page-head">
      <div class="ff-page-head-text">
        <div class="ff-page-head-title">
          <h1 class="ff-page-title" [attr.id]="titleId() || null">{{ title() }}</h1>
          <ng-content select="[ffHeaderBadge]" />
        </div>
        @if (description()) {
          <p class="ff-page-desc">{{ description() }}</p>
        }
        <ng-content select="[ffHeaderMeta]" />
      </div>
      <div class="ff-page-head-actions">
        <ng-content />
      </div>
    </div>
  `,
})
export class PageHeaderComponent {
  title = input.required<string>();
  description = input<string>('');
  backLink = input<string | unknown[] | null>(null);
  backLabel = input<string>('Vissza');
  titleId = input<string>('');
}
