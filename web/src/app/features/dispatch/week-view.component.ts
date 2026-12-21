import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  VISIT_STATUS_LABELS,
  dayLoad,
  formatLoadHu,
  formatLocalDateHu,
  formatTimeHu,
  formatWeekdayHu,
  localDateOf,
  workingIntervals,
  type LocalDate,
  type TechnicianProfile,
  type Visit,
  visitConflicts,
  describeVisitConflict,
} from '@shared';

/** Heti nézet (V11-05): technikus × nap, hétfői hétkezdettel. A napfejléc és az üres cella a napi nézetre, a kártya a munkalapra visz. */
@Component({
  selector: 'ff-week-view',
  imports: [RouterLink],
  template: `
    <div class="ff-week-scroll">
      <table class="ff-week" aria-label="Heti naptár">
        <thead>
          <tr>
            <th scope="col" class="ff-week-corner">Technikus</th>
            @for (d of weekDates(); track d) {
              <th scope="col" [class.today]="d === today()">
                <button type="button" class="ff-week-day" (click)="openDay.emit(d)" [attr.aria-label]="'Napi nézet: ' + dateLabel(d) + ' ' + weekday(d)">
                  <span class="text-capitalize">{{ weekday(d) }}</span><span class="fw-normal">{{ dateLabel(d).slice(6) }}</span>
                </button>
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @for (t of technicians(); track t.uid) {
            <tr>
              <th scope="row" class="ff-week-name"><button type="button" class="ff-tl-name-btn" data-testid="tech-pick" [title]="t.displayName + ': csak az ő naptára és kiosztott munkái'" (click)="pickTech.emit(t.uid)">{{ t.displayName }}</button></th>
              @for (d of weekDates(); track d) {
                <td [class.off]="!worksOn(t, d)" [class.today]="d === today()">
                  <div class="ff-week-cell">
                    @for (v of cell(t.uid, d); track v.id) {
                      <a class="ff-week-chip {{ v.status }}" [class.dim]="isDim(v)" [class.conflict]="conflicts().has(v.id)" [routerLink]="['/munkalapok', v.workOrderId]" [attr.aria-label]="label(v)" [title]="label(v)">
                        @if (conflicts().has(v.id)) { <i class="bi bi-exclamation-triangle-fill me-1" aria-hidden="true"></i> }<strong>{{ time(v.start) }}</strong> {{ v.snapshot.siteName }}
                      </a>
                    }
                    <button type="button" class="ff-week-open" (click)="openDay.emit(d)" [attr.aria-label]="t.displayName + ', ' + dateLabel(d) + ': napi nézet'">
                      @if (worksOn(t, d)) { {{ load(t, d) }} } @else { nincs munkaidő }
                    </button>
                  </div>
                </td>
              }
            </tr>
          } @empty {
            <tr><td [attr.colspan]="weekDates().length + 1" class="ff-muted">Nincs a szűrésnek megfelelő technikus.</td></tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class WeekViewComponent {
  weekDates = input.required<LocalDate[]>();
  technicians = input.required<TechnicianProfile[]>();
  visits = input.required<Visit[]>();
  areaPostalCodes = input<string[] | null>(null);
  today = input<LocalDate>(localDateOf(Date.now()));
  openDay = output<LocalDate>();
  pickTech = output<string>();

  private readonly byTechDay = computed(() => {
    const m = new Map<string, Visit[]>();
    for (const v of this.visits()) {
      if (v.status === 'cancelled') continue;
      const k = `${v.technicianId}|${localDateOf(+v.start)}`;
      m.set(k, [...(m.get(k) ?? []), v]);
    }
    for (const list of m.values()) list.sort((a, b) => +a.start - +b.start);
    return m;
  });

  protected readonly conflicts = computed(() => visitConflicts(this.visits()));
  protected time = (d: Date) => formatTimeHu(d);
  protected weekday = (d: LocalDate) => formatWeekdayHu(d);
  protected dateLabel = (d: LocalDate) => formatLocalDateHu(d);
  protected label = (v: Visit) =>
    `${v.workOrderNumber}, ${v.snapshot.siteName}, ${formatTimeHu(v.start)}–${formatTimeHu(v.end)}, ${v.technicianName}, ${VISIT_STATUS_LABELS[v.status]}${this.isDim(v) ? ', szűrésen kívüli helyszín' : ''}${this.conflicts().has(v.id) ? ', ' + describeVisitConflict(this.conflicts().get(v.id)!) : ''}`;
  protected isDim = (v: Visit) => {
    const a = this.areaPostalCodes();
    return !!a && !a.includes(v.postalCode);
  };

  cell(uid: string, d: LocalDate): Visit[] {
    return this.byTechDay().get(`${uid}|${d}`) ?? [];
  }
  worksOn(t: TechnicianProfile, d: LocalDate): boolean {
    return workingIntervals(t.workingHours, d).length > 0;
  }
  load(t: TechnicianProfile, d: LocalDate): string {
    return formatLoadHu(dayLoad(t.workingHours, (t.absences ?? []).map((a) => ({ start: +a.start, end: +a.end })), d, this.cell(t.uid, d).map((v) => ({ start: +v.start, end: +v.end, status: v.status }))));
  }
}
