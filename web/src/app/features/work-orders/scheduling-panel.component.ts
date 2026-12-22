import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  SLOT_STEP_MINUTES,
  addDays,
  checkEligibility,
  describeIneligibility,
  formatLocalDateHu,
  formatRangeHu,
  formatTimeHu,
  formatWeekdayHu,
  localDateOf,
  zonedMs,
  type Area,
  type JobSpec,
  type LocalDate,
  type SchedTechnician,
  type Skill,
  type TechnicianProfile,
  type TravelOption,
  type WorkOrder,
} from '@shared';
import { OperationsApi, TravelApi, type SuggestedSlotDto, type TravelOptionsDto } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText, toAppError } from '../../core/errors';
import { UI } from '../../ui/ui';

const TIMES = Array.from({ length: ((20 - 6) * 60) / SLOT_STEP_MINUTES + 1 }, (_, i) => {
  const m = 6 * 60 + i * SLOT_STEP_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});

/** Ütemezés: automatikus ajánlás + kézi kiosztás, ugyanazzal a szerveroldali szabállyal (R-09, R-10, R-11). */
@Component({
  selector: 'ff-scheduling-panel',
  imports: [FormsModule, ...UI],
  template: `
    <div class="ff-card ff-sched" id="utemezes" tabindex="-1">
      <h2 class="h5">{{ wo().status === 'scheduled' ? 'Átütemezés' : 'Ütemezés' }}</h2>
      <ul class="nav nav-tabs mb-3" role="tablist">
        <li class="nav-item" role="presentation">
          <button type="button" class="nav-link" role="tab" [class.active]="tab() === 'suggest'" [attr.aria-selected]="tab() === 'suggest'" (click)="tab.set('suggest')">Időpontajánlás</button>
        </li>
        <li class="nav-item" role="presentation">
          <button type="button" class="nav-link" role="tab" [class.active]="tab() === 'manual'" [attr.aria-selected]="tab() === 'manual'" (click)="tab.set('manual')">Kézi kiosztás</button>
        </li>
        <li class="nav-item" role="presentation">
          <button type="button" class="nav-link" role="tab" [class.active]="tab() === 'travel'" [attr.aria-selected]="tab() === 'travel'" (click)="tab.set('travel')" data-testid="tab-travel"><i class="bi bi-car-front me-1" aria-hidden="true"></i>Menetidő</button>
        </li>
      </ul>

      @if (tab() === 'travel') {
        <div class="d-flex flex-wrap gap-2 align-items-end mb-3">
          <div>
            <label class="form-label small mb-0" for="t-date">Nap</label>
            <input id="t-date" type="date" class="form-control" [(ngModel)]="travelDate" [min]="today" />
          </div>
          <div>
            <label class="form-label small mb-0" for="t-time">Tervezett kezdés</label>
            <select id="t-time" class="form-select" [(ngModel)]="travelTime">
              <option value="">nap vége (utolsó munka után)</option>
              @for (t of times; track t) { <option [value]="t">{{ t }}</option> }
            </select>
          </div>
          <button type="button" class="btn btn-ff" (click)="loadTravel()" [disabled]="travelBusy()" data-testid="travel-load"><i class="bi bi-signpost-split me-1" aria-hidden="true"></i>Menetidők számolása</button>
        </div>
        @if (travelBusy()) { <ff-loading text="Menetidők számolása…" /> }
        @if (travel(); as tr) {
          @for (n of tr.notes; track $index) { <div class="alert alert-info small py-2" role="status">{{ n }}</div> }
          <div class="table-responsive">
            <table class="table table-sm align-middle mb-1" data-testid="travel-table">
              <thead><tr><th>Technikus</th><th>Honnan indul</th><th class="text-nowrap">Indulás</th><th class="text-nowrap">Menetidő</th><th class="text-nowrap">Legkorábbi érkezés</th><th></th></tr></thead>
              <tbody>
                @for (o of tr.options; track o.technicianId) {
                  <tr [class.ff-travel-off]="!o.eligible" [attr.title]="o.eligible ? null : 'Nem választható: ' + o.ineligibleReason" data-testid="travel-row">
                    <td class="text-nowrap fw-semibold">{{ o.technicianName }}
                      @if (!o.eligible) { <div class="small fw-normal">területen / kompetencián kívül</div> }
                      @if (o.visitsToday) { <div class="small fw-normal ff-muted">{{ o.visitsToday }} munka aznap</div> }
                    </td>
                    <td class="small">{{ o.worksToday ? o.origin.label : 'Aznap nem dolgozik' }}</td>
                    <td class="text-nowrap">{{ o.origin.departAt !== null ? time(o.origin.departAt) : '–' }}</td>
                    <td class="text-nowrap">@if (o.travelMinutes !== null) { {{ o.travelMinutes }} perc@if (o.estimated) { <span class="ff-muted small" title="Légvonalbeli becslés"> (becslés)</span> } } @else { – }</td>
                    <td class="text-nowrap fw-semibold">{{ o.earliestArrival !== null && o.worksToday ? time(o.earliestArrival) : '–' }}</td>
                    <td class="text-end">@if (o.eligible && o.worksToday) { <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" (click)="prefillManual(o)">Kézi kiosztás</button> }</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="small ff-muted mb-0">Autós menetidő az előző munka helyszínéről (reggel a lakhely településéről), Budapesten csúcsidőben (7–9, 15–18 óra) +20%-kal. Becslés, rangsorolásra való. A szürke sorok tájékoztatásul látszanak, nekik nem osztható ki. Térkép: © OpenStreetMap-közreműködők, menetidő: openrouteservice.</p>
        }
      } @else if (tab() === 'suggest') {
        <div class="d-flex flex-wrap gap-2 align-items-end mb-3">
          <div>
            <label class="form-label small mb-0" for="s-from">Ettől a naptól</label>
            <input id="s-from" type="date" class="form-control" [(ngModel)]="fromDate" [min]="today" />
          </div>
          <div>
            <label class="form-label small mb-0" for="s-days">Napok</label>
            <select id="s-days" class="form-select" [(ngModel)]="days">
              <option [ngValue]="3">3 nap</option><option [ngValue]="7">7 nap</option><option [ngValue]="14">14 nap</option>
            </select>
          </div>
          <div>
            <label class="form-label small mb-0" for="s-tech">Technikus</label>
            <select id="s-tech" class="form-select" (change)="suggestTech.set(selectValue($event))">
              <option value="" [selected]="!suggestTech()">Bármelyik alkalmas</option>
              @for (t of eligible(); track t.tech.uid) { <option [value]="t.tech.uid" [selected]="t.tech.uid === suggestTech()">{{ t.tech.displayName }}</option> }
            </select>
          </div>
          <button type="button" class="btn btn-ff" (click)="suggest()" [disabled]="busy() || suggestBusy()"><i class="bi bi-search me-1" aria-hidden="true"></i>Időpontok keresése</button>
        </div>
        @if (suggestBusy()) { <ff-loading text="Szabad időpontok keresése…" /> }
        @if (explanation().length) {
          <div class="alert alert-warning" role="status" data-testid="no-slot-explanation">
            <strong>Nincs megfelelő időpont{{ searchedRange() }}.</strong>
            <ul class="mb-0 mt-1">@for (l of explanation(); track $index) { <li>{{ l }}</li> }</ul>
          </div>
          <div class="ff-next-steps" aria-labelledby="ns-title">
            <h3 id="ns-title" class="ff-section-title mb-2">Következő lépés</h3>
            <div class="d-flex flex-wrap gap-2">
              <button type="button" class="btn btn-sm btn-ff" (click)="searchLater()" [disabled]="suggestBusy()">Későbbi napok keresése</button>
              <button type="button" class="btn btn-sm btn-ff" (click)="tab.set('manual')">Kézi kiosztásra váltok</button>
            </div>
            @if (!wo().external) { <p class="small ff-muted mt-2 mb-0">Vagy küldj foglalási linket az ügyfélnek, és ő választ a szabad időpontok közül.</p> }
          </div>
        }
        @if (slots().length) {
          <div class="ff-slot-days" role="group" aria-label="Ajánlott időpontok">
            @for (g of slotGroups(); track g.date) {
              <div class="ff-slot-day">
                <h3 class="ff-slot-day-title"><span class="text-capitalize">{{ g.label }}</span> <span class="ff-muted fw-normal">· {{ g.slots.length }} lehetőség</span></h3>
                <div class="ff-slot-grid">
                  @for (s of g.slots; track s.start + s.technicianId) {
                    <button type="button" class="ff-slot-option" [attr.aria-pressed]="isSelected(s)" (click)="selected.set(s)" [disabled]="busy()">
                      <span class="ff-slot-time">{{ time(s.start) }}–{{ time(s.end) }}</span>
                      <span class="ff-slot-tech">{{ s.technicianName }}</span>
                    </button>
                  }
                </div>
              </div>
            }
          </div>
          @if (selected(); as sel) {
            <div class="ff-confirm-bar" data-testid="slot-confirm">
              <div class="ff-confirm-summary">
                <div class="ff-section-title mb-1">Kiválasztott időpont</div>
                <div class="fw-semibold">{{ range(sel) }}</div>
                <div class="small">{{ sel.technicianName }} · {{ wo().snapshot.durationMinutes }} perc munka + {{ wo().snapshot.travelBufferMinutes }} perc utazás</div>
              </div>
              <button type="button" class="btn btn-mint ff-touch" (click)="book(sel.technicianId, sel.start)" [disabled]="busy()">
                @if (busy()) { <span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span> }
                Időpont megerősítése
              </button>
            </div>
          }
          <p class="small ff-muted mt-2 mb-0">Az első lehetőség a javaslat: több alkalmas technikus esetén az aznap legkevésbé terhelt kolléga, egyezésnél név szerint. Bármelyik másik időpont kijelölhető.</p>
        }
      } @else {
        <div class="row g-2 align-items-end">
          <div class="col-md-5">
            <label class="form-label small mb-0" for="m-tech">Technikus</label>
            <!-- A kijelölést a signal tartja: az aszinkron érkező lista újrarajzolása sem állítja vissza „Válassz…”-ra. -->
            <select id="m-tech" class="form-select" (change)="manualTech.set(selectValue($event))">
              <option value="" [selected]="!manualTech()">Válassz…</option>
              @for (t of evaluated(); track t.tech.uid) {
                <option [value]="t.tech.uid" [disabled]="!t.eligible" [selected]="t.tech.uid === manualTech()">{{ t.tech.displayName }}{{ t.eligible ? '' : ' – nem választható: ' + t.reason }}</option>
              }
            </select>
          </div>
          <div class="col-md-3">
            <label class="form-label small mb-0" for="m-date">Dátum</label>
            <input id="m-date" type="date" class="form-control" [(ngModel)]="manualDate" [min]="today" />
          </div>
          <div class="col-md-2">
            <label class="form-label small mb-0" for="m-time">Kezdés</label>
            <select id="m-time" class="form-select" [(ngModel)]="manualTime">
              @for (t of times; track t) { <option [value]="t">{{ t }}</option> }
            </select>
          </div>
          <div class="col-md-2">
            <button type="button" class="btn btn-mint w-100" (click)="manual()" [disabled]="busy() || !manualTech() || !manualDate">Kiosztás</button>
          </div>
        </div>
        @if (conflictPending(); as cp) {
          <div class="alert alert-warning mt-3 mb-0" role="alertdialog" aria-labelledby="conflict-title" data-testid="conflict-confirm">
            <div id="conflict-title" class="fw-semibold mb-1"><i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>Ez az időpont már foglalt</div>
            <div class="small mb-2">{{ cp.message }} Biztosan kiosztod így is? A naptárban és a technikus Feladataim oldalán ütközésként jelenik meg.</div>
            <button type="button" class="btn btn-sm btn-warning me-2" (click)="confirmConflict()" [disabled]="busy()">Igen, kiosztom ütközéssel</button>
            <button type="button" class="btn btn-sm btn-ff" (click)="conflictPending.set(null)" [disabled]="busy()">Mégse</button>
          </div>
        }
      }
      @if (error()) { <div class="alert alert-danger mt-3 mb-0" role="alert">{{ error() }}</div> }
    </div>
  `,
})
export class SchedulingPanelComponent {
  private readonly ops = inject(OperationsApi);
  private readonly travelApi = inject(TravelApi);
  private readonly toast = inject(ToastService);
  wo = input.required<WorkOrder>();
  technicians = input.required<TechnicianProfile[]>();
  areas = input.required<Area[]>();
  skills = input.required<Skill[]>();

  protected readonly times = TIMES;
  protected readonly today = localDateOf(Date.now());
  protected readonly tab = signal<'suggest' | 'manual' | 'travel'>('suggest');
  protected readonly busy = signal(false);
  protected readonly suggestBusy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly slots = signal<SuggestedSlotDto[]>([]);
  protected readonly explanation = signal<string[]>([]);
  protected fromDate: LocalDate = this.today;
  protected days = 7;
  protected readonly suggestTech = signal('');
  protected readonly manualTech = signal('');
  protected readonly selected = signal<SuggestedSlotDto | null>(null);
  /** Kézi kiosztásnál foglalt időpont: megerősítés után ütközéssel is kiosztható. */
  protected readonly conflictPending = signal<{ technicianId: string; start: number; message: string } | null>(null);
  private readonly searched = signal<{ from: string; to: string } | null>(null);
  protected manualDate: LocalDate = addDays(this.today, 1);
  protected travelDate: LocalDate = addDays(this.today, 1);
  protected travelTime = '';
  protected readonly travel = signal<TravelOptionsDto | null>(null);
  protected readonly travelBusy = signal(false);
  protected manualTime = '09:00';

  private readonly job = computed<JobSpec>(() => ({
    postalCode: this.wo().snapshot.postalCode,
    durationMinutes: this.wo().snapshot.durationMinutes,
    travelBufferMinutes: this.wo().snapshot.travelBufferMinutes,
    requiredSkillIds: this.wo().snapshot.requiredSkillIds,
  }));
  private readonly skillNames = computed(() => Object.fromEntries(this.skills().map((s) => [s.id, s.name])));
  /** Ugyanaz a `shared` szabály, mint a szerveren (a mentéskor a szerver újraellenőriz). */
  protected readonly evaluated = computed(() =>
    this.technicians().map((tech) => {
      const sched: SchedTechnician = { id: tech.uid, displayName: tech.displayName, active: tech.active, isTechnician: true, areaIds: tech.areaIds, skillIds: tech.skillIds, workingHours: tech.workingHours, absences: [] };
      const r = checkEligibility(sched, this.job(), this.areas());
      return { tech, eligible: r.eligible, reason: r.eligible ? '' : r.reasons.map((x) => describeIneligibility(x, this.job(), this.skillNames())).join('; ') };
    }),
  );
  protected readonly eligible = computed(() => this.evaluated().filter((t) => t.eligible));

  /** Napok szerint csoportosított ajánlatok, a szerver sorrendjében. */
  protected readonly slotGroups = computed(() => {
    const map = new Map<LocalDate, SuggestedSlotDto[]>();
    for (const s of this.slots()) {
      const d = localDateOf(s.start);
      map.set(d, [...(map.get(d) ?? []), s]);
    }
    return [...map.entries()].map(([date, slots]) => ({ date, slots, label: this.dayLabel(date) }));
  });
  protected readonly searchedRange = computed(() => {
    const r = this.searched();
    return r ? ` (${formatLocalDateHu(r.from)} – ${formatLocalDateHu(r.to)})` : '';
  });

  range(s: { start: number; end: number }) {
    return formatRangeHu(s.start, s.end);
  }
  time(ms: number) {
    return formatTimeHu(ms);
  }
  isSelected(s: SuggestedSlotDto) {
    const x = this.selected();
    return !!x && x.start === s.start && x.technicianId === s.technicianId;
  }
  selectValue(e: Event) {
    return (e.target as HTMLSelectElement).value;
  }

  async suggest() {
    this.suggestBusy.set(true);
    this.error.set(null);
    this.slots.set([]);
    this.selected.set(null);
    this.explanation.set([]);
    this.searched.set(null);
    try {
      const r = await this.ops.suggestSlots({ workOrderId: this.wo().id, fromDate: this.fromDate, days: this.days, technicianId: this.suggestTech() || undefined });
      this.slots.set(r.slots);
      // Az első ajánlat a javaslat; a többi kijelölhető marad.
      this.selected.set(r.slots[0] ?? null);
      this.explanation.set(r.slots.length ? [] : r.explanation);
      this.searched.set({ from: r.fromDate, to: r.toDate });
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.suggestBusy.set(false);
    }
  }

  /** Üres eredménynél: a következő időszak keresése. */
  searchLater() {
    const r = this.searched();
    this.fromDate = r ? addDays(r.to, 1) : addDays(this.fromDate, this.days);
    return this.suggest();
  }

  async loadTravel() {
    this.travelBusy.set(true);
    this.error.set(null);
    try {
      this.travel.set(await this.travelApi.travelOptions({ workOrderId: this.wo().id, date: this.travelDate, ...(this.travelTime ? { start: zonedMs(this.travelDate, this.travelTime) } : {}) }));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.travelBusy.set(false);
    }
  }

  /** A legkorábbi érkezést a következő idősávra kerekítve átviszi a kézi kiosztásba. */
  prefillManual(o: TravelOption) {
    this.manualTech.set(o.technicianId);
    this.manualDate = this.travelDate;
    const at = this.travelTime ? zonedMs(this.travelDate, this.travelTime) : (o.earliestArrival ?? zonedMs(this.travelDate, '08:00'));
    const step = SLOT_STEP_MINUTES * 60_000;
    const rounded = Math.ceil(at / step) * step;
    const hhmm = formatTimeHu(rounded);
    this.manualTime = this.times.includes(hhmm) ? hhmm : this.manualTime;
    this.tab.set('manual');
  }

  manual() {
    return this.book(this.manualTech(), zonedMs(this.manualDate, this.manualTime), { manual: true });
  }

  confirmConflict() {
    const cp = this.conflictPending();
    if (cp) return this.book(cp.technicianId, cp.start, { manual: true, allowConflict: true });
    return Promise.resolve();
  }

  async book(technicianId: string, start: number, opts: { manual?: boolean; allowConflict?: boolean } = {}) {
    this.busy.set(true);
    this.error.set(null);
    this.conflictPending.set(null);
    try {
      const r = await this.ops.scheduleVisit({ workOrderId: this.wo().id, technicianId, start, ...(opts.allowConflict ? { allowConflict: true } : {}) });
      this.toast.show(`${r.rescheduled ? 'Átütemezve' : 'Lefoglalva'}: ${formatRangeHu(r.start, r.end)} – ${r.technicianName}`);
      this.slots.set([]);
      this.selected.set(null);
    } catch (e) {
      const err = toAppError(e);
      if (opts.manual && !opts.allowConflict && err.code === 'CONFLICT') {
        this.conflictPending.set({ technicianId, start, message: err.message });
        return;
      }
      this.error.set(errorText(e));
      if (this.slots().length) await this.suggest();
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly dayLabel = (d: LocalDate) => `${formatLocalDateHu(d)} ${formatWeekdayHu(d)}`;
}
