import { Component, ElementRef, computed, input, output, viewChild } from '@angular/core';
import {
  VISIT_STATUS_LABELS,
  dayLoad,
  formatLoadHu,
  formatTimeHu,
  localDateOf,
  type LocalDate,
  type TechnicianProfile,
  type Visit,
  visitConflicts,
  describeVisitConflict,
} from '@shared';
import type { Density } from '../../../core/preferences';
import { MonogramComponent } from '../../../shell/brand';
import { CROSS_PX, UNIT_PX, TimeScale, computeWindow, offHours, sizeClass, type Axis } from './timeline.model';

export interface RowEligibility {
  ok: boolean;
  reason?: string;
}
export interface Ghost {
  techId: string;
  start: number;
  end: number;
  bufferMinutes: number;
  ok: boolean;
  label: string;
}
export interface Hit {
  techId: string;
  start: number;
}

const STATUS_ICON: Record<string, string> = {
  scheduled: 'bi-calendar-check',
  in_progress: 'bi-play-circle-fill',
  completed: 'bi-check-circle-fill',
  cancelled: 'bi-x-circle',
};

/**
 * Napi idővonal (V11-01/02): egy komponens, két tengely. Vízszintesen a technikusok sorok,
 * függőlegesen oszlopok; minden méret a közös TimeScale-ből jön (pontosan időarányos kártyák).
 */
export interface TravelLegView {
  minutes: number | null;
  gapMinutes: number | null;
  estimated?: boolean;
  fromLabel: string;
}

@Component({
  selector: 'ff-day-timeline',
  imports: [MonogramComponent],
  host: { class: 'ff-tl', '[class.ff-tl-h]': "axis() === 'horizontal'", '[class.ff-tl-v]': "axis() === 'vertical'", '[class.placing]': 'placementMode()', '[class.density-compact]': "density() === 'compact'", '[class.density-normal]': "density() === 'normal'", '(click)': 'onHostClick($event)' },
  template: `
    <div #scroller class="ff-tl-scroll" tabindex="-1" (scroll)="scrolled.emit({ left: scroller.scrollLeft, top: scroller.scrollTop })"
         [style.--ff-unit.px]="unitPx()" [style.--ff-cross.px]="crossPx()" [style.--ff-track.px]="scale().totalPx">
      <div class="ff-tl-grid">
        <div class="ff-tl-axis" aria-hidden="true">
          <div class="ff-tl-corner">{{ axis() === 'horizontal' ? 'Technikus' : 'Idő' }}</div>
          <div class="ff-tl-ticks">
            @for (t of ticks(); track t.px) {
              <span class="ff-tl-tick" [class.major]="t.major" [style]="at(t.px)">@if (t.label) {<span class="ff-tl-tick-label">{{ t.label }}</span>}</span>
            }
            @if (nowPx() !== null) {
              <span class="ff-tl-now-label" [style]="at(nowPx()!)" data-testid="now-label">{{ nowLabel() }}</span>
            }
          </div>
        </div>
        <div class="ff-tl-rows" role="list" [attr.aria-label]="'Napi idővonal, ' + rows().length + ' technikus'">
          @for (r of rows(); track r.tech.uid) {
            <div class="ff-tl-row" role="listitem" [class.inelig]="r.elig && !r.elig.ok" [class.elig]="r.elig?.ok" [attr.data-row-tech]="r.tech.uid">
              <div class="ff-tl-name">
                <ff-monogram [name]="r.tech.displayName" size="sm" />
                <div class="ff-tl-name-body">
                  <button type="button" class="ff-tl-name-text ff-tl-name-btn text-truncate" [title]="r.tech.displayName + ': csak az ő naptára és kiosztott munkái'" data-testid="tech-pick" (click)="pickTech.emit(r.tech.uid)">{{ r.tech.displayName }}</button>
                  <span class="ff-tl-load" [attr.aria-label]="'Terheltség: ' + r.load">{{ r.load }}</span>
                  <span class="ff-tl-loadbar" aria-hidden="true"><span [style.width.%]="r.loadPct"></span></span>
                  @if (r.elig && !r.elig.ok) { <span class="ff-tl-elig bad">{{ r.elig.reason }}</span> }
                  @else if (r.elig?.ok) { <span class="ff-tl-elig ok"><i class="bi bi-check2" aria-hidden="true"></i> Alkalmas{{ r.elig?.reason ? ' · ' + r.elig?.reason : '' }}</span> }
                </div>
              </div>
              <div class="ff-tl-track" [attr.data-tech-id]="r.tech.uid" [attr.aria-label]="r.tech.displayName + ' idősávja'">
                @for (o of r.off; track $index) {
                  <div class="ff-tl-off" [style]="place(o.pos, o.size)" title="Munkaidőn kívül"></div>
                }
                @for (a of r.absences; track $index) {
                  <div class="ff-tl-absence" [style]="place(a.pos, a.size)" [title]="'Távollét: ' + a.reason"><span>Távollét: {{ a.reason }}</span></div>
                }
                @for (e of r.events; track e.v.id) {
                  @if (e.bufSize > e.size) { <div class="ff-tl-buffer" [style]="place(e.bufPos, e.bufSize)" aria-hidden="true"></div> }
                }
                @for (e of r.events; track e.v.id) {
                  @if (e.travel; as t) {
                    @if (t.minutes !== null) {
                      <span class="ff-tl-travel" [class.vert]="axis() === 'vertical'" [class.tight]="t.tight" [style]="at(e.pos)" data-testid="visit-travel"
                            [title]="'Menetidő ide: ' + t.minutes + ' perc' + (t.estimated ? ' (légvonalbeli becslés)' : '') + ', innen: ' + t.fromLabel + (t.gapMinutes !== null ? '; rendelkezésre áll: ' + t.gapMinutes + ' perc' : '') + (t.tight ? ' – nem fér bele!' : '')">
                        <i class="bi bi-car-front" aria-hidden="true"></i> {{ t.minutes }}′
                      </span>
                    }
                  }
                  <button type="button" class="ff-tl-ev st-{{ e.v.status }} sz-{{ e.sz }}" [class.dim]="e.dim" [class.conflict]="!!e.conflict" [class.selected]="selectedVisitId() === e.v.id" [class.movable]="e.movable"
                          [style]="place(e.pos, e.size)" [attr.data-visit-id]="e.v.id" [attr.aria-label]="e.aria" [title]="e.aria"
                          (click)="$event.stopPropagation(); selectVisit.emit({ visit: e.v, el: $any($event.currentTarget) })"
                          (pointerdown)="onEvPointerDown($event, e.v, e.movable)">
                    <span class="ff-tl-ev-head"><i class="bi {{ e.icon }}" aria-hidden="true"></i><span class="ff-tl-ev-time"><span>{{ e.timeFrom }}–</span><span>{{ e.timeTo }}</span></span></span>
                    <span class="ff-tl-ev-title text-truncate">{{ e.v.snapshot.siteName }}</span>
                    <span class="ff-tl-ev-sub text-truncate"><span class="ff-tl-ev-status">{{ e.statusLabel }}</span> · {{ e.v.snapshot.serviceName }}</span>
                    <span class="ff-tl-ev-no text-truncate">{{ e.v.workOrderNumber }}</span>
                    @if (e.dim) { <span class="ff-tl-ev-other">más terület</span> }
                    @if (e.conflict) { <span class="ff-tl-ev-conflict" data-testid="visit-conflict"><i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i> ütközés</span> }
                  </button>
                }
                @if (ghost(); as g) {
                  @if (g.techId === r.tech.uid) {
                    <div class="ff-tl-ghost-buf" [style]="place(scale().pos(g.start - g.bufferMinutes * 60000), scale().size(g.start - g.bufferMinutes * 60000, g.end + g.bufferMinutes * 60000))" aria-hidden="true"></div>
                    <div class="ff-tl-ghost" [class.bad]="!g.ok" [style]="place(scale().pos(g.start), scale().size(g.start, g.end))" data-testid="drop-ghost">{{ g.label }}</div>
                  }
                }
                @if (nowPx() !== null) { <div class="ff-tl-now" [style]="at(nowPx()!)" aria-hidden="true"></div> }
              </div>
            </div>
          } @empty {
            <div class="ff-tl-empty ff-muted" role="listitem">Nincs a szűrésnek megfelelő technikus.</div>
          }
        </div>
      </div>
    </div>
  `,
})
export class DayTimelineComponent {
  axis = input<Axis>('horizontal');
  density = input<Density>('normal');
  date = input.required<LocalDate>();
  technicians = input.required<TechnicianProfile[]>();
  /** A nap összes (szűretlen) kiszállása. */
  visits = input.required<Visit[]>();
  /** Területszűrő irányítószámai: a más területre eső kiszállás halványítva látszik. */
  areaPostalCodes = input<string[] | null>(null);
  selectedVisitId = input<string | null>(null);
  eligibility = input<Map<string, RowEligibility> | null>(null);
  now = input<number>(Date.now());
  ghost = input<Ghost | null>(null);
  placementMode = input(false);
  /** Menetidő a kiszállásig (célkiszállás azonosítója szerint), menetidős segéd. */
  travelLegs = input<Map<string, TravelLegView> | null>(null);

  selectVisit = output<{ visit: Visit; el: HTMLElement }>();
  dragVisit = output<{ visit: Visit; event: PointerEvent; grabOffsetMs: number }>();
  trackTap = output<Hit>();
  scrolled = output<{ left: number; top: number }>();
  /** Kattintás a technikus nevére: szűrés rá + kiosztott munkái. */
  pickTech = output<string>();

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  protected readonly unitPx = computed(() => UNIT_PX[this.axis()]);
  protected readonly crossPx = computed(() => CROSS_PX[this.axis()][this.density()]);

  private readonly dayVisits = computed(() => this.visits().filter((v) => v.status !== 'cancelled' && localDateOf(+v.start) === this.date()));

  readonly scale = computed(() => {
    const d = this.date();
    const techs = this.technicians();
    // Az ablakot a munkaidők és a kiszállások (pufferrel) határozzák meg. A távollét nem bővíti: egy egész napos
    // távollét különben 00:00–24:00-ra nyújtaná a naptárt; a távolléti sávot az ablakra vágva rajzoljuk.
    const items = this.dayVisits().map((v) => ({ start: +v.start - v.travelBufferMinutes * 60_000, end: +v.end + v.travelBufferMinutes * 60_000 }));
    const w = computeWindow(d, techs.map((t) => t.workingHours), items);
    return new TimeScale(d, w.startHour, w.endHour, this.axis());
  });

  protected readonly ticks = computed(() => this.scale().ticks());

  protected readonly nowPx = computed(() => {
    const n = this.now();
    const s = this.scale();
    return localDateOf(n) === this.date() && s.contains(n) ? s.pos(n) : null;
  });
  protected readonly nowLabel = computed(() => formatTimeHu(this.now()));

  protected readonly rows = computed(() => {
    const s = this.scale();
    const area = this.areaPostalCodes();
    const elig = this.eligibility();
    const byTech = new Map<string, Visit[]>();
    for (const v of this.dayVisits()) byTech.set(v.technicianId, [...(byTech.get(v.technicianId) ?? []), v]);
    const now = this.now();
    const conflicts = visitConflicts(this.dayVisits());
    const legs = this.travelLegs();
    return this.technicians().map((tech) => {
      const vs = (byTech.get(tech.uid) ?? []).sort((a, b) => +a.start - +b.start);
      const absences = (tech.absences ?? [])
        .filter((a) => +a.end > s.startMs && +a.start < s.endMs)
        .map((a) => {
          const st = Math.max(+a.start, s.startMs);
          const en = Math.min(+a.end, s.endMs);
          return { pos: s.pos(st), size: s.size(st, en), reason: a.reason };
        });
      const dl = dayLoad(tech.workingHours, (tech.absences ?? []).map((a) => ({ start: +a.start, end: +a.end })), this.date(), vs.map((v) => ({ start: +v.start, end: +v.end, status: v.status })));
      const load = formatLoadHu(dl);
      const loadPct = dl.workMinutes > 0 ? Math.min(100, Math.round((dl.bookedMinutes / dl.workMinutes) * 100)) : 0;
      return {
        tech,
        load,
        loadPct,
        elig: elig?.get(tech.uid) ?? null,
        off: offHours(tech.workingHours, s).map((o) => ({ pos: s.pos(o.start), size: s.size(o.start, o.end) })),
        absences,
        events: vs.map((v) => {
          const b = v.travelBufferMinutes * 60_000;
          const dur = (+v.end - +v.start) / 60_000;
          const dim = !!area && !area.includes(v.postalCode);
          const time = `${formatTimeHu(v.start)}–${formatTimeHu(v.end)}`;
          const statusLabel = VISIT_STATUS_LABELS[v.status];
          const conflict = conflicts.get(v.id) ?? null;
          const leg = legs?.get(v.id) ?? null;
          return {
            v,
            travel: leg ? { ...leg, tight: leg.minutes !== null && leg.gapMinutes !== null && leg.minutes > leg.gapMinutes } : null,
            conflict,
            conflictText: conflict ? describeVisitConflict(conflict) : '',
            pos: s.pos(+v.start),
            size: s.size(+v.start, +v.end),
            bufPos: s.pos(+v.start - b),
            bufSize: s.size(+v.start - b, +v.end + b),
            sz: sizeClass(dur),
            dim,
            time,
            timeFrom: formatTimeHu(v.start),
            timeTo: formatTimeHu(v.end),
            statusLabel,
            icon: STATUS_ICON[v.status] ?? 'bi-circle',
            movable: v.status === 'scheduled' && +v.start > now,
            // A V1 E2E ezt a formát keresi: „szám, objektum, kezdés–vég, technikus”.
            aria: `${v.workOrderNumber}, ${v.snapshot.siteName}, ${time}, ${v.technicianName}, ${statusLabel}, ${v.snapshot.serviceName}${dim ? ', szűrésen kívüli helyszín' : ''}${conflict ? ', ' + describeVisitConflict(conflict) : ''}`,
          };
        }),
      };
    });
  });

  /** Tengelyfüggő pozíció: vízszintesen left/width, függőlegesen top/height. */
  protected place(pos: number, size: number): Record<string, string> {
    return this.axis() === 'horizontal' ? { left: `${pos}px`, width: `${size}px` } : { top: `${pos}px`, height: `${size}px` };
  }

  protected at(pos: number): Record<string, string> {
    return this.axis() === 'horizontal' ? { left: `${pos}px` } : { top: `${pos}px` };
  }

  /** Képernyőpont → (technikus, rácsra illesztett kezdés). A sáv látható téglalapjához mér (görgetés, nagyítás mellett is). */
  hitTest(clientX: number, clientY: number, grabOffsetMs = 0): Hit | null {
    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-tech-id]');
    if (!el || !this.scroller().nativeElement.contains(el)) return null;
    const rect = el.getBoundingClientRect();
    const s = this.scale();
    const offsetPx = this.axis() === 'horizontal' ? clientX - rect.left : clientY - rect.top;
    const grabPx = (grabOffsetMs / 60_000) * s.pxPerMin;
    return { techId: el.dataset['techId']!, start: s.snap(offsetPx - grabPx + s.pxPerMin * 15) };
  }

  /**
   * Húzás közben a görgető széléhez közel automatikusan görget. Csak „élesített” állapotban: a mutatónak
   * előbb a rács belsejébe kell érnie, így a várólistáról érkezve az átlépett szél nem görget el.
   * Visszaadja, hogy a mutató a belső (nem szél) zónában van-e.
   */
  autoScroll(clientX: number, clientY: number, armed: boolean): boolean {
    const el = this.scroller().nativeElement;
    const r = el.getBoundingClientRect();
    const edge = 40;
    const inside = clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    const dx = clientX < r.left + edge ? -20 : clientX > r.right - edge ? 20 : 0;
    const dy = clientY < r.top + edge ? -20 : clientY > r.bottom - edge ? 20 : 0;
    if (armed && inside && (dx || dy)) el.scrollBy(dx, dy);
    return inside && !dx && !dy;
  }

  scrollTo(left: number, top: number): void {
    this.scroller().nativeElement.scrollTo({ left, top });
  }

  /** A kijelölt kártya (vagy a „most” vonal) látható tartományba görgetése. */
  reveal(visitId: string | null): void {
    const root = this.scroller().nativeElement;
    const el = visitId ? root.querySelector<HTMLElement>(`[data-visit-id="${CSS.escape(visitId)}"]`) : null;
    if (el) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    const n = this.nowPx();
    const target = (n ?? this.scale().pos(this.scale().startMs + 60 * 60_000)) - 160;
    if (this.axis() === 'horizontal') root.scrollLeft = Math.max(0, target);
    else root.scrollTop = Math.max(0, target);
  }

  protected onEvPointerDown(ev: PointerEvent, v: Visit, movable: boolean): void {
    if (!movable || ev.button !== 0 || ev.pointerType === 'touch') return;
    const target = ev.currentTarget as HTMLElement;
    const r = target.getBoundingClientRect();
    const offPx = this.axis() === 'horizontal' ? ev.clientX - r.left : ev.clientY - r.top;
    this.dragVisit.emit({ visit: v, event: ev, grabOffsetMs: (offPx / this.scale().pxPerMin) * 60_000 });
  }

  /** Elhelyezési módban (érintés) a sávra koppintás adja a célpontot; billentyűzettel a párbeszéd az út. */
  protected onHostClick(ev: MouseEvent): void {
    if (!this.placementMode()) return;
    if ((ev.target as HTMLElement).closest('.ff-tl-ev')) return;
    const hit = this.hitTest(ev.clientX, ev.clientY);
    if (hit) this.trackTap.emit(hit);
  }
}
