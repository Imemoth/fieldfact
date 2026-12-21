import { Component, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { compressPostalCodes, expandPostalCodes } from '../../core/postal-ranges';
import { POSTAL_CODE_RE, type Area, type Service, type Skill } from '@shared';
import { CatalogRepository } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-settings-page',
  imports: [FormsModule, NgTemplateOutlet, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header title="Beállítások" description="Szolgáltatások, kompetenciák és területek – az ütemezés szabályai ezekből dolgoznak." />
      @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }
      <div class="row g-3">
        <section class="col-lg-6" aria-labelledby="svc-title">
          <div class="ff-card">
            <h2 id="svc-title" class="h5">Szolgáltatások</h2>
            <div class="table-responsive">
              <table class="table table-sm align-middle">
                <thead><tr><th>Név</th><th>Időtartam</th><th>Utazás</th><th>Kompetenciák</th><th>Aktív</th><th></th></tr></thead>
                <tbody>
                  @for (s of services(); track s.id) {
                    <tr>
                      <td>{{ s.name }}</td><td>{{ s.durationMinutes }} p</td><td>{{ s.travelBufferMinutes }} p</td>
                      <td class="small">{{ skillNames(s.requiredSkillIds) }}</td>
                      <td>{{ s.active ? 'igen' : 'nem' }}</td>
                      <td><button type="button" class="btn btn-sm btn-link" (click)="editService(s)">Szerkesztés</button></td>
                    </tr>
                    @if (svc.id === s.id) {
                      <tr class="ff-inline-edit"><td colspan="6"><div class="py-2"><ng-container [ngTemplateOutlet]="svcForm" /></div></td></tr>
                    }
                  }
                </tbody>
              </table>
            </div>
            @if (!svc.id) { <ng-container [ngTemplateOutlet]="svcForm" /> }
            <ng-template #svcForm>
            <h3 class="h6">{{ svc.id ? 'Szolgáltatás szerkesztése' : 'Új szolgáltatás' }}</h3>
            <div class="row g-2">
              <div class="col-12"><label class="form-label small" for="sv-name">Név</label><input id="sv-name" class="form-control" [(ngModel)]="svc.name" /></div>
              <div class="col-6"><label class="form-label small" for="sv-dur">Időtartam (perc, 15–600)</label><input id="sv-dur" type="number" min="15" max="600" step="15" class="form-control" [(ngModel)]="svc.durationMinutes" /></div>
              <div class="col-6"><label class="form-label small" for="sv-buf">Utazási puffer (perc)</label><input id="sv-buf" type="number" min="0" max="240" step="5" class="form-control" [(ngModel)]="svc.travelBufferMinutes" /></div>
              <div class="col-12">
                <span class="form-label small d-block">Szükséges kompetenciák</span>
                @for (k of skills(); track k.id) {
                  <div class="form-check form-check-inline"><input class="form-check-input" type="checkbox" [id]="'svk-' + k.id" [checked]="svc.requiredSkillIds.includes(k.id)" (change)="toggleSvcSkill(k.id)" /><label class="form-check-label small" [for]="'svk-' + k.id">{{ k.name }}</label></div>
                }
              </div>
              <div class="col-12 form-check ms-2"><input class="form-check-input" type="checkbox" id="sv-act" [(ngModel)]="svc.active" /><label class="form-check-label" for="sv-act">Aktív (választható új munkalapnál)</label></div>
              <div class="col-12 d-flex gap-2"><button type="button" class="btn btn-sm btn-primary" (click)="saveService()" [disabled]="busy()">Mentés</button>
                @if (svc.id) { <button type="button" class="btn btn-sm btn-outline-secondary" (click)="resetService()">Mégse</button> }</div>
            </div>
            </ng-template>
          </div>
        </section>
        <section class="col-lg-6" aria-labelledby="area-title">
          <div class="ff-card mb-3">
            <h2 id="area-title" class="h5">Területek (irányítószámok)</h2>
            <ul class="list-unstyled">
              @for (a of areas(); track a.id) {
                <li class="border-top py-2"><strong>{{ a.name }}</strong> <button type="button" class="btn btn-sm btn-link" (click)="editArea(a)">Szerkesztés</button>
                  <div class="small ff-muted text-break">{{ postalText(a.postalCodes) }} <span class="ff-muted">({{ a.postalCodes.length }} db)</span></div>
                  @if (area.id === a.id) { <div class="ff-inline-edit mt-2"><ng-container [ngTemplateOutlet]="areaForm" /></div> }</li>
              }
            </ul>
            @if (!area.id) { <ng-container [ngTemplateOutlet]="areaForm" /> }
            <ng-template #areaForm>
            <h3 class="h6">{{ area.id ? 'Terület szerkesztése' : 'Új terület' }}</h3>
            <label class="form-label small" for="ar-name">Név</label><input id="ar-name" class="form-control mb-2" [(ngModel)]="area.name" />
            <label class="form-label small" for="ar-codes">Irányítószámok (vesszővel elválasztva; tartomány is megadható, pl. 1000-1299)</label>
            <textarea id="ar-codes" class="form-control mb-2" rows="2" [(ngModel)]="area.codes"></textarea>
            <div class="d-flex gap-2"><button type="button" class="btn btn-sm btn-primary" (click)="saveArea()" [disabled]="busy()">Mentés</button>
              @if (area.id) { <button type="button" class="btn btn-sm btn-outline-secondary" (click)="area = { id: '', name: '', codes: '' }">Mégse</button> }</div>
            </ng-template>
          </div>
          <div class="ff-card">
            <h2 class="h5">Kompetenciák</h2>
            <ul class="list-unstyled">
              @for (k of skills(); track k.id) { <li class="border-top py-1">{{ k.name }}</li> }
            </ul>
            <div class="input-group">
              <label class="visually-hidden" for="sk-new">Új kompetencia neve</label>
              <input id="sk-new" class="form-control" placeholder="Új kompetencia neve" [(ngModel)]="newSkill" />
              <button type="button" class="btn btn-primary" (click)="addSkill()" [disabled]="busy() || !newSkill.trim()">Hozzáadás</button>
            </div>
          </div>
        </section>
      </div>
    </div>
  `,
})
export class SettingsPage {
  private readonly catalog = inject(CatalogRepository);
  private readonly toast = inject(ToastService);
  protected readonly services = toSignal(this.catalog.services(), { initialValue: [] as Service[] });
  protected readonly skills = toSignal(this.catalog.skills(), { initialValue: [] as Skill[] });
  protected readonly areas = toSignal(this.catalog.areas(), { initialValue: [] as Area[] });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected svc: Omit<Service, 'id'> & { id: string } = this.emptyService();
  protected area = { id: '', name: '', codes: '' };
  protected newSkill = '';

  private emptyService() {
    return { id: '', name: '', durationMinutes: 60, travelBufferMinutes: 30, requiredSkillIds: [] as string[], active: true };
  }
  skillNames(ids: string[]) {
    return ids.map((i) => this.skills().find((s) => s.id === i)?.name ?? i).join(', ') || '–';
  }
  editService(s: Service) {
    this.svc = { ...s, requiredSkillIds: [...s.requiredSkillIds] };
  }
  resetService() {
    this.svc = this.emptyService();
  }
  toggleSvcSkill(id: string) {
    const l = this.svc.requiredSkillIds;
    this.svc.requiredSkillIds = l.includes(id) ? l.filter((x) => x !== id) : [...l, id];
  }
  editArea(a: Area) {
    this.area = { id: a.id, name: a.name, codes: compressPostalCodes(a.postalCodes).replace(/–/g, '-') };
  }

  private async run(fn: () => Promise<void>, ok: string) {
    this.busy.set(true);
    this.error.set(null);
    try {
      await fn();
      this.toast.show(ok);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  saveService() {
    const s = this.svc;
    const dur = Math.round(Number(s.durationMinutes));
    const buf = Math.round(Number(s.travelBufferMinutes));
    if (!s.name.trim() || !(dur >= 15 && dur <= 600) || !(buf >= 0 && buf <= 240)) {
      this.error.set('Adj meg nevet, 15–600 perc időtartamot és 0–240 perc utazási puffert.');
      return;
    }
    return this.run(async () => {
      await this.catalog.saveService({ id: s.id || undefined, name: s.name.trim(), durationMinutes: dur, travelBufferMinutes: buf, requiredSkillIds: s.requiredSkillIds, active: s.active });
      this.resetService();
    }, 'Szolgáltatás mentve.');
  }

  protected postalText(codes: readonly string[]) { return compressPostalCodes(codes); }

  saveArea() {
    const parsed = expandPostalCodes(this.area.codes);
    const codes = parsed.codes;
    const bad = [...parsed.bad, ...codes.filter((c) => !POSTAL_CODE_RE.test(c))];
    if (!this.area.name.trim() || !codes.length || bad.length) {
      this.error.set(bad.length ? `Érvénytelen irányítószám: ${bad.join(', ')}` : 'Adj meg nevet és legalább egy irányítószámot.');
      return;
    }
    return this.run(async () => {
      await this.catalog.saveArea({ id: this.area.id || undefined, name: this.area.name.trim(), postalCodes: codes });
      this.area = { id: '', name: '', codes: '' };
    }, 'Terület mentve.');
  }

  addSkill() {
    return this.run(async () => {
      await this.catalog.saveSkill({ name: this.newSkill.trim() });
      this.newSkill = '';
    }, 'Kompetencia hozzáadva.');
  }
}
