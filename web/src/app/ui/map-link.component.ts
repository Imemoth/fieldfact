import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Cím megnyitása az OpenStreetMapen (új lapon); opcionálisan navigáció indítása. Cím nélkül nem jelenik meg. */
@Component({
  selector: 'ff-map-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (query(); as q) {
      <a class="btn btn-sm btn-link px-0 me-3" [href]="osmUrl()" target="_blank" rel="noopener noreferrer" (click)="$event.stopPropagation()">
        <i class="bi bi-map me-1" aria-hidden="true"></i>Térkép
      </a>
      @if (navigate()) {
        <a class="btn btn-sm btn-link px-0" [href]="navUrl()" target="_blank" rel="noopener noreferrer" (click)="$event.stopPropagation()">
          <i class="bi bi-sign-turn-right me-1" aria-hidden="true"></i>Navigáció
        </a>
      }
    }
  `,
})
export class MapLinkComponent {
  address = input<string | null | undefined>('');
  navigate = input(false);
  protected readonly query = computed(() => {
    const a = (this.address() ?? '').trim();
    return a && !a.startsWith('Cím nélkül') ? a : '';
  });
  protected readonly osmUrl = computed(() => `https://www.openstreetmap.org/search?query=${encodeURIComponent(this.query())}`);
  protected readonly navUrl = computed(() => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(this.query())}`);
}
