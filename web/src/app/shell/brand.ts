import { Component, input } from '@angular/core';

/** FieldFact jel: két menta „útvonal” vonás (vonalas, egyszínű). */
@Component({
  selector: 'ff-brand-mark',
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <path d="M9 27 L13.5 9.5 Q14.5 6 18 6 H27" fill="none" stroke="#5EEAD4" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M11.2 18.5 H22" fill="none" stroke="#99F6E4" stroke-width="4.2" stroke-linecap="round" />
    <circle cx="6" cy="27" r="2.4" fill="#5EEAD4" />
  </svg>`,
})
export class BrandMarkComponent {
  size = input(30);
}

/** Monogram az arcképek helyett (V11-03). */
@Component({
  selector: 'ff-monogram',
  host: { class: 'ff-monogram', '[class.sm]': "size() === 'sm'", '[class.lg]': "size() === 'lg'", 'aria-hidden': 'true' },
  template: `{{ initials() }}`,
})
export class MonogramComponent {
  name = input.required<string>();
  size = input<'sm' | 'md' | 'lg'>('md');
  protected initials() {
    const parts = this.name().trim().split(/[\s-]+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
  }
}
