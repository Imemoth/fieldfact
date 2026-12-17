import { Component, computed, effect, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { of, switchMap } from 'rxjs';
import type { Contact, Site } from '@shared';
import { CatalogRepository, CustomerRepository, OperationsApi } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-work-order-new-page',
  imports: [ReactiveFormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main" style="max-width: 820px">
      <ff-page-header title="Új munkalap" description="A munkalap időpont nélkül jön létre („Ütemezésre vár”). Az időpontot utána foglalhatod, vagy foglalási linket küldhetsz a kapcsolattartónak." backLink="/munkalapok" backLabel="Munkalapok" />
      <form class="ff-card" [formGroup]="form" (ngSubmit)="submit()" novalidate>
        @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }
        <div class="row g-3">
          <div class="col-md-6">
            <label class="form-label" for="customer">Ügyfél *</label>
            <select id="customer" class="form-select" formControlName="customerId" [class.is-invalid]="invalid('customerId')">
              <option value="">Válassz…</option>
              @for (c of customers(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }
            </select>
            <div class="invalid-feedback">Válassz ügyfelet.</div>
          </div>
          <div class="col-md-6">
            <label class="form-label" for="site">Objektum (helyszín) *</label>
            <select id="site" class="form-select" formControlName="siteId" [class.is-invalid]="invalid('siteId')">
              <option value="">{{ form.controls.customerId.value ? 'Válassz…' : 'Előbb válassz ügyfelet' }}</option>
              @for (s of sites(); track s.id) { <option [value]="s.id">{{ s.name }} ({{ s.postalCode }} {{ s.city }})</option> }
            </select>
            <div class="invalid-feedback">Válassz objektumot.</div>
          </div>
          <div class="col-md-6">
            <label class="form-label" for="contact">Címzett kapcsolattartó *</label>
            <select id="contact" class="form-select" formControlName="contactId" [class.is-invalid]="invalid('contactId')">
              <option value="">{{ form.controls.customerId.value ? 'Válassz…' : 'Előbb válassz ügyfelet' }}</option>
              @for (c of contacts(); track c.id) { <option [value]="c.id">{{ c.name }}{{ c.role ? ' – ' + c.role : '' }} ({{ c.email }})</option> }
            </select>
            <div class="invalid-feedback">Válaszd ki, ki kapja az értesítéseket.</div>
          </div>
          <div class="col-md-6">
            <label class="form-label" for="service">Szolgáltatás *</label>
            <select id="service" class="form-select" formControlName="serviceId" [class.is-invalid]="invalid('serviceId')">
              <option value="">Válassz…</option>
              @for (s of services(); track s.id) { <option [value]="s.id">{{ s.name }} ({{ s.durationMinutes }} perc)</option> }
            </select>
            <div class="invalid-feedback">Válassz szolgáltatást.</div>
          </div>
          <div class="col-12">
            <label class="form-label" for="desc">Feladat leírása</label>
            <textarea id="desc" class="form-control" rows="3" formControlName="description" placeholder="Mit kell elvégezni? Pl. éves karbantartás, ismert hibák…"></textarea>
          </div>
        </div>
        <div class="d-flex gap-2 mt-3">
          <button type="submit" class="btn btn-primary" [disabled]="busy()">
            @if (busy()) { <span class="spinner-border spinner-border-sm me-1"></span> } Munkalap rögzítése
          </button>
          <a routerLink="/munkalapok" class="btn btn-outline-secondary">Mégse</a>
        </div>
      </form>
    </div>
  `,
})
export class WorkOrderNewPage {
  private readonly customersRepo = inject(CustomerRepository);
  private readonly catalog = inject(CatalogRepository);
  private readonly ops = inject(OperationsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    customerId: ['', Validators.required],
    siteId: ['', Validators.required],
    contactId: ['', Validators.required],
    serviceId: ['', Validators.required],
    description: [''],
  });
  protected readonly customers = toSignal(this.customersRepo.customers(), { initialValue: [] });
  protected readonly services = toSignal(this.catalog.services(), { initialValue: [] });
  private readonly customerId = toSignal(this.form.controls.customerId.valueChanges, { initialValue: '' });
  protected readonly sites = toSignal(toObservable(this.customerId).pipe(switchMap((id) => (id ? this.customersRepo.sites(id) : of([] as Site[])))), { initialValue: [] as Site[] });
  protected readonly contacts = toSignal(toObservable(this.customerId).pipe(switchMap((id) => (id ? this.customersRepo.contacts(id) : of([] as Contact[])))), { initialValue: [] as Contact[] });
  protected readonly activeServices = computed(() => this.services().filter((s) => s.active));

  constructor() {
    const pre = this.route.snapshot.queryParamMap;
    if (pre.get('customerId')) this.form.patchValue({ customerId: pre.get('customerId')! });
    const preSite = pre.get('siteId');
    // objektum előválasztása, amint az ügyfél objektumai betöltődtek
    effect(() => {
      if (preSite && this.sites().some((s) => s.id === preSite) && !this.form.controls.siteId.value) this.form.patchValue({ siteId: preSite });
    });
    this.form.controls.customerId.valueChanges.subscribe(() => this.form.patchValue({ siteId: '', contactId: '' }, { emitEvent: false }));
  }

  invalid(name: keyof typeof this.form.controls) {
    const c = this.form.controls[name];
    return c.invalid && c.touched;
  }

  async submit() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const v = this.form.getRawValue();
      const r = await this.ops.createWorkOrder({ siteId: v.siteId, serviceId: v.serviceId, contactId: v.contactId, description: v.description.trim() });
      this.toast.show(`Munkalap rögzítve: ${r.number}`);
      await this.router.navigate(['/munkalapok', r.id]);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
