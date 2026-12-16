import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  SLOT_STEP_MINUTES,
  addDays,
  checkEligibility,
  describeIneligibility,
  formatLocalDateHu,
  formatRangeHu,
  formatWeekdayHu,
  localDateOf,
  zonedMs,
  type Area,
  type JobSpec,
  type LocalDate,
  type SchedTechnician,
  type Skill,
  type TechnicianProfile,
  type WorkOrder,
} from '@shared';
import { OperationsApi, type SuggestedSlotDto } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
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
    <div class="ff-card">
      <h2 class="h5">{{ wo().status === 'scheduled' ? 'Átütemezés' : 'Ütemezés' }}</h2>
      <ul class="nav nav-tabs mb-3" role="tablist">
        <li class="nav-item" role="presentation">
          <button type="button" class="nav-link" role="tab" [class.active]="tab() === 'suggest'" [attr.aria-selected]="tab() === 'suggest'" (click)="tab.set('suggest')">Időpontajánlás</button>
        </li>
        <li class="nav-item" role="presentation">
          <button type="button" class="nav-link" role="tab" [class.active]="tab() === 'manual'" [attr.aria-selected]="tab() === 'manual'" (click)="tab.set('manual')">Kézi kiosztás</button>
        </li>
      </ul>

      @if (tab() === 'suggest') {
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
            <select id="s-tech" class="form-select" [(ngModel)]="suggestTech">
              <option value="">Bármelyik alkalmas</option>
              @for (t of eligible(); track t.tech.uid) { <option [value]="t.tech.uid">{{ t.tech.displayName }}</option> }
            </select>
          </div>
          <button type="button" class="btn btn-primary" (click)="suggest()" [disabled]="busy()">Időpontok keresése</button>
        </div>
        @if (suggestBusy()) { <ff-loading text="Szabad időpontok keresése…" /> }
        @if (explanation().length) {
          <div class="alert alert-warning" role="status" data-testid="no-slot-explanation">
            <strong>Nincs megfelelő időpont.</strong>
            <ul class="mb-0 mt-1">@for (l of explanation(); track $index) { <li>{{ l }}</li> }</ul>
          </div>
        }
        @if (slots().length) {
          <div class="list-group" style="max-height: 360px; overflow:auto">
            @for (s of slots(); track s.start + s.technicianId) {
              <div class="list-group-item d-flex justify-content-between align-items-center gap-2">
                <span><strong>{{ range(s) }}</strong> · {{ s.technicianName }}</span>
                <button type="button" class="btn btn-sm btn-mint" (click)="book(s.technicianId, s.start)" [disabled]="busy()">Lefoglalom</button>
              </div>
            }
          </div>
          <p class="small ff-muted mt-2 mb-0">Több alkalmas technikus esetén a rendszer az aznap legkevésbé terhelt kollégát javasolja, egyezésnél név szerint.</p>
        }
      } @else {
        <div class="row g-2 align-items-end">
          <div class="col-md-5">
            <label class="form-label small mb-0" for="m-tech">Technikus</label>
            <select id="m-tech" class="form-select" [(ngModel)]="manualTech">
              <option value="">Válassz…</option>
              @for (t of evaluated(); track t.tech.uid) {
                <option [value]="t.tech.uid" [disabled]="!t.eligible">{{ t.tech.displayName }}{{ t.eligible ? '' : ' – nem választható: ' + t.reason }}</option>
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
            <button type="button" class="btn btn-primary w-100" (click)="manual()" [disabled]="busy() || !manualTech || !manualDate">Kiosztás</button>
          </div>
        </div>
        <ul class="small mt-3 mb-0 list-unstyled" aria-label="Technikusok alkalmassága">
          @for (t of evaluated(); track t.tech.uid) {
            <li [class.text-muted]="!t.eligible">{{ t.eligible ? '✔' : '✖' }} {{ t.tech.displayName }} – {{ t.eligible ? 'illetékes, minden kompetenciával' : t.reason }}</li>
          }
        </ul>
      }
      @if (error()) { <div class="alert alert-danger mt-3 mb-0" role="alert">{{ error() }}</div> }
    </div>
  `,
})
export class SchedulingPanelComponent {
  private readonly ops = inject(OperationsApi);
  private readonly toast = inject(ToastService);
  wo = input.required<WorkOrder>();
  technicians = input.required<TechnicianProfile[]>();
  areas = input.required<Area[]>();
  skills = input.required<Skill[]>();

  protected readonly times = TIMES;
  protected readonly today = localDateOf(Date.now());
  protected readonly tab = signal<'suggest' | 'manual'>('suggest');
  protected readonly busy = signal(false);
  protected readonly suggestBusy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly slots = signal<SuggestedSlotDto[]>([]);
  protected readonly explanation = signal<string[]>([]);
  protected fromDate: LocalDate = this.today;
  protected days = 7;
  protected suggestTech = '';
  protected manualTech = '';
  protected manualDate: LocalDate = addDays(this.today, 1);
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

  range(s: { start: number; end: number }) {
    return formatRangeHu(s.start, s.end);
  }

  async suggest() {
    this.suggestBusy.set(true);
    this.error.set(null);
    this.slots.set([]);
    this.explanation.set([]);
    try {
      const r = await this.ops.suggestSlots({ workOrderId: this.wo().id, fromDate: this.fromDate, days: this.days, technicianId: this.suggestTech || undefined });
      this.slots.set(r.slots);
      this.explanation.set(r.slots.length ? [] : r.explanation);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.suggestBusy.set(false);
    }
  }

  manual() {
    return this.book(this.manualTech, zonedMs(this.manualDate, this.manualTime));
  }

  async book(technicianId: string, start: number) {
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await this.ops.scheduleVisit({ workOrderId: this.wo().id, technicianId, start });
      this.toast.show(`${r.rescheduled ? 'Átütemezve' : 'Lefoglalva'}: ${formatRangeHu(r.start, r.end)} – ${r.technicianName}`);
      this.slots.set([]);
    } catch (e) {
      this.error.set(errorText(e));
      if (this.slots().length) await this.suggest();
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly dayLabel = (d: LocalDate) => `${formatLocalDateHu(d)} ${formatWeekdayHu(d)}`;
}
