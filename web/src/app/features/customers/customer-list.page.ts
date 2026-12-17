import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { matchesSearch, type Customer } from '@shared';
import { CustomerRepository } from '../../core/ports';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-customer-list-page',
  imports: [FormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header title="Ügyfelek" description="Ügyfelek, objektumaik és kapcsolattartóik.">
        <a routerLink="/ugyfelek/uj" class="btn btn-mint">+ Új ügyfél</a>
      </ff-page-header>
      <div class="ff-card ff-filterbar mb-3">
        <label class="visually-hidden" for="q">Keresés</label>
        <input id="q" class="form-control" placeholder="Keresés név vagy adószám alapján…" [ngModel]="q()" (ngModelChange)="q.set($event)" />
      </div>
      @if (error()) { <ff-error [text]="error()!" /> }
      @else if (list() === undefined) { <ff-loading /> }
      @else if (!filtered().length) { <ff-empty text="Nincs találat."><a routerLink="/ugyfelek/uj" class="btn btn-sm btn-primary">Új ügyfél</a></ff-empty> }
      @else {
        <div class="list-group">
          @for (c of filtered(); track c.id) {
            <a class="list-group-item list-group-item-action" [routerLink]="['/ugyfelek', c.id]">
              <strong>{{ c.name }}</strong> <span class="ff-muted small">{{ c.taxNumber }}</span>
            </a>
          }
        </div>
      }
    </div>
  `,
})
export class CustomerListPage {
  private readonly repo = inject(CustomerRepository);
  protected readonly q = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly list = toSignal(this.repo.customers().pipe(catchError((e) => (this.error.set(errorText(e)), of([] as Customer[])))));
  protected readonly filtered = computed(() => (this.list() ?? []).filter((c) => matchesSearch(`${c.name} ${c.taxNumber ?? ''}`, this.q())));
}
