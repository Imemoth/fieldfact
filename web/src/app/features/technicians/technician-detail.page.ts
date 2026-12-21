import { Component, effect, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { switchMap } from 'rxjs';
import { WEEKDAY_NAMES_HU, addDays, localDateOf, zonedMs, type TechnicianProfile, type TimeRange, type WeeklyHours } from '@shared';
import { CatalogRepository, OperationsApi, StaffRepository, TravelApi } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

type DayKey = keyof WeeklyHours;
const DAYS: DayKey[] = ['1', '2', '3', '4', '5', '6', '7'];

@Component({
  selector: 'ff-technician-detail-page',
  imports: [FormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      @if (tech() === undefined) { <a routerLink="/technikusok" class="ff-back-link">‹ Technikusok</a><ff-loading /> }
      @else if (tech() === null) { <a routerLink="/technikusok" class="ff-back-link">‹ Technikusok</a><ff-empty text="A technikus nem található." /> }
      @else {
        @let t = tech()!;
        <ff-page-header [title]="t.displayName" description="Területek, kompetenciák, munkaidő és távollétek." backLink="/technikusok" backLabel="Technikusok" />
        <div class="row g-3">
          <div class="col-lg-7">
            <section class="ff-card" aria-labelledby="t-profile">
              <h2 id="t-profile" class="h5">Profil</h2>
              <fieldset class="mb-3">
                <legend class="form-label fs-6 fw-semibold">Munkavégzési területek</legend>
                @for (a of areas(); track a.id) {
                  <div class="form-check form-check-inline">
                    <input class="form-check-input" type="checkbox" [id]="'a-' + a.id" [checked]="areaIds().includes(a.id)" (change)="toggle(areaIds, a.id)" />
                    <label class="form-check-label" [for]="'a-' + a.id">{{ a.name }}</label>
                  </div>
                }
              </fieldset>
              <div class="mb-3">
                <label class="form-label fs-6 fw-semibold mb-1" for="home-town">Lakhely települése</label>
                <div class="d-flex gap-2 align-items-start flex-wrap">
                  <input id="home-town" class="form-control" style="max-width: 18rem" [(ngModel)]="homeTown" placeholder="pl. Érd" maxlength="80" data-testid="home-town" />
                  <button type="button" class="btn btn-outline-secondary" (click)="saveHome(t.uid)" [disabled]="homeBusy()">Mentés</button>
                </div>
                <div class="small ff-muted mt-1">Csak a település (pontos cím nem kell): a nap első munkájához innen számoljuk a menetidőt.
                  @if (t.homeTown) { @if (t.homeGeo) { <span class="text-success">Helymeghatározás rendben.</span> } @else { <span class="text-warning">A települést nem találtuk a térképen – ellenőrizd az írásmódot.</span> } }
                </div>
              </div>
              <fieldset class="mb-3">
                <legend class="form-label fs-6 fw-semibold">Kompetenciák</legend>
                @for (s of skills(); track s.id) {
                  <div class="form-check form-check-inline">
                    <input class="form-check-input" type="checkbox" [id]="'s-' + s.id" [checked]="skillIds().includes(s.id)" (change)="toggle(skillIds, s.id)" />
                    <label class="form-check-label" [for]="'s-' + s.id">{{ s.name }}</label>
                  </div>
                }
              </fieldset>
              <fieldset>
                <legend class="form-label fs-6 fw-semibold">Heti munkaidő</legend>
                <table class="table table-sm align-middle">
                  <tbody>
                    @for (d of days; track d) {
                      <tr>
                        <th scope="row" class="fw-normal text-capitalize" style="width: 110px">{{ dayName(d) }}</th>
                        <td>
                          @for (r of hours()[d] ?? []; track $index) {
                            <span class="d-inline-flex align-items-center gap-1 me-2 mb-1">
                              <input type="time" class="form-control form-control-sm" [attr.aria-label]="dayName(d) + ' kezdés'" [ngModel]="r.start" (ngModelChange)="setTime(d, $index, 'start', $event)" />–
                              <input type="time" class="form-control form-control-sm" [attr.aria-label]="dayName(d) + ' vége'" [ngModel]="r.end" (ngModelChange)="setTime(d, $index, 'end', $event)" />
                              <button type="button" class="btn btn-sm btn-outline-danger" (click)="removeRange(d, $index)" [attr.aria-label]="dayName(d) + ' sáv törlése'">×</button>
                            </span>
                          } @empty { <span class="ff-muted small me-2">szabadnap</span> }
                          <button type="button" class="btn btn-sm btn-outline-secondary" (click)="addRange(d)">+ sáv</button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </fieldset>
              <p class="small ff-muted">A módosítás a már lefoglalt kiszállásokat nem érinti; az új foglalásoknál érvényes.</p>
              @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }
              <button type="button" class="btn btn-primary" (click)="save()" [disabled]="busy()">Profil mentése</button>
            </section>
          </div>
          <div class="col-lg-5">
            <section class="ff-card" aria-labelledby="t-abs">
              <h2 id="t-abs" class="h5">Távollétek</h2>
              <ul class="list-unstyled">
                @for (a of t.absences; track a.id) {
                  <li class="border-top py-2 d-flex justify-content-between gap-2">
                    <span>{{ a.start | huDateTime }} – {{ a.end | huDateTime }}<br /><span class="small ff-muted">{{ a.reason }}</span></span>
                    <button type="button" class="btn btn-sm btn-outline-danger" (click)="removeAbsence(a.id)" [disabled]="busy()">Törlés</button>
                  </li>
                } @empty { <li class="ff-muted">Nincs rögzített távollét.</li> }
              </ul>
              <h3 class="h6 mt-3">Új távollét</h3>
              <div class="row g-2">
                <div class="col-7"><label class="form-label small" for="ab-from">Kezdő nap</label><input id="ab-from" type="date" class="form-control" [(ngModel)]="absFromDate" /></div>
                <div class="col-5"><label class="form-label small" for="ab-from-t">Időpont</label><input id="ab-from-t" type="time" class="form-control" [(ngModel)]="absFromTime" /></div>
                <div class="col-7"><label class="form-label small" for="ab-to">Záró nap</label><input id="ab-to" type="date" class="form-control" [(ngModel)]="absToDate" /></div>
                <div class="col-5"><label class="form-label small" for="ab-to-t">Időpont</label><input id="ab-to-t" type="time" class="form-control" [(ngModel)]="absToTime" /></div>
                <div class="col-12"><label class="form-label small" for="ab-reason">Ok</label><input id="ab-reason" class="form-control" [(ngModel)]="absReason" placeholder="pl. szabadság, oktatás" /></div>
                <div class="col-12"><button type="button" class="btn btn-sm btn-primary" (click)="addAbsence()" [disabled]="busy()">Távollét rögzítése</button></div>
              </div>
              @if (absError()) { <div class="alert alert-danger mt-2 mb-0" role="alert">{{ absError() }}</div> }
            </section>
          </div>
        </div>
      }
    </div>
  `,
})
export class TechnicianDetailPage {
  id = input.required<string>();
  private readonly staff = inject(StaffRepository);
  private readonly catalog = inject(CatalogRepository);
  private readonly ops = inject(OperationsApi);
  private readonly travelApi = inject(TravelApi);
  protected homeTown = '';
  protected readonly homeBusy = signal(false);
  private readonly toast = inject(ToastService);
  protected readonly days = DAYS;
  protected readonly tech = toSignal<TechnicianProfile | null | undefined>(toObservable(this.id).pipe(switchMap((id) => this.staff.technician(id))));
  protected readonly areas = toSignal(this.catalog.areas(), { initialValue: [] });
  protected readonly skills = toSignal(this.catalog.skills(), { initialValue: [] });
  protected readonly areaIds = signal<string[]>([]);
  protected readonly skillIds = signal<string[]>([]);
  protected readonly hours = signal<WeeklyHours>({});
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly absError = signal<string | null>(null);
  private loadedFor = '';
  protected absFromDate = addDays(localDateOf(Date.now()), 1);
  protected absFromTime = '08:00';
  protected absToDate = addDays(localDateOf(Date.now()), 1);
  protected absToTime = '16:00';
  protected absReason = 'Szabadság';

  constructor() {
    effect(() => {
      const t = this.tech();
      if (t && this.loadedFor !== t.uid) {
        this.loadedFor = t.uid;
        this.areaIds.set([...t.areaIds]);
        this.skillIds.set([...t.skillIds]);
        this.hours.set(structuredClone(t.workingHours ?? {}));
        this.homeTown = t.homeTown ?? '';
      }
    });
  }

  async saveHome(uid: string) {
    this.homeBusy.set(true);
    try {
      const r = await this.travelApi.setTechnicianHome(uid, this.homeTown.trim() || null);
      this.toast.show(!r.homeTown ? 'Lakhely törölve.' : r.found ? `Lakhely mentve: ${r.homeTown}` : `Lakhely mentve (${r.homeTown}), de a térképen nem található.`);
    } catch (e) {
      this.toast.show(errorText(e), 'danger');
    } finally {
      this.homeBusy.set(false);
    }
  }

  dayName(d: DayKey) {
    return WEEKDAY_NAMES_HU[Number(d) - 1];
  }
  toggle(sig: typeof this.areaIds, id: string) {
    sig.update((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  }
  setTime(d: DayKey, i: number, field: keyof TimeRange, value: string) {
    this.hours.update((h) => ({ ...h, [d]: (h[d] ?? []).map((r, j) => (j === i ? { ...r, [field]: value } : r)) }));
  }
  addRange(d: DayKey) {
    this.hours.update((h) => ({ ...h, [d]: [...(h[d] ?? []), { start: '08:00', end: '16:00' }] }));
  }
  removeRange(d: DayKey, i: number) {
    this.hours.update((h) => ({ ...h, [d]: (h[d] ?? []).filter((_, j) => j !== i) }));
  }

  async save() {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.ops.saveTechnicianProfile({ uid: this.id(), areaIds: this.areaIds(), skillIds: this.skillIds(), workingHours: this.hours() });
      this.toast.show('Technikusi profil mentve.');
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  async addAbsence() {
    this.busy.set(true);
    this.absError.set(null);
    try {
      const start = zonedMs(this.absFromDate, this.absFromTime);
      const end = zonedMs(this.absToDate, this.absToTime);
      await this.ops.addAbsence({ uid: this.id(), start, end, reason: this.absReason.trim() || 'Távollét' });
      this.toast.show('Távollét rögzítve.');
    } catch (e) {
      this.absError.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  async removeAbsence(absenceId: string) {
    this.busy.set(true);
    try {
      await this.ops.removeAbsence(this.id(), absenceId);
      this.toast.show('Távollét törölve.');
    } catch (e) {
      this.absError.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
