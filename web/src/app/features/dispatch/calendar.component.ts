import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatLocalDateHu, formatTimeHu, formatWeekdayHu, localDateOf, minuteOfLocalDay, workingIntervals, type LocalDate, type TechnicianProfile, type Visit } from '@shared';

const DAY_START = 7 * 60;
const DAY_END = 19 * 60;
const HOUR_PX = 52;

interface Block {
  visit: Visit;
  top: number;
  height: number;
  bufTop: number;
  bufHeight: number;
}

/** Napi / heti munkaszervezői naptár (docs/UX.md 3). */
@Component({
  selector: 'ff-calendar',
  imports: [RouterLink],
  template: `
    @if (mode() === 'day') {
      <div class="ff-cal" [style.grid-template-columns]="'56px repeat(' + technicians().length + ', minmax(160px, 1fr))'" role="grid" aria-label="Napi naptár">
        <div class="ff-cal-head">Idő</div>
        @for (t of technicians(); track t.uid) {
          <div class="ff-cal-head" role="columnheader">{{ t.displayName }}</div>
        }
        <div class="ff-cal-hours">
          @for (h of hours; track h) {
            <div class="ff-cal-hour">{{ h }}:00</div>
          }
        </div>
        @for (t of technicians(); track t.uid) {
          <div class="ff-cal-col" [style.height.px]="totalPx" [attr.aria-label]="t.displayName + ' kiszállásai'">
            @for (o of offBlocks(t); track $index) {
              <div class="ff-cal-off" [style.top.px]="o.top" [style.height.px]="o.height" [title]="o.label"></div>
            }
            @for (b of blocksFor(t.uid); track b.visit.id) {
              <div class="ff-cal-buffer" [style.top.px]="b.bufTop" [style.height.px]="b.bufHeight" aria-hidden="true"></div>
              <a class="ff-cal-event {{ b.visit.status }}" [routerLink]="['/munkalapok', b.visit.workOrderId]" [style.top.px]="b.top" [style.height.px]="b.height"
                 [attr.aria-label]="label(b.visit)">
                <strong>{{ time(b.visit.start) }}–{{ time(b.visit.end) }}</strong> {{ b.visit.workOrderNumber }}<br />
                {{ b.visit.snapshot.siteName }}<br /><span class="ff-muted">{{ b.visit.snapshot.serviceName }}</span>
              </a>
            }
          </div>
        }
      </div>
      @if (!technicians().length) { <p class="ff-muted mt-2">Nincs a szűrésnek megfelelő technikus.</p> }
    } @else {
      <div class="table-responsive">
        <table class="ff-week" aria-label="Heti naptár">
          <thead>
            <tr>
              <th scope="col">Technikus</th>
              @for (d of weekDates(); track d) {
                <th scope="col">{{ weekday(d) }}<br /><span class="fw-normal">{{ dateLabel(d) }}</span></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (t of technicians(); track t.uid) {
              <tr>
                <th scope="row" class="bg-white text-body small">{{ t.displayName }}</th>
                @for (d of weekDates(); track d) {
                  <td [class.bg-light]="!worksOn(t, d)">
                    @for (v of cell(t.uid, d); track v.id) {
                      <a class="ff-week-chip {{ v.status }}" [routerLink]="['/munkalapok', v.workOrderId]" [attr.aria-label]="label(v)">
                        <strong>{{ time(v.start) }}</strong> {{ v.snapshot.siteName }}
                      </a>
                    }
                  </td>
                }
              </tr>
            } @empty {
              <tr><td [attr.colspan]="weekDates().length + 1" class="ff-muted">Nincs a szűrésnek megfelelő technikus.</td></tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class CalendarComponent {
  mode = input.required<'day' | 'week'>();
  date = input.required<LocalDate>();
  weekDates = input<LocalDate[]>([]);
  technicians = input.required<TechnicianProfile[]>();
  visits = input.required<Visit[]>();

  protected readonly hours = Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, i) => String(7 + i).padStart(2, '0'));
  protected readonly totalPx = ((DAY_END - DAY_START) / 60) * HOUR_PX;

  private readonly byTech = computed(() => {
    const m = new Map<string, Visit[]>();
    for (const v of this.visits()) m.set(v.technicianId, [...(m.get(v.technicianId) ?? []), v]);
    return m;
  });

  protected time = (d: Date) => formatTimeHu(d);
  protected weekday = (d: LocalDate) => formatWeekdayHu(d);
  protected dateLabel = (d: LocalDate) => formatLocalDateHu(d).slice(6);
  protected label = (v: Visit) => `${v.workOrderNumber}, ${v.snapshot.siteName}, ${formatTimeHu(v.start)}–${formatTimeHu(v.end)}, ${v.technicianName}`;
  private px = (min: number) => ((Math.min(Math.max(min, DAY_START), DAY_END) - DAY_START) / 60) * HOUR_PX;

  blocksFor(uid: string): Block[] {
    return (this.byTech().get(uid) ?? [])
      .filter((v) => localDateOf(+v.start) === this.date())
      .map((v) => {
        const s = minuteOfLocalDay(+v.start);
        const e = minuteOfLocalDay(+v.end);
        const b = v.travelBufferMinutes;
        return { visit: v, top: this.px(s), height: Math.max(this.px(e) - this.px(s), 22), bufTop: this.px(s - b), bufHeight: this.px(e + b) - this.px(s - b) };
      });
  }

  offBlocks(t: TechnicianProfile): { top: number; height: number; label: string }[] {
    const d = this.date();
    const ivs = workingIntervals(t.workingHours, d).map((iv) => [minuteOfLocalDay(iv.start), minuteOfLocalDay(iv.end)] as const);
    const out: { top: number; height: number; label: string }[] = [];
    let cursor = DAY_START;
    for (const [s, e] of ivs) {
      if (s > cursor) out.push({ top: this.px(cursor), height: this.px(s) - this.px(cursor), label: 'Munkaidőn kívül' });
      cursor = Math.max(cursor, e);
    }
    if (cursor < DAY_END) out.push({ top: this.px(cursor), height: this.px(DAY_END) - this.px(cursor), label: 'Munkaidőn kívül' });
    for (const a of t.absences ?? []) {
      const as = +a.start;
      const ae = +a.end;
      if (localDateOf(as) > d || localDateOf(ae - 1) < d) continue;
      const s = localDateOf(as) < d ? DAY_START : minuteOfLocalDay(as);
      const e = localDateOf(ae - 1) > d ? DAY_END : minuteOfLocalDay(ae) || DAY_END;
      out.push({ top: this.px(s), height: this.px(e) - this.px(s), label: `Távollét: ${a.reason}` });
    }
    return out;
  }

  cell(uid: string, d: LocalDate): Visit[] {
    return (this.byTech().get(uid) ?? []).filter((v) => localDateOf(+v.start) === d);
  }

  worksOn(t: TechnicianProfile, d: LocalDate): boolean {
    return workingIntervals(t.workingHours, d).length > 0;
  }
}
