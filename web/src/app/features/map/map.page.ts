import { Component, ElementRef, OnDestroy, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { WORK_ORDER_STATUS_LABELS, compareHu, formatDateTimeHu, formatTimeHu, localDateOf } from '@shared';
import type * as Leaflet from 'leaflet';
import { TravelApi, type DayTravelLegDto, type MapDataDto } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

/** Az aktív munkák állapotai, amelyek a térképen megjelennek. */
export const MAP_STATUSES = ['unscheduled', 'scheduled', 'in_progress'] as const;
/** Napi nézetben a már befejezett kiszállások is látszanak, hogy az útvonal teljes legyen. */
export type MapStatus = (typeof MAP_STATUSES)[number] | 'completed';
export const MAP_STATUS_COLORS: Record<MapStatus, string> = { unscheduled: '#F59E0B', scheduled: '#0EA5A4', in_progress: '#16A34A', completed: '#94A3B8' };
export const MAP_STATUS_LABELS: Record<MapStatus, string> = { ...(WORK_ORDER_STATUS_LABELS as Record<(typeof MAP_STATUSES)[number], string>), completed: 'Befejezve' };
const dayStatus = (s: string): MapStatus => (s === 'in_progress' || s === 'completed' ? s : 'scheduled');
/** Technikusonkénti útvonalszínek (napi nézet). */
const ROUTE_COLORS = ['#2563EB', '#DC2626', '#7C3AED', '#DB2777', '#EA580C', '#0891B2', '#65A30D', '#9333EA', '#B45309', '#0F766E'];
const HU_CENTER: Leaflet.LatLngExpression = [47.16, 19.5];

export interface MapMarkerView {
  id: string;
  workOrderId: string;
  number: string;
  status: MapStatus;
  lat: number;
  lng: number;
  title: string;
  lines: string[];
  technicianId: string | null;
  order?: number;
  color: string;
}
export interface MapRouteView {
  technicianId: string;
  technicianName: string;
  color: string;
  path: [number, number][];
  stops: number;
  /** Az aznapi címek időrendben (a koordináta nélküliek is). */
  list: MapStopView[];
  /** Az ismert menetidők összege percben; null, ha egy sincs. */
  travelMinutes: number | null;
  /** Két egymást követő cím közti szakasz felezőpontja és felirata. */
  legLabels: { lat: number; lng: number; text: string; tight: boolean }[];
}
export interface MapLegView {
  minutes: number;
  /** Légvonalbeli becslés (az útvonaltervező nem adott adatot). */
  estimated: boolean;
  fromHome: boolean;
  from: string;
  /** A két munka közti szabad idő percben; a nap első útjánál null. */
  gap: number | null;
  /** Nem fér bele a két munka közti időbe. */
  tight: boolean;
}
export interface MapStopView {
  id: string;
  workOrderId: string;
  number: string;
  order: number;
  time: string;
  siteName: string;
  address: string;
  status: string;
  hasGeo: boolean;
  /** Út ide az előző címről (az elsőnél a lakhelyről); null, ha nem számolható. */
  leg: MapLegView | null;
}

/** A térkép-adatból a szűrők szerinti jelölők és napi útvonalak (tiszta függvény, tesztelhető). */
export function buildMapView(data: MapDataDto | null, f: { technicianId: string; statuses: ReadonlySet<string> }, legs: readonly DayTravelLegDto[] = []): { markers: MapMarkerView[]; routes: MapRouteView[] } {
  if (!data) return { markers: [], routes: [] };
  const legTo = new Map(legs.map((l) => [l.toVisitId, l]));
  const techOk = (id: string | null) => !f.technicianId || (f.technicianId === '-' ? !id : id === f.technicianId);
  if (data.day) {
    const byTech = new Map<string, typeof data.day.visits>();
    for (const v of data.day.visits) {
      if (!techOk(v.technicianId) || !f.statuses.has(dayStatus(v.status))) continue;
      byTech.set(v.technicianId, [...(byTech.get(v.technicianId) ?? []), v]);
    }
    const markers: MapMarkerView[] = [];
    const routes: MapRouteView[] = [];
    const techIds = [...byTech.keys()].sort((a, b) => compareHu(byTech.get(a)![0].technicianName, byTech.get(b)![0].technicianName));
    techIds.forEach((tid, i) => {
      const list = [...byTech.get(tid)!].sort((a, b) => a.start - b.start);
      const color = ROUTE_COLORS[i % ROUTE_COLORS.length];
      const path: [number, number][] = [];
      list.forEach((v, idx) => {
        if (!v.geo) return;
        path.push([v.geo.lat, v.geo.lng]);
        const status = dayStatus(v.status);
        markers.push({
          id: v.visitId, workOrderId: v.workOrderId, number: v.workOrderNumber, status, lat: v.geo.lat, lng: v.geo.lng, technicianId: tid, order: idx + 1, color,
          title: `${idx + 1}. ${v.workOrderNumber}`,
          lines: [v.siteName, ...(v.address ? [v.address] : []), `${formatTimeHu(v.start)}–${formatTimeHu(v.end)} · ${v.technicianName}`, MAP_STATUS_LABELS[status]],
        });
      });
      const legView = (idx: number): MapLegView | null => {
        const l = legTo.get(list[idx].visitId);
        // Ha az előző kiszállást a szűrő elrejti, a menetidő nem a listában látszó előző címtől szólna.
        if (!l || l.minutes === null || l.fromVisitId !== (list[idx - 1]?.visitId ?? null)) return null;
        return { minutes: l.minutes, estimated: !!l.estimated, fromHome: l.fromVisitId === null, from: l.fromLabel, gap: l.gapMinutes, tight: l.gapMinutes !== null && l.gapMinutes < l.minutes };
      };
      const legViews = list.map((_, idx) => legView(idx));
      const known = legViews.filter((l) => l !== null);
      const legLabels = legViews.flatMap((l, idx) => {
        const [a, b] = [list[idx - 1]?.geo, list[idx].geo];
        return l && a && b && (a.lat !== b.lat || a.lng !== b.lng) ? [{ lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2, text: `${l.estimated ? '~' : ''}${l.minutes} perc`, tight: l.tight }] : [];
      });
      routes.push({ technicianId: tid, technicianName: list[0].technicianName, color, path, stops: list.length, legLabels,
        travelMinutes: known.length ? known.reduce((n, l) => n + l.minutes, 0) : null,
        list: list.map((v, idx) => ({
          leg: legViews[idx],
          id: v.visitId, workOrderId: v.workOrderId, number: v.workOrderNumber, order: idx + 1, time: `${formatTimeHu(v.start)}–${formatTimeHu(v.end)}`,
          siteName: v.siteName, address: v.address, status: MAP_STATUS_LABELS[dayStatus(v.status)], hasGeo: !!v.geo,
        })),
      });
    });
    return { markers, routes };
  }
  const markers = data.points
    .filter((p) => (MAP_STATUSES as readonly string[]).includes(p.status) && f.statuses.has(p.status) && techOk(p.technicianId))
    .map((p): MapMarkerView => {
      const status = p.status as MapStatus;
      return {
        id: p.workOrderId, workOrderId: p.workOrderId, number: p.number, status, lat: p.geo.lat, lng: p.geo.lng, technicianId: p.technicianId, color: MAP_STATUS_COLORS[status],
        title: p.number,
        lines: [p.siteName, p.address, p.serviceName, `${MAP_STATUS_LABELS[status]}${p.start ? ' · ' + formatDateTimeHu(p.start) : ''}${p.technicianName ? ' · ' + p.technicianName : ''}`].filter(Boolean),
      };
    });
  return { markers, routes: [] };
}

/** Vezetői / munkaszervezői áttekintő térkép: az aktív munkák helyszínei, napi útvonalak (Leaflet + OpenStreetMap csempék). */
@Component({
  selector: 'ff-map-page',
  imports: [FormsModule, RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container-fluid ff-main">
      <ff-page-header title="Térkép" description="Az aktív munkák (ütemezésre vár, ütemezve, folyamatban) helyszínei. Napot választva a technikusok aznapi útvonala is látszik, időrendben; egy technikusra kattintva a címek közti menetidő is.">
        @if (canRefresh()) {
          <button type="button" class="btn btn-ff" (click)="load(true)" [disabled]="busy()" data-testid="map-refresh"><i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Frissítés</button>
        }
      </ff-page-header>
      @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }

      <form class="ff-card ff-map-filters d-flex flex-wrap align-items-end gap-3 mb-3" (submit)="$event.preventDefault()">
        <div>
          <label class="form-label small mb-1" for="map-date">Nap</label>
          <div class="d-flex gap-1">
            <input id="map-date" name="date" type="date" class="form-control form-control-sm" data-testid="map-date" [ngModel]="date()" (ngModelChange)="setDate($event)" />
            @if (date()) { <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" (click)="setDate('')">Összes aktív</button> }
            @else { <button type="button" class="btn btn-sm btn-outline-secondary" (click)="setDate(today)">Ma</button> }
          </div>
        </div>
        <div>
          <label class="form-label small mb-1" for="map-tech">Technikus</label>
          <select id="map-tech" name="tech" class="form-select form-select-sm" data-testid="map-tech" [ngModel]="technicianId()" (ngModelChange)="technicianId.set($event)">
            <option value="">Mindenki</option>
            @if (!date()) { <option value="-">Kiosztatlan</option> }
            @for (t of techOptions(); track t.id) { <option [value]="t.id">{{ t.name }}</option> }
          </select>
        </div>
        <fieldset class="d-flex flex-wrap gap-3">
          <legend class="form-label small mb-1 w-100">Állapot</legend>
          @for (s of statusOptions(); track s) {
            <div class="form-check mb-0">
              <input class="form-check-input" type="checkbox" [id]="'map-st-' + s" [name]="'st-' + s" [checked]="statuses().has(s)" (change)="toggleStatus(s)" [attr.data-testid]="'map-st-' + s" />
              <label class="form-check-label small" [for]="'map-st-' + s"><span class="ff-map-dot" [style.background]="statusColor(s)"></span>{{ statusLabel(s) }}</label>
            </div>
          }
        </fieldset>
        <div class="ms-auto small ff-muted text-end" data-testid="map-summary" aria-live="polite">
          @if (data(); as d) {
            <strong>{{ view().markers.length }}</strong> munka a térképen
            @if (missing(); as n) { · <span data-testid="map-missing">{{ n }} koordináta nélkül</span> }
            <br />Adatok: {{ d.builtAt | huDateTime }}
          } @else if (busy()) { Betöltés… }
        </div>
      </form>

      <div class="row g-3">
        <div [class]="view().routes.length ? 'col-xl-9' : 'col-12'">
          <div class="ff-card p-0 overflow-hidden position-relative">
            <div #mapEl class="ff-map" data-testid="map" role="region" aria-label="Munkák térképe"></div>
            @if (busy() && !data()) { <div class="ff-map-overlay"><ff-loading /></div> }
          </div>
          @if (!date()) {
            <p class="small ff-muted mt-2 mb-0">Napi útvonalhoz válassz napot. A koordináta nélküli helyszíneket a MiniCRM szinkron oldalán lehet feldolgozni, vagy az objektum adatlapján kézzel megadni.</p>
          }
        </div>
        @if (view().routes.length) {
          <div class="col-xl-3">
            <section class="ff-card" aria-labelledby="routes-title" data-testid="map-routes">
              <h2 id="routes-title" class="ff-group-title"><i class="bi bi-signpost-split" aria-hidden="true"></i>Napi útvonalak</h2>
              <ul class="list-unstyled mb-0 small">
                @for (r of view().routes; track r.technicianId) {
                  <li class="d-flex align-items-center gap-2 py-1 border-bottom">
                    <span class="ff-map-line" [style.background]="r.color"></span>
                    <button type="button" class="btn btn-link btn-sm p-0 text-start flex-grow-1" (click)="focusRoute(r.technicianId)">{{ r.technicianName }}</button>
                    <span class="text-nowrap">{{ r.stops }} cím@if (r.path.length < r.stops) { <span class="ff-muted" title="Néhány helyszínnek nincs koordinátája"> ({{ r.stops - r.path.length }} hiányzik)</span> }@if (r.travelMinutes !== null) { <br /><span class="ff-muted" data-testid="map-travel-sum" title="A címek közti menetidők összege">{{ r.travelMinutes }} perc út</span> }</span>
                  </li>
                  @if (technicianId() === r.technicianId) {
                    <li>
                      <ol class="list-unstyled mb-0" [attr.aria-label]="r.technicianName + ' címei sorrendben'" data-testid="map-stops">
                        @for (s of r.list; track s.id) {
                          @if (s.leg; as l) {
                            <li class="ff-map-leg" [class.text-danger]="l.tight" data-testid="map-leg">
                              <i class="bi bi-car-front me-1" aria-hidden="true"></i>{{ l.estimated ? 'kb. ' : '' }}{{ l.minutes }} perc út{{ l.fromHome ? ' (' + l.from + ')' : '' }}@if (l.tight) { <strong> · csak {{ l.gap! > 0 ? l.gap : 0 }} perc van rá</strong> }
                            </li>
                          }
                          <li class="ff-map-stop border-bottom" data-testid="map-stop">
                            <span class="ff-map-stop-num" [style.background]="r.color" aria-hidden="true">{{ s.order }}</span>
                            <div class="flex-grow-1">
                              <div class="d-flex justify-content-between gap-2"><strong>{{ s.time }}</strong><a class="text-nowrap" [routerLink]="['/munkalapok', s.workOrderId]">{{ s.number }}</a></div>
                              @if (s.hasGeo) {
                                <button type="button" class="ff-map-stop-btn" title="Megmutatás a térképen" (click)="focusStop(s.id)">{{ s.address || s.siteName }}</button>
                              } @else {
                                <div>{{ s.address || s.siteName }}</div>
                              }
                              <div class="ff-muted">@if (s.address) { {{ s.siteName }} · }{{ s.status }}@if (!s.hasGeo) { · nincs koordinátája }</div>
                            </div>
                          </li>
                        }
                      </ol>
                    </li>
                  }
                }
              </ul>
            </section>
          </div>
        }
      </div>
    </div>
  `,
  styles: `
    .ff-map { height: calc(100vh - 19rem); min-height: 420px; }
    .ff-map-overlay { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(248, 250, 252, 0.6); z-index: 500; }
    .ff-map-dot { display: inline-block; width: 0.7rem; height: 0.7rem; border-radius: 50%; margin-right: 0.3rem; vertical-align: -0.05rem; }
    .ff-map-line { display: inline-block; width: 1.4rem; height: 0.3rem; border-radius: 0.2rem; }
    .ff-map-stop { display: flex; gap: 0.6rem; padding: 0.5rem 0; overflow-wrap: anywhere; }
    .ff-map-leg { padding: 0.35rem 0 0.35rem 2rem; }
    .ff-map-stop-num { flex: none; width: 1.4rem; height: 1.4rem; border-radius: 50%; color: #fff; font-size: 0.72rem; font-weight: 700; display: grid; place-items: center; }
    .ff-map-stop-btn { border: 0; background: none; padding: 0; color: inherit; text-align: left; }
    .ff-map-stop-btn:hover { text-decoration: underline; }
    :host ::ng-deep .ff-map-leg-label span { display: inline-block; transform: translate(-50%, -50%); background: #fff; color: #102B30; border: 1px solid currentColor; border-radius: 0.6rem; padding: 0 0.4rem; font-size: 0.72rem; font-weight: 700; white-space: nowrap; }
    :host ::ng-deep .ff-map-leg-label.ff-tight span { color: #B91C1C; }
    :host ::ng-deep .ff-map-num { background: #fff; border: 2px solid currentColor; border-radius: 50%; font-size: 0.7rem; font-weight: 700; text-align: center; line-height: 1.2rem; width: 1.5rem !important; height: 1.5rem !important; }
  `,
})
export class MapPage implements OnDestroy {
  private readonly api = inject(TravelApi);
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly mapEl = viewChild.required<ElementRef<HTMLElement>>('mapEl');

  protected readonly today = localDateOf(Date.now());
  protected readonly date = signal<string>('');
  protected readonly technicianId = signal<string>('');
  protected readonly statuses = signal<ReadonlySet<string>>(new Set<string>([...MAP_STATUSES, 'completed']));
  protected readonly data = signal<MapDataDto | null>(null);
  private readonly legs = signal<DayTravelLegDto[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly canRefresh = computed(() => this.session.has('dispatcher'));
  protected readonly statusOptions = computed<MapStatus[]>(() => (this.date() ? ['scheduled', 'in_progress', 'completed'] : [...MAP_STATUSES]));
  protected readonly view = computed(() => buildMapView(this.data(), { technicianId: this.technicianId(), statuses: this.statuses() }, this.legs()));
  /** Napi nézetben csak az aznapi, a szűrőknek megfelelő kiszállások közül hiányzók száma. */
  protected readonly missing = computed(() => {
    const d = this.data();
    if (!d?.day) return d?.missingGeo ?? 0;
    return this.view().routes.reduce((n, r) => n + r.stops - r.path.length, 0);
  });
  protected readonly techOptions = computed(() => {
    const d = this.data();
    const m = new Map<string, string>();
    if (d?.day) for (const v of d.day.visits) m.set(v.technicianId, v.technicianName);
    else for (const p of d?.points ?? []) if (p.technicianId && p.technicianName) m.set(p.technicianId, p.technicianName);
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => compareHu(a.name, b.name));
  });

  private L: typeof Leaflet | null = null;
  private map: Leaflet.Map | null = null;
  private layer: Leaflet.LayerGroup | null = null;
  private readonly markerById = new Map<string, Leaflet.Layer & { getLatLng(): Leaflet.LatLng }>();
  private fitted = '';
  private seq = 0;
  private resize: ResizeObserver | null = null;

  constructor() {
    afterNextRender(() => void this.initMap());
    void this.load(false);
    effect(() => {
      const v = this.view();
      if (this.map) this.draw(v);
    });
  }

  ngOnDestroy() {
    this.resize?.disconnect();
    this.map?.remove();
    this.map = null;
  }

  statusLabel(s: string) {
    return MAP_STATUS_LABELS[s as MapStatus] ?? s;
  }
  statusColor(s: string) {
    return MAP_STATUS_COLORS[s as MapStatus];
  }
  setDate(d: string) {
    this.date.set(d || '');
    if (this.technicianId() === '-') this.technicianId.set('');
    void this.load(false);
  }
  toggleStatus(s: string) {
    const n = new Set(this.statuses());
    if (n.has(s)) n.delete(s);
    else n.add(s);
    this.statuses.set(n);
  }

  async load(refresh: boolean) {
    const my = ++this.seq;
    this.busy.set(true);
    this.error.set(null);
    try {
      const d = await this.api.mapData({ date: this.date() || undefined, refresh: refresh || undefined });
      if (my !== this.seq) return;
      this.fitted = '';
      this.legs.set([]);
      this.data.set(d);
      if (d.day) void this.loadLegs(d.day.date, my);
    } catch (e) {
      if (my === this.seq) this.error.set(errorText(e));
    } finally {
      if (my === this.seq) this.busy.set(false);
    }
  }

  /** A menetidők utólag érkeznek: a térkép nélkülük is használható, hiba esetén csak a percek maradnak el. */
  private async loadLegs(date: string, seq: number) {
    try {
      const r = await this.api.dayTravel(date);
      if (seq === this.seq) this.legs.set(r.legs);
    } catch (e) {
      console.warn('A menetidők nem érhetők el', e);
    }
  }

  focusRoute(technicianId: string) {
    this.technicianId.set(technicianId);
  }

  /** Egy cím megmutatása a térképen: ráközelít, és megnyitja a felugró ablakát. */
  focusStop(id: string) {
    const m = this.markerById.get(id);
    if (!m || !this.map) return;
    this.map.setView(m.getLatLng(), Math.max(this.map.getZoom(), 15));
    m.openPopup();
    this.mapEl().nativeElement.scrollIntoView({ block: 'nearest' });
  }

  private async initMap() {
    const mod = await import('leaflet');
    const L = (this.L = ((mod as unknown as { default?: typeof Leaflet }).default ?? mod) as typeof Leaflet);
    this.map = L.map(this.mapEl().nativeElement, { center: HU_CENTER, zoom: 7, zoomControl: true, preferCanvas: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-közreműködők',
    }).addTo(this.map);
    this.layer = L.layerGroup().addTo(this.map);
    this.resize = new ResizeObserver(() => this.map?.invalidateSize());
    this.resize.observe(this.mapEl().nativeElement);
    this.draw(this.view());
  }

  private draw(v: { markers: MapMarkerView[]; routes: MapRouteView[] }) {
    const L = this.L;
    if (!L || !this.map || !this.layer) return;
    this.layer.clearLayers();
    this.markerById.clear();
    for (const r of v.routes) if (r.path.length > 1) L.polyline(r.path, { color: r.color, weight: 3, opacity: 0.75 }).addTo(this.layer);
    for (const m of v.markers) {
      const marker = m.order
        ? L.marker([m.lat, m.lng], { icon: L.divIcon({ className: 'ff-map-num', html: `<span style="color:${m.color}">${m.order}</span>`, iconSize: [24, 24] }), title: m.title, keyboard: true })
        : L.circleMarker([m.lat, m.lng], { radius: 7, color: '#102B30', weight: 1, fillColor: m.color, fillOpacity: 0.9 });
      marker.bindPopup(() => this.popup(m));
      marker.bindTooltip(m.title, { direction: 'top', offset: [0, -6] });
      marker.addTo(this.layer);
      this.markerById.set(m.id, marker);
    }
    // Egy technikusnál a szakaszokon a menetidő is látszik (mindenkinél egyszerre zsúfolt lenne).
    if (this.technicianId()) {
      for (const l of v.routes.flatMap((r) => r.legLabels)) {
        const el = document.createElement('span');
        el.textContent = l.text;
        L.marker([l.lat, l.lng], { icon: L.divIcon({ className: `ff-map-leg-label${l.tight ? ' ff-tight' : ''}`, html: el, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(this.layer);
      }
    }
    const key = `${this.date()}|${this.technicianId()}|${[...this.statuses()].sort().join(',')}|${v.markers.length}`;
    if (key !== this.fitted && v.markers.length) {
      this.fitted = key;
      const b = L.latLngBounds(v.markers.map((m) => [m.lat, m.lng] as [number, number]));
      // a jobb oldali útvonal-lista megjelenése az illesztés után szűkíti a térképet: előbb a DOM frissüljön
      setTimeout(() => {
        if (!this.map) return;
        this.map.invalidateSize();
        this.map.fitBounds(b, { padding: [30, 30], maxZoom: 14 });
      });
    }
  }

  /** A felugró ablak DOM-ból épül (nem HTML-szövegből), így a helyszínnév nem futtat kódot. */
  private popup(m: MapMarkerView): HTMLElement {
    const el = document.createElement('div');
    const a = document.createElement('a');
    a.href = `/munkalapok/${encodeURIComponent(m.workOrderId)}`;
    a.textContent = m.number;
    a.className = 'fw-semibold';
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      void this.router.navigate(['/munkalapok', m.workOrderId]);
    });
    el.appendChild(a);
    for (const line of m.lines) {
      const d = document.createElement('div');
      d.className = 'small';
      d.textContent = line;
      el.appendChild(d);
    }
    return el;
  }
}
