import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { matchesSearch, type Site } from '@shared';
import { CustomerRepository } from '../../core/ports';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-site-list-page',
  imports: [FormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header title="Objektumok" description="Helyszínek ügyfelenként. Új objektumot az ügyfél adatlapján rögzíthetsz." />
      <div class="ff-card ff-filterbar mb-3">
        <label class="visually-hidden" for="q">Keresés</label>
        <input id="q" class="form-control" placeholder="Keresés név, ügyfél, irányítószám, település vagy utca alapján…" [ngModel]="q()" (ngModelChange)="q.set($event)" />
      </div>
      @if (error()) { <ff-error [text]="error()!" /> }
      @else if (list() === undefined) { <ff-loading /> }
      @else if (!filtered().length) { <ff-empty text="Nincs találat." /> }
      @else {
        <div class="list-group">
          @for (s of filtered(); track s.id) {
            <a class="list-group-item list-group-item-action" [routerLink]="['/objektumok', s.id]">
              <strong>{{ s.name }}</strong><br /><span class="small ff-muted">{{ s.customerName }} · {{ s.postalCode }} {{ s.city }}, {{ s.street }}</span>
            </a>
          }
        </div>
      }
    </div>
  `,
})
export class SiteListPage {
  private readonly repo = inject(CustomerRepository);
  protected readonly q = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly list = toSignal(this.repo.sites().pipe(catchError((e) => (this.error.set(errorText(e)), of([] as Site[])))));
  protected readonly filtered = computed(() => (this.list() ?? []).filter((s) => matchesSearch(`${s.name} ${s.customerName} ${s.postalCode} ${s.city} ${s.street}`, this.q())));
}
