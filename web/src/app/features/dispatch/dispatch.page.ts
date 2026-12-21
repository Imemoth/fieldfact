import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, of, startWith, switchMap, tap } from 'rxjs';
import {
  VISIT_STATUS_LABELS,
  addDays,
  checkAssignment,
  checkEligibility,
  describeIneligibility,
  formatLocalDateHu,
  formatTimeHu,
  formatWeekdayHu,
  localDateOf,
  startOfLocalDay,
  startOfWeek,
  type LocalDate,
  type Visit,
  type WorkOrder,
} from '@shared';
import { CatalogRepository, StaffRepository, TravelApi, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { errorText } from '../../core/errors';
import { PreferencesService } from '../../core/preferences.service';
import type { Density, TimelineAxis } from '../../core/preferences';
import { UI } from '../../ui/ui';
import { AssignDialogComponent, toSched, type AssignRequest } from './assign-dialog.component';
import { DispatchStateService } from './dispatch-state.service';
import { QueueComponent } from './queue.component';
import { DayTimelineComponent, type Ghost, type Hit, type RowEligibility, type TravelLegView } from './timeline/day-timeline.component';
import { WeekViewComponent } from './week-view.component';

type DragPayload = { kind: 'job'; job: WorkOrder } | { kind: 'visit'; visit: Visit };

@Component({
  selector: 'ff-dispatch-page',
  imports: [RouterLink, DayTimelineComponent, WeekViewComponent, QueueComponent, AssignDialogComponent, ...UI],
  host: { '(document:keydown.escape)': 'onEscape()' },
  template: `
    <div class="ff-dispatch" [class.queue-collapsed]="queueCollapsed() && !selectedVisit() && !selectedJob()">
      <div class="ff-page-head ff-dispatch-head">
        <h1 class="ff-page-title mb-0">Munkaszervezés</h1>
        <a routerLink="/munkalapok/uj" class="btn btn-mint"><i class="bi bi-plus-lg me-1" aria-hidden="true"></i>Új munkalap</a>
      </div>
      <div class="ff-toolbar" role="toolbar" aria-label="Naptár vezérlői">
        <div class="ff-seg" role="group" aria-label="Nézet">
          <button type="button" [attr.aria-pressed]="state.mode() === 'day'" (click)="setMode('day')">Nap</button>
          <button type="button" [attr.aria-pressed]="state.mode() === 'week'" (click)="setMode('week')">Hét</button>
        </div>
        <div class="ff-seg" role="group" aria-label="Lapozás">
          <button type="button" (click)="shift(-1)" [attr.aria-label]="state.mode() === 'day' ? 'Előző nap' : 'Előző hét'"><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
          <button type="button" (click)="goToday()">Ma</button>
          <button type="button" (click)="shift(1)" [attr.aria-label]="state.mode() === 'day' ? 'Következő nap' : 'Következő hét'"><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
        </div>
        <div class="ff-tool-field">
          <i class="bi bi-calendar3" aria-hidden="true"></i>
          <label class="visually-hidden" for="cal-date">Dátum</label>
          <input id="cal-date" type="date" class="form-control form-control-sm" [value]="state.date()" (change)="onDate($any($event.target).value)" />
        </div>
        <div class="ff-tool-field">
          <i class="bi bi-geo-alt" aria-hidden="true"></i>
          <label class="visually-hidden" for="f-area">Terület</label>
          <select id="f-area" class="form-select form-select-sm" (change)="state.areaFilter.set($any($event.target).value)">
            <option value="" [selected]="!state.areaFilter()">Minden terület</option>
            @for (a of areas(); track a.id) { <option [value]="a.id" [selected]="a.id === state.areaFilter()">{{ a.name }}</option> }
          </select>
        </div>
        <div class="ff-tool-field">
          <i class="bi bi-person" aria-hidden="true"></i>
          <label class="visually-hidden" for="f-tech">Technikus</label>
          <select id="f-tech" class="form-select form-select-sm" (change)="state.techFilter.set($any($event.target).value)">
            <option value="" [selected]="!state.techFilter()">Minden technikus</option>
            @for (t of activeTechs(); track t.uid) { <option [value]="t.uid" [selected]="t.uid === state.techFilter()">{{ t.displayName }}</option> }
          </select>
        </div>
        @if (state.techFilter() || state.areaFilter()) {
          <button type="button" class="btn btn-sm btn-ff" (click)="clearFilters()"><i class="bi bi-x-lg me-1" aria-hidden="true"></i>Szűrők törlése</button>
        }
        <div class="ff-toolbar-end">
          <div class="ff-seg ff-seg-icon" role="group" aria-label="Sűrűség">
            @for (d of densities; track d.value) {
              <button type="button" [attr.aria-pressed]="prefs.prefs().density === d.value" (click)="setDensity(d.value)" [attr.aria-label]="'Sűrűség: ' + d.label" [title]="'Sűrűség: ' + d.label"><i class="bi {{ d.icon }}" aria-hidden="true"></i></button>
            }
          </div>
          @if (state.mode() === 'day') {
            <div class="ff-seg ff-seg-icon" role="group" aria-label="Időtengely iránya" data-testid="axis-toggle">
              <button type="button" [attr.aria-pressed]="axis() === 'horizontal'" (click)="setAxis('horizontal')" aria-label="Vízszintes" title="Vízszintes időtengely"><i class="bi bi-layout-text-sidebar-reverse" aria-hidden="true"></i></button>
              <button type="button" [attr.aria-pressed]="axis() === 'vertical'" (click)="setAxis('vertical')" aria-label="Függőleges" title="Függőleges időtengely"><i class="bi bi-layout-three-columns" aria-hidden="true"></i></button>
            </div>
          }
        </div>
      </div>

      <section class="ff-board" aria-labelledby="board-title">
        <div class="ff-board-head">
          <h2 id="board-title" class="ff-board-title">{{ title() }}@if (isToday() && state.mode() === 'day') { <span class="ff-today-badge">Ma</span> }</h2>
          <div class="ff-legend" aria-label="Jelmagyarázat">
            <span class="ff-legend-item"><span class="ff-legend-swatch st-completed"></span><i class="bi bi-check-circle-fill" aria-hidden="true"></i>Befejezve</span>
            <span class="ff-legend-item"><span class="ff-legend-swatch st-in_progress"></span><i class="bi bi-play-circle-fill" aria-hidden="true"></i>Folyamatban</span>
            <span class="ff-legend-item"><span class="ff-legend-swatch st-scheduled"></span><i class="bi bi-calendar-check" aria-hidden="true"></i>Ütemezve</span>
            @if (state.mode() === 'day') {
              <span class="ff-legend-item"><span class="ff-legend-swatch buffer"></span>Utazási puffer</span>
              <span class="ff-legend-item"><span class="ff-legend-swatch off"></span>Munkaidőn kívül</span>
              @if (isToday()) { <span class="ff-legend-item"><span class="ff-legend-now"></span>Most</span> }
            }
          </div>
        </div>
        @if (scopeText()) { <p class="ff-scope small" data-testid="filter-scope"><i class="bi bi-funnel me-1" aria-hidden="true"></i>{{ scopeText() }}</p> }
        @if (placing(); as p) {
          <div class="ff-placing-bar" role="status">
            <i class="bi bi-hand-index me-1" aria-hidden="true"></i>Elhelyezés: <strong>{{ p.number }}</strong> – koppints egy technikus idősávjára.
            <button type="button" class="btn btn-sm btn-ff ms-2" (click)="placing.set(null)">Mégse</button>
          </div>
        }

        @if (error()) {
          <div class="ff-board-error" data-testid="board-error">
            <h3 class="h6 mb-2"><i class="bi bi-cloud-slash me-1" aria-hidden="true"></i>A naptár nem tölthető be</h3>
            <ff-error [text]="error()! + ' A kiszállások most nem láthatók – ez nem üres naptár.'" [retryable]="true" (retry)="retryLoad()" />
          </div>
        } @else if (visits() === undefined) {
          <ff-loading text="Naptár betöltése…" />
        } @else if (state.mode() === 'day') {
          <ff-day-timeline
            [axis]="axis()" [density]="prefs.prefs().density" [date]="state.date()" [technicians]="visibleTechs()" [visits]="visits()!"
            [areaPostalCodes]="areaCodes()" [selectedVisitId]="selectedVisitId()" [eligibility]="eligibility()" [now]="now()" [ghost]="ghost()"
            [placementMode]="!!placing()" [travelLegs]="travelLegs()"
            (selectVisit)="onSelectVisit($event.visit, $event.el)" (dragVisit)="startDrag({ kind: 'visit', visit: $event.visit }, $event.event, $event.grabOffsetMs)"
            (trackTap)="onTrackTap($event)" (scrolled)="state.scroll.set($event)" (pickTech)="pickTech($event)" />
        } @else {
          <ff-week-view [weekDates]="weekDates()" [technicians]="visibleTechs()" [visits]="visits()!" [areaPostalCodes]="areaCodes()" [today]="today()" (openDay)="openDay($event)" (pickTech)="pickTech($event)" />
        }
      </section>

      <aside class="ff-side-panels" aria-label="Várólista és részletek">
        @if (pickedTech(); as pt) {
          <section class="ff-detail" aria-labelledby="tech-jobs-title" data-testid="tech-jobs">
            <div class="d-flex align-items-start justify-content-between gap-2">
              <h2 id="tech-jobs-title" class="h6 mb-1">{{ pt.displayName }} kiosztott munkái</h2>
              <button type="button" class="btn-close" aria-label="Technikusszűrő törlése" (click)="state.techFilter.set('')"></button>
            </div>
            <div class="d-flex gap-2 small mb-2">
              <a [routerLink]="['/technikusok', pt.uid]">Technikus adatlapja</a>
            </div>
            @if (techJobs().length) {
              <ul class="list-unstyled small mb-0">
                @for (w of techJobs(); track w.id) {
                  <li class="py-1 border-bottom" data-testid="tech-job">
                    <a [routerLink]="['/munkalapok', w.id]" class="fw-semibold">{{ w.number }}</a>
                    @if (w.status === 'in_progress') { <span class="badge text-bg-success ms-1">Folyamatban</span> }
                    <div>{{ w.activeVisitStart ? (w.activeVisitStart | huDateTime) : '' }} · {{ w.snapshot.siteName }}</div>
                    <div class="ff-muted text-truncate">{{ w.snapshot.serviceName }}</div>
                  </li>
                }
              </ul>
            } @else { <p class="small ff-muted mb-0">Nincs kiosztott, nyitott munkája.</p> }
          </section>
        }
        @if (selectedVisit(); as v) {
          <section class="ff-detail" aria-labelledby="detail-title" data-testid="visit-detail">
            <div class="d-flex align-items-start justify-content-between gap-2">
              <h2 id="detail-title" class="h6 mb-1">{{ v.workOrderNumber }} · {{ v.snapshot.siteName }}</h2>
              <button type="button" class="btn-close" aria-label="Részletek bezárása" (click)="closeDetail()"></button>
            </div>
            <span class="ff-status-pill st-{{ v.status }}">{{ statusLabel(v) }}</span>
            <dl class="ff-kv small mt-2 mb-2">
              <dt>Időpont</dt><dd>{{ dayLabel(v.start) }} {{ hm(v.start) }}–{{ hm(v.end) }}</dd>
              <dt>Technikus</dt><dd>{{ v.technicianName }}</dd>
              <dt>Munka</dt><dd>{{ v.snapshot.serviceName }} ({{ v.snapshot.durationMinutes }} perc + {{ v.travelBufferMinutes }} perc puffer)</dd>
              <dt>Cím</dt><dd>{{ v.snapshot.siteAddress }}</dd>
              <dt>Ügyfél</dt><dd>{{ v.snapshot.customerName }}</dd>
            </dl>
            <div class="d-flex flex-wrap gap-2">
              <a class="btn btn-sm btn-mint" [routerLink]="['/munkalapok', v.workOrderId]">Munkalap megnyitása</a>
              @if (isMovable(v)) {
                <button type="button" class="btn btn-sm btn-ff" (click)="openMove(v, $any($event.currentTarget))">Áthelyezés…</button>
              } @else {
                <span class="small ff-muted align-self-center">{{ v.status === 'scheduled' ? 'Múltbeli kiszállás nem helyezhető át.' : 'Megkezdett vagy lezárt kiszállás nem helyezhető át.' }}</span>
              }
            </div>
          </section>
        } @else if (selectedJob(); as j) {
          <section class="ff-detail" aria-labelledby="job-title" data-testid="job-detail">
            <div class="d-flex align-items-start justify-content-between gap-2">
              <h2 id="job-title" class="h6 mb-1">{{ j.number }} · {{ j.snapshot.siteName }}</h2>
              <button type="button" class="btn-close" aria-label="Kijelölés megszüntetése" (click)="closeDetail()"></button>
            </div>
            <p class="small mb-1">{{ j.snapshot.serviceName }} · {{ j.snapshot.durationMinutes }} perc · {{ j.snapshot.siteAddress }}</p>
            <p class="small ff-muted mb-2" data-testid="eligible-summary">Alkalmas a naptárban: {{ eligibleCount() }} / {{ visibleTechs().length }} technikus (kiemelve).</p>
            <button type="button" class="btn btn-sm btn-mint" (click)="openAssign(j, $any($event.currentTarget))">Kiosztás…</button>
          </section>
        }
        <ff-queue [jobs]="queueJobs()" [loading]="unscheduled() === undefined" [collapsed]="queueCollapsed()" [selectedId]="selectedJobId()" [placingId]="placing()?.id ?? null"
                  [scopeNote]="areaName() ? 'Terület: ' + areaName() + ' (irányítószám szerint)' : ''"
                  (toggleCollapse)="toggleQueue()" (pick)="onSelectJob($event.job, $event.el)" (assign)="openAssign($event.job, $event.el)" (place)="togglePlacing($event)"
                  (dragStart)="startDrag({ kind: 'job', job: $event.job }, $event.event, 0)" />
      </aside>
    </div>

    @if (dialog(); as d) {
      <ff-assign-dialog [req]="d" [technicians]="technicians()" [areas]="areas()" [skillNames]="skillNames()" [visits]="visits() ?? []" [loading]="visits() === undefined" [date]="state.date()" [now]="now()"
                        (dateChange)="onDate($event)" (closed)="closeDialog($event)" />
    }
  `,
})
export class DispatchPage {
  private readonly staff = inject(StaffRepository);
  private readonly catalog = inject(CatalogRepository);
  private readonly visitRepo = inject(VisitRepository);
  private readonly woRepo = inject(WorkOrderRepository);
  private readonly travelApi = inject(TravelApi);
  /** Menetidők a napi nézet kiszállásai között (célkiszállás szerint). */
  protected readonly travelLegs = signal<Map<string, TravelLegView> | null>(null);
  protected readonly prefs = inject(PreferencesService);
  protected readonly state = inject(DispatchStateService);

  private readonly timeline = viewChild(DayTimelineComponent);

  protected readonly densities: { value: Density; label: string; icon: string }[] = [
    { value: 'compact', label: 'Kompakt', icon: 'bi-list' },
    { value: 'normal', label: 'Normál', icon: 'bi-view-list' },
    { value: 'detailed', label: 'Részletes', icon: 'bi-card-list' },
  ];

  protected readonly error = signal<string | null>(null);
  protected readonly now = signal(Date.now());
  protected readonly today = computed(() => localDateOf(this.now()));
  protected readonly dialog = signal<AssignRequest | null>(null);
  protected readonly ghost = signal<Ghost | null>(null);
  protected readonly placing = signal<WorkOrder | null>(null);
  private readonly narrow = signal(typeof window !== 'undefined' && window.innerWidth < 1200);
  private readonly narrowQueueOpen = signal(false);
  private returnFocus: HTMLElement | null = null;

  protected readonly technicians = toSignal(this.staff.technicians(), { initialValue: [] });
  protected readonly areas = toSignal(this.catalog.areas(), { initialValue: [] });
  private readonly skills = toSignal(this.catalog.skills(), { initialValue: [] });
  protected readonly skillNames = computed(() => Object.fromEntries(this.skills().map((s) => [s.id, s.name])));
  protected readonly unscheduled = toSignal(this.woRepo.workOrders('unscheduled'));
  /** A listaindexből (olcsó): a kiválasztott technikus ütemezett és folyamatban lévő munkái időrendben. */
  private readonly allOrders = toSignal(this.woRepo.workOrders(), { initialValue: [] });
  protected readonly pickedTech = computed(() => this.technicians().find((t) => t.uid === this.state.techFilter()) ?? null);
  protected readonly techJobs = computed(() => {
    const uid = this.state.techFilter();
    if (!uid) return [];
    return this.allOrders()
      .filter((w) => w.activeTechnicianId === uid && (w.status === 'scheduled' || w.status === 'in_progress'))
      .sort((a, b) => +(a.activeVisitStart ?? 0) - +(b.activeVisitStart ?? 0));
  });
  pickTech(uid: string) {
    this.state.techFilter.set(this.state.techFilter() === uid ? '' : uid);
  }

  protected readonly axis = computed<TimelineAxis>(() => this.prefs.prefs().axis);
  protected readonly queueCollapsed = computed(() => (this.narrow() ? !this.narrowQueueOpen() : this.prefs.prefs().queueCollapsed));

  protected readonly weekDates = computed(() => {
    const mon = startOfWeek(this.state.date());
    return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  });
  private readonly range = computed(() => {
    const day = this.state.mode() === 'day';
    const from = day ? this.state.date() : this.weekDates()[0];
    return { from: new Date(startOfLocalDay(from)), to: new Date(startOfLocalDay(addDays(from, day ? 1 : 7))) };
  }, { equal: (a, b) => +a.from === +b.from && +a.to === +b.to });
  /** Újrapróbálás: ugyanarra a tartományra (nap/hét, dátum) új lekérdezés; a szűrők a közös állapotban maradnak. */
  private readonly reloadTick = signal(0);
  retryLoad() {
    this.reloadTick.update((n) => n + 1);
  }
  private readonly rangeWithTick = computed(() => ({ r: this.range(), tick: this.reloadTick() }));
  protected readonly visits = toSignal<Visit[] | undefined>(
    toObservable(this.rangeWithTick).pipe(
      tap(() => this.error.set(null)),
      switchMap(({ r }) =>
        this.visitRepo.inRange(r.from, r.to).pipe(
          // új időtartománynál ne maradjon a régi tartomány adata a képernyőn (pl. napi adat a heti nézetben)
          startWith(undefined),
          catchError((e) => {
            this.error.set(errorText(e));
            return of([] as Visit[]);
          }),
        ),
      ),
    ),
  );

  protected readonly activeTechs = computed(() => this.technicians().filter((t) => t.active));
  private readonly area = computed(() => this.areas().find((a) => a.id === this.state.areaFilter()) ?? null);
  protected readonly areaName = computed(() => this.area()?.name ?? '');
  protected readonly areaCodes = computed(() => this.area()?.postalCodes ?? null);
  /** Területszűrő: az illetékes technikus sora látszik, MINDEN kiszállásával (a más területre esők halványan). */
  protected readonly visibleTechs = computed(() => {
    const area = this.state.areaFilter();
    const tech = this.state.techFilter();
    return this.activeTechs().filter((t) => (!tech || t.uid === tech) && (!area || t.areaIds.includes(area)));
  });
  /** A technikusszűrő a várólistát nem szűri; a területszűrő az objektum irányítószáma szerint igen. */
  protected readonly queueJobs = computed(() => {
    const codes = this.areaCodes();
    return (this.unscheduled() ?? []).filter((w) => !codes || codes.includes(w.snapshot.postalCode));
  });

  protected readonly scopeText = computed(() => {
    const parts: string[] = [];
    if (this.areaName()) parts.push(`${this.areaName()} – naptár és várólista`);
    const t = this.technicians().find((x) => x.uid === this.state.techFilter());
    if (t) parts.push(`technikus: ${t.displayName} – csak a naptár`);
    return parts.length ? `Szűrés: ${parts.join('; ')}` : '';
  });

  protected readonly selectedVisitId = computed(() => (this.state.selection()?.kind === 'visit' ? this.state.selection()!.id : null));
  protected readonly selectedJobId = computed(() => (this.state.selection()?.kind === 'job' ? this.state.selection()!.id : null));
  protected readonly selectedVisit = computed(() => (this.visits() ?? []).find((v) => v.id === this.selectedVisitId()) ?? null);
  protected readonly selectedJob = computed(() => (this.unscheduled() ?? []).find((w) => w.id === this.selectedJobId()) ?? null);

  private readonly highlightJob = computed<WorkOrder | null>(() => this.selectedJob() ?? this.placing() ?? (this.dragging()?.kind === 'job' ? (this.dragging() as { job: WorkOrder }).job : null));
  /** Alkalmas kollégák kiemelése (kliensoldali checkEligibility + aznapi távollét). */
  protected readonly eligibility = computed<Map<string, RowEligibility> | null>(() => {
    const job = this.highlightJob();
    if (!job) return null;
    const spec = { postalCode: job.snapshot.postalCode, durationMinutes: job.snapshot.durationMinutes, travelBufferMinutes: job.snapshot.travelBufferMinutes, requiredSkillIds: job.snapshot.requiredSkillIds };
    const d = this.state.date();
    const m = new Map<string, RowEligibility>();
    for (const t of this.visibleTechs()) {
      const r = checkEligibility(toSched(t), spec, this.areas());
      if (!r.eligible) {
        m.set(t.uid, { ok: false, reason: r.reasons.map((x) => describeIneligibility(x, spec, this.skillNames())).join('; ') });
        continue;
      }
      const absent = (t.absences ?? []).find((a) => localDateOf(+a.start) <= d && localDateOf(+a.end - 1) >= d);
      m.set(t.uid, absent ? { ok: true, reason: `Távollét aznap: ${absent.reason}` } : { ok: true });
    }
    return m;
  });
  protected readonly eligibleCount = computed(() => [...(this.eligibility()?.values() ?? [])].filter((e) => e.ok).length);

  protected readonly isToday = computed(() => this.state.date() === this.today());
  protected readonly title = computed(() =>
    this.state.mode() === 'day'
      ? `${formatLocalDateHu(this.state.date())} (${formatWeekdayHu(this.state.date())})`
      : `${formatLocalDateHu(this.weekDates()[0])} – ${formatLocalDateHu(this.weekDates()[6])}`,
  );

  // ---- húzás ----
  private readonly dragging = signal<DragPayload | null>(null);

  constructor() {
    const destroyRef = inject(DestroyRef);
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    const onResize = () => this.narrow.set(window.innerWidth < 1200);
    window.addEventListener('resize', onResize);
    destroyRef.onDestroy(() => {
      clearInterval(tick);
      window.removeEventListener('resize', onResize);
      this.endDrag();
    });

    // Menetidők a napi nézethez: csak ha a nap vagy a kiszállások (időpont, technikus) változnak.
    let travelKey = '';
    let travelTimer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const vs = this.visits();
      if (vs === undefined || this.state.mode() !== 'day') return;
      const date = this.state.date();
      const key = date + '|' + vs.filter((v) => v.status !== 'cancelled' && v.localDate === date).map((v) => `${v.id}:${+v.start}:${v.technicianId}`).sort().join(',');
      if (key === travelKey) return;
      travelKey = key;
      clearTimeout(travelTimer);
      travelTimer = setTimeout(() => {
        this.travelApi.dayTravel(date).then(
          (r) => { if (this.state.date() === date) this.travelLegs.set(new Map(r.legs.map((l) => [l.toVisitId, l]))); },
          () => this.travelLegs.set(null),
        );
      }, 800);
    });
    destroyRef.onDestroy(() => clearTimeout(travelTimer));

    // Görgetés visszaállítása / kijelölt elem vagy „most” láthatóvá tétele betöltéskor és tengelyváltáskor.
    let lastKey = '';
    effect(() => {
      const loaded = this.visits() !== undefined;
      const key = `${this.state.mode()}|${this.state.date()}|${this.axis()}`;
      if (!loaded || this.state.mode() !== 'day') return;
      const tl = this.timeline();
      if (!tl || key === lastKey) return;
      const first = lastKey === '';
      lastKey = key;
      untracked(() =>
        setTimeout(() => {
          const sc = this.state.scroll();
          if (first && sc.left >= 0 && !this.selectedVisitId()) tl.scrollTo(sc.left, sc.top);
          else tl.reveal(this.selectedVisitId());
        }),
      );
    });
  }

  // ---- eszköztár ----
  setMode(m: 'day' | 'week') {
    this.state.mode.set(m);
  }
  shift(dir: number) {
    this.state.date.set(addDays(this.state.date(), dir * (this.state.mode() === 'day' ? 1 : 7)));
  }
  goToday() {
    this.state.date.set(localDateOf(Date.now()));
  }
  onDate(v: string) {
    if (v) this.state.date.set(v as LocalDate);
  }
  openDay(d: LocalDate) {
    this.state.date.set(d);
    this.state.mode.set('day');
  }
  clearFilters() {
    this.state.techFilter.set('');
    this.state.areaFilter.set('');
  }
  setAxis(a: TimelineAxis) {
    this.prefs.update({ axis: a });
  }
  setDensity(d: Density) {
    this.prefs.update({ density: d });
  }
  toggleQueue() {
    if (this.narrow()) this.narrowQueueOpen.set(!this.narrowQueueOpen());
    else this.prefs.update({ queueCollapsed: !this.prefs.prefs().queueCollapsed });
  }

  // ---- kijelölés, részletek ----
  onSelectVisit(v: Visit, el: HTMLElement) {
    this.returnFocus = el;
    this.state.selection.set({ kind: 'visit', id: v.id });
    setTimeout(() => document.querySelector<HTMLElement>('[data-testid="visit-detail"] .btn-close')?.focus());
  }
  onSelectJob(j: WorkOrder, el: HTMLElement) {
    this.returnFocus = el;
    this.state.selection.set(this.selectedJobId() === j.id ? null : { kind: 'job', id: j.id });
  }
  closeDetail() {
    this.state.selection.set(null);
    this.restoreFocus();
  }
  onEscape() {
    if (this.dialog()) return; // a párbeszéd maga kezeli
    if (this.dragging()) return this.endDrag();
    if (this.placing()) return this.placing.set(null);
    if (this.state.selection()) this.closeDetail();
  }
  private restoreFocus() {
    const el = this.returnFocus;
    if (el && document.contains(el)) setTimeout(() => el.focus());
  }

  protected isMovable(v: Visit) {
    return v.status === 'scheduled' && +v.start > this.now();
  }
  protected statusLabel = (v: Visit) => VISIT_STATUS_LABELS[v.status];
  protected hm = (d: Date | number) => formatTimeHu(d);
  protected dayLabel = (d: Date | number) => formatLocalDateHu(localDateOf(+d));

  // ---- kiosztás / áthelyezés ----
  openAssign(job: WorkOrder, el: HTMLElement | null, hit?: Hit) {
    this.returnFocus = el ?? this.returnFocus;
    this.placing.set(null);
    this.dateAtOpen = this.state.date();
    this.dialog.set({ workOrderId: job.id, workOrderNumber: job.number, snapshot: job.snapshot, technicianId: hit?.techId, start: hit?.start });
  }
  openMove(v: Visit, el: HTMLElement | null, hit?: Hit) {
    if (el) this.returnFocus = el;
    this.dateAtOpen = this.state.date();
    this.dialog.set({
      workOrderId: v.workOrderId,
      workOrderNumber: v.workOrderNumber,
      snapshot: v.snapshot,
      current: { visitId: v.id, technicianId: v.technicianId, technicianName: v.technicianName, start: +v.start, end: +v.end },
      technicianId: hit?.techId,
      start: hit?.start,
    });
  }
  /** A párbeszéd dátumválasztója a naptár napját is lépteti (hogy a foglalások betöltődjenek); Mégse esetén visszaáll. */
  private dateAtOpen: LocalDate | null = null;
  closeDialog(result: 'saved' | 'cancel' | 'invalid') {
    this.dialog.set(null);
    if (result !== 'saved' && this.dateAtOpen && this.state.date() !== this.dateAtOpen) this.state.date.set(this.dateAtOpen);
    this.dateAtOpen = null;
    if (result === 'saved') this.state.selection.set(null);
    this.restoreFocus();
  }
  togglePlacing(job: WorkOrder) {
    this.placing.set(this.placing()?.id === job.id ? null : job);
    if (this.placing()) this.state.selection.set({ kind: 'job', id: job.id });
  }
  onTrackTap(hit: Hit) {
    const job = this.placing();
    if (job) this.openAssign(job, null, hit);
  }

  private dragMeta: { startX: number; startY: number; grab: number; active: boolean; armed: boolean; payload: DragPayload; origin: HTMLElement | null } | null = null;
  private readonly onMove = (e: PointerEvent) => this.dragMove(e);
  private readonly onUp = (e: PointerEvent) => this.dragUp(e);

  startDrag(payload: DragPayload, ev: PointerEvent, grabOffsetMs: number) {
    if (this.state.mode() !== 'day' || ev.button !== 0) return;
    this.dragMeta = { startX: ev.clientX, startY: ev.clientY, grab: grabOffsetMs, active: false, armed: false, payload, origin: ev.currentTarget as HTMLElement | null };
    document.addEventListener('pointermove', this.onMove);
    document.addEventListener('pointerup', this.onUp);
    document.addEventListener('pointercancel', this.onUp);
  }

  private dragMove(e: PointerEvent) {
    const m = this.dragMeta;
    if (!m) return;
    if (!m.active) {
      if (Math.hypot(e.clientX - m.startX, e.clientY - m.startY) < 5) return; // kattintás, nem húzás
      m.active = true;
      this.dragging.set(m.payload);
      document.body.classList.add('ff-dragging');
    }
    e.preventDefault();
    const tl = this.timeline();
    if (!tl) return;
    if (tl.autoScroll(e.clientX, e.clientY, m.armed)) m.armed = true;
    const hit = tl.hitTest(e.clientX, e.clientY, m.grab);
    this.ghost.set(hit ? this.ghostFor(m.payload, hit) : null);
  }

  private dragUp(e: PointerEvent) {
    const m = this.dragMeta;
    const tl = this.timeline();
    const hit = m?.active && tl && e.type === 'pointerup' ? tl.hitTest(e.clientX, e.clientY, m.grab) : null;
    this.endDrag();
    if (!m || !hit) return;
    if (m.payload.kind === 'job') this.openAssign(m.payload.job, m.origin, hit);
    else this.openMove(m.payload.visit, m.origin, hit);
  }

  private endDrag() {
    document.removeEventListener('pointermove', this.onMove);
    document.removeEventListener('pointerup', this.onUp);
    document.removeEventListener('pointercancel', this.onUp);
    document.body.classList.remove('ff-dragging');
    this.dragMeta = null;
    this.dragging.set(null);
    this.ghost.set(null);
  }

  private ghostFor(p: DragPayload, hit: Hit): Ghost {
    const snap = p.kind === 'job' ? p.job.snapshot : p.visit.snapshot;
    const tech = this.technicians().find((t) => t.uid === hit.techId);
    const end = hit.start + snap.durationMinutes * 60_000;
    const exclude = p.kind === 'visit' ? p.visit.id : undefined;
    const bookings = (this.visits() ?? [])
      .filter((v) => v.technicianId === hit.techId && v.status !== 'cancelled' && localDateOf(+v.start) === localDateOf(hit.start))
      .map((v) => ({ visitId: v.id, start: +v.start, end: +v.end, bufferMinutes: v.travelBufferMinutes }));
    const spec = { postalCode: snap.postalCode, durationMinutes: snap.durationMinutes, travelBufferMinutes: snap.travelBufferMinutes, requiredSkillIds: snap.requiredSkillIds };
    const r = tech ? checkAssignment(toSched(tech), spec, this.areas(), hit.start, bookings, { now: this.now(), excludeVisitId: exclude }, this.skillNames()) : { ok: false, message: '' };
    return { techId: hit.techId, start: hit.start, end, bufferMinutes: snap.travelBufferMinutes, ok: r.ok, label: `${formatTimeHu(hit.start)}–${formatTimeHu(end)}${r.ok ? '' : ' · ' + (r.message ?? '')}` };
  }
}
