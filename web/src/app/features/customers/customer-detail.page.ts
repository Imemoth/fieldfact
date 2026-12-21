import { Component, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { of, switchMap } from 'rxjs';
import { EMAIL_RE, POSTAL_CODE_RE, type Contact, type Customer, type Site, type WorkOrder } from '@shared';
import { CustomerRepository, WorkOrderRepository } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { minicrmContactUrl } from '../../core/minicrm-links';
import { environment } from '../../../environments/environment';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-customer-detail-page',
  imports: [ReactiveFormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header [title]="isNew() ? 'Új ügyfél' : (customer()?.name ?? 'Ügyfél')" [description]="isNew() ? 'Az ügyfél mentése után objektumot és kapcsolattartót adhatsz hozzá.' : 'Adatlap, objektumok, kapcsolattartók és munkalapok.'" backLink="/ugyfelek" backLabel="Ügyfelek" />
      @if (!isNew() && customer() === undefined) { <ff-loading /> }
      @else if (!isNew() && customer() === null) { <ff-empty text="Az ügyfél nem található." /> }
      @else {
        @if (contactUrl(); as cu) {
          <div class="ff-callout small mb-3"><i class="bi bi-info-circle me-1" aria-hidden="true"></i>Az ügyfél a MiniCRM-ből szinkronizálódik.
            <a class="ms-1" [href]="cu" target="_blank" rel="noopener noreferrer">Megnyitás a MiniCRM-ben <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a></div>
        }
        <div class="row g-3">
          <div class="col-lg-5">
            <form class="ff-card" [formGroup]="form" (ngSubmit)="save()" novalidate aria-labelledby="c-data">
              <h2 id="c-data" class="h5">Adatlap</h2>
              <div class="mb-2">
                <label class="form-label" for="c-name">Név *</label>
                <input id="c-name" class="form-control" formControlName="name" [class.is-invalid]="form.controls.name.touched && form.controls.name.invalid" />
                <div class="invalid-feedback">A név kötelező.</div>
              </div>
              <div class="mb-2">
                <label class="form-label" for="c-tax">Adószám</label>
                <input id="c-tax" class="form-control" formControlName="taxNumber" />
              </div>
              <div class="mb-3">
                <label class="form-label" for="c-notes">Megjegyzés</label>
                <textarea id="c-notes" class="form-control" rows="3" formControlName="notes"></textarea>
              </div>
              @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }
              <button class="btn btn-primary" [disabled]="busy()">Mentés</button>
            </form>
          </div>
          @if (!isNew()) {
            <div class="col-lg-7">
              <section class="ff-card mb-3" aria-labelledby="c-sites">
                <h2 id="c-sites" class="h5">Objektumok</h2>
                <ul class="list-unstyled">
                  @for (s of sites(); track s.id) {
                    <li class="border-top py-2 d-flex justify-content-between align-items-center gap-2">
                      <span><a [routerLink]="['/objektumok', s.id]">{{ s.name }}</a><br /><span class="small ff-muted">{{ s.postalCode }} {{ s.city }}, {{ s.street }}</span></span>
                      <a class="btn btn-sm btn-outline-primary" [routerLink]="['/munkalapok/uj']" [queryParams]="{ customerId: id(), siteId: s.id }">Új munkalap</a>
                    </li>
                  } @empty { <li class="ff-muted">Még nincs objektum.</li> }
                </ul>
                <details>
                  <summary>Új objektum hozzáadása</summary>
                  <form class="row g-2 mt-1" [formGroup]="siteForm" (ngSubmit)="addSite()" novalidate>
                    <div class="col-12"><label class="form-label small" for="s-name">Megnevezés *</label><input id="s-name" class="form-control" formControlName="name" /></div>
                    <div class="col-4"><label class="form-label small" for="s-zip">Irányítószám *</label><input id="s-zip" class="form-control" formControlName="postalCode" inputmode="numeric" [class.is-invalid]="siteForm.controls.postalCode.touched && siteForm.controls.postalCode.invalid" /><div class="invalid-feedback">4 számjegy</div></div>
                    <div class="col-8"><label class="form-label small" for="s-city">Település *</label><input id="s-city" class="form-control" formControlName="city" /></div>
                    <div class="col-12"><label class="form-label small" for="s-street">Utca, házszám *</label><input id="s-street" class="form-control" formControlName="street" /></div>
                    <div class="col-12"><label class="form-label small" for="s-access">Bejutási információ</label><input id="s-access" class="form-control" formControlName="accessNotes" /></div>
                    <div class="col-12"><button class="btn btn-sm btn-primary" [disabled]="busy()">Objektum mentése</button></div>
                  </form>
                </details>
              </section>
              <section class="ff-card mb-3" aria-labelledby="c-contacts">
                <h2 id="c-contacts" class="h5">Kapcsolattartók</h2>
                <ul class="list-unstyled">
                  @for (c of contacts(); track c.id) {
                    <li class="border-top py-2">
                      <strong>{{ c.name }}</strong> <span class="small ff-muted">{{ c.role }}</span><br />
                      <span class="small">{{ c.email }} · {{ c.phone || '–' }}</span>
                      <button type="button" class="btn btn-link btn-sm" (click)="editContact(c)">Szerkesztés</button>
                    </li>
                  } @empty { <li class="ff-muted">Még nincs kapcsolattartó.</li> }
                </ul>
                <details [open]="!!contactForm.controls.id.value">
                  <summary>{{ contactForm.controls.id.value ? 'Kapcsolattartó szerkesztése' : 'Új kapcsolattartó' }}</summary>
                  <form class="row g-2 mt-1" [formGroup]="contactForm" (ngSubmit)="saveContact()" novalidate>
                    <div class="col-md-6"><label class="form-label small" for="k-name">Név *</label><input id="k-name" class="form-control" formControlName="name" /></div>
                    <div class="col-md-6"><label class="form-label small" for="k-role">Beosztás</label><input id="k-role" class="form-control" formControlName="role" /></div>
                    <div class="col-md-6"><label class="form-label small" for="k-email">E-mail *</label><input id="k-email" type="email" class="form-control" formControlName="email" [class.is-invalid]="contactForm.controls.email.touched && contactForm.controls.email.invalid" /><div class="invalid-feedback">Érvényes e-mail-cím kell.</div></div>
                    <div class="col-md-6"><label class="form-label small" for="k-phone">Telefon</label><input id="k-phone" class="form-control" formControlName="phone" /></div>
                    <div class="col-12 d-flex gap-2"><button class="btn btn-sm btn-primary" [disabled]="busy()">Kapcsolattartó mentése</button>
                      @if (contactForm.controls.id.value) { <button type="button" class="btn btn-sm btn-outline-secondary" (click)="contactForm.reset()">Mégse</button> }
                    </div>
                  </form>
                </details>
              </section>
              <section class="ff-card" aria-labelledby="c-history">
                <h2 id="c-history" class="h5">Munkatörténet</h2>
                <ul class="list-unstyled mb-0">
                  @for (w of history(); track w.id) {
                    <li class="border-top py-2 d-flex flex-wrap gap-2 align-items-center">
                      <a [routerLink]="['/munkalapok', w.id]" class="fw-semibold">{{ w.number }}</a><ff-status [status]="w.status" />
                      <span class="small">{{ w.snapshot.siteName }} · {{ w.snapshot.serviceName }} · {{ w.createdAt | huDate }}</span>
                    </li>
                  } @empty { <li class="ff-muted">Még nincs munka.</li> }
                </ul>
              </section>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class CustomerDetailPage {
  id = input.required<string>();
  private readonly repo = inject(CustomerRepository);
  private readonly woRepo = inject(WorkOrderRepository);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder).nonNullable;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly isNew = () => this.id() === 'uj';
  protected readonly contactUrl = () => (this.isNew() ? null : minicrmContactUrl(environment.minicrmUrl, this.id()));
  private readonly id$ = toObservable(this.id);
  protected readonly customer = toSignal<Customer | null | undefined>(this.id$.pipe(switchMap((id) => (id === 'uj' ? of(null) : this.repo.customer(id)))));
  protected readonly sites = toSignal(this.id$.pipe(switchMap((id) => (id === 'uj' ? of([] as Site[]) : this.repo.sites(id)))), { initialValue: [] as Site[] });
  protected readonly contacts = toSignal(this.id$.pipe(switchMap((id) => (id === 'uj' ? of([] as Contact[]) : this.repo.contacts(id)))), { initialValue: [] as Contact[] });
  protected readonly history = toSignal(this.id$.pipe(switchMap((id) => (id === 'uj' ? of([] as WorkOrder[]) : this.woRepo.byCustomer(id)))), { initialValue: [] as WorkOrder[] });

  protected readonly form = this.fb.group({ name: ['', Validators.required], taxNumber: [''], notes: [''] });
  protected readonly siteForm = this.fb.group({
    name: ['', Validators.required],
    postalCode: ['', [Validators.required, Validators.pattern(POSTAL_CODE_RE)]],
    city: ['', Validators.required],
    street: ['', Validators.required],
    accessNotes: [''],
  });
  protected readonly contactForm = this.fb.group({ id: [''], name: ['', Validators.required], email: ['', [Validators.required, Validators.pattern(EMAIL_RE)]], phone: [''], role: [''] });

  constructor() {
    effect(() => {
      const c = this.customer();
      if (c && !this.form.dirty) this.form.reset({ name: c.name, taxNumber: c.taxNumber ?? '', notes: c.notes ?? '' });
    });
  }

  private async run(fn: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(null);
    try {
      await fn();
    } catch (e) {
      this.error.set(errorText(e));
      this.toast.show(errorText(e), 'danger');
    } finally {
      this.busy.set(false);
    }
  }

  save() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    return this.run(async () => {
      const v = this.form.getRawValue();
      const id = await this.repo.saveCustomer({ id: this.isNew() ? undefined : this.id(), name: v.name.trim(), taxNumber: v.taxNumber.trim(), notes: v.notes.trim() });
      this.form.markAsPristine();
      this.toast.show('Ügyfél mentve.');
      if (this.isNew()) await this.router.navigate(['/ugyfelek', id]);
    });
  }

  addSite() {
    this.siteForm.markAllAsTouched();
    if (this.siteForm.invalid) return;
    return this.run(async () => {
      const v = this.siteForm.getRawValue();
      await this.repo.saveSite({ customerId: this.id(), customerName: this.customer()!.name, name: v.name.trim(), postalCode: v.postalCode.trim(), city: v.city.trim(), street: v.street.trim(), accessNotes: v.accessNotes.trim() });
      this.siteForm.reset();
      this.toast.show('Objektum mentve.');
    });
  }

  editContact(c: Contact) {
    this.contactForm.reset({ id: c.id, name: c.name, email: c.email, phone: c.phone ?? '', role: c.role ?? '' });
  }

  saveContact() {
    this.contactForm.markAllAsTouched();
    if (this.contactForm.invalid) return;
    return this.run(async () => {
      const v = this.contactForm.getRawValue();
      await this.repo.saveContact({ id: v.id || undefined, customerId: this.id(), name: v.name.trim(), email: v.email.trim(), phone: v.phone.trim(), role: v.role.trim() });
      this.contactForm.reset();
      this.toast.show('Kapcsolattartó mentve.');
    });
  }
}
