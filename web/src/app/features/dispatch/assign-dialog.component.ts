import { Component, ElementRef, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom, filter, timeout } from 'rxjs';
import {
  SLOT_STEP_MINUTES,
  checkAssignment,
  checkEligibility,
  describeIneligibility,
  formatLocalDateHu,
  formatTimeHu,
  formatWeekdayHu,
  localDateOf,
  localTimeOf,
  zonedMs,
  type Area,
  type Booking,
  type LocalDate,
  type SchedTechnician,
  type TechnicianProfile,
  type Visit,
  type WorkOrderSnapshot,
} from '@shared';
import { OperationsApi, WorkOrderRepository } from '../../core/ports';
import { toAppError } from '../../core/errors';
import { ToastService } from '../../core/toast.service';

export interface AssignRequest {
  workOrderId: string;
  workOrderNumber: string;
  snapshot: WorkOrderSnapshot;
  /** Áthelyezésnél a jelenlegi beosztás. */
  current?: { visitId: string; technicianId: string; technicianName: string; start: number; end: number };
  technicianId?: string;
  start?: number;
}

export function toSched(t: TechnicianProfile): SchedTechnician {
  return {
    id: t.uid,
    displayName: t.displayName,
    active: t.active,
    isTechnician: true,
    areaIds: t.areaIds,
    skillIds: t.skillIds,
    workingHours: t.workingHours,
    absences: (t.absences ?? []).map((a) => ({ start: +a.start, end: +a.end })),
  };
}

const TIMES = Array.from({ length: (24 * 60) / SLOT_STEP_MINUTES }, (_, i) => {
  const m = i * SLOT_STEP_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});

const UNCERTAIN = new Set(['UNAVAILABLE', 'INTERNAL', 'DEADLINE_EXCEEDED']);

/**
 * Kiosztás / áthelyezés előnézettel és kifejezett megerősítéssel (V11-06). A húzás, a koppintásos
 * elhelyezés és a billentyűzetes „Kiosztás…” mind ide fut. A döntést a szerver tranzakciója hozza.
 */
@Component({
  selector: 'ff-assign-dialog',
  host: { '(document:keydown.escape)': 'cancel()' },
  template: `
    <div class="ff-modal-backdrop" aria-hidden="true" (click)="cancel()"></div>
    <div class="ff-modal" role="dialog" aria-modal="true" aria-labelledby="assign-title" aria-describedby="assign-preview" (keydown.tab)="trapTab($event)" (keydown.shift.tab)="trapTab($event)">
      <div class="ff-modal-head">
        <h2 id="assign-title" class="h5 mb-0">{{ req().current ? 'Kiszállás áthelyezése' : 'Munka kiosztása' }}</h2>
        <button type="button" class="btn-close" aria-label="Bezárás (Mégse)" (click)="cancel()" [disabled]="busy()"></button>
      </div>
      <p class="mb-2"><strong>{{ req().workOrderNumber }}</strong> · {{ req().snapshot.siteName }}<br />
        <span class="ff-muted small">{{ req().snapshot.serviceName }} · {{ req().snapshot.durationMinutes }} perc munka, {{ req().snapshot.travelBufferMinutes }} perc utazási puffer · {{ req().snapshot.postalCode }}</span></p>

      <div class="row g-2">
        <div class="col-12">
          <label class="form-label small mb-0" for="ad-tech">Technikus</label>
          <select id="ad-tech" class="form-select" (change)="techId.set($any($event.target).value)">
            <option value="" [selected]="!techId()">Válassz…</option>
            @for (t of options(); track t.uid) {
              <option [value]="t.uid" [selected]="t.uid === techId()">{{ t.name }}{{ t.reason ? ' – ' + t.reason : '' }}</option>
            }
          </select>
        </div>
        <div class="col-7">
          <label class="form-label small mb-0" for="ad-date">Dátum</label>
          <input id="ad-date" type="date" class="form-control" [value]="date()" (change)="onDate($any($event.target).value)" />
        </div>
        <div class="col-5">
          <label class="form-label small mb-0" for="ad-time">Kezdés</label>
          <select id="ad-time" class="form-select" (change)="time.set($any($event.target).value)">
            @for (t of times; track t) { <option [value]="t" [selected]="t === time()">{{ t }}</option> }
          </select>
        </div>
      </div>

      <div id="assign-preview" class="ff-preview mt-3" aria-live="polite">
        <div class="ff-preview-row">
          @if (req().current; as c) {
            <div><span class="ff-muted small d-block">Jelenlegi</span><s>{{ c.technicianName }} · {{ dayLabel(c.start) }} {{ hm(c.start) }}–{{ hm(c.end) }}</s></div>
            <i class="bi bi-arrow-right ff-muted" aria-hidden="true"></i>
          }
          <div><span class="ff-muted small d-block">{{ req().current ? 'Új' : 'Beosztás' }}</span>
            <strong data-testid="preview-target">{{ techName() || '—' }} · {{ dayLabel(startMs()) }} {{ hm(startMs()) }}–{{ hm(endMs()) }}</strong></div>
        </div>
        <div class="small ff-muted mt-1">Utazási puffer: {{ hm(startMs() - bufMs()) }}–{{ hm(startMs()) }} és {{ hm(endMs()) }}–{{ hm(endMs() + bufMs()) }}</div>
        @if (loading()) {
          <div class="ff-preview-status" data-testid="preview-status" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> A nap foglalásainak betöltése…</div>
        }
        @if (unchanged()) {
          <div class="ff-preview-status" data-testid="preview-unchanged" role="status"><i class="bi bi-info-circle" aria-hidden="true"></i> Az új beosztás megegyezik a jelenlegivel – válassz másik technikust vagy időpontot.</div>
        } @else if (preview(); as p) {
          @if (p.ok) {
            <div class="ff-preview-status ok" data-testid="preview-status"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> Az előzetes ellenőrzés szerint szabad és alkalmas. A végső döntést mentéskor a szerver hozza.</div>
          } @else {
            <div class="ff-preview-status bad" data-testid="preview-status"><i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i> {{ p.message }}</div>
          }
        }
        <div class="small ff-muted mt-1">Mentéskor az ügyfél értesítő levelet kap{{ req().current ? ', a korábbi foglalási link érvényét veszti' : '' }}.</div>
      </div>

      @if (error()) {
        <div class="alert alert-danger mt-3 mb-0" role="alert" data-testid="assign-error">{{ error() }}</div>
      }
      @if (suggestions().length) {
        <div class="mt-2" role="group" aria-label="Friss időpontajánlat">
          <div class="small fw-semibold mb-1">Friss ajánlat:</div>
          <div class="d-flex flex-wrap gap-2">
            @for (s of suggestions(); track s.start + s.technicianId) {
              <button type="button" class="btn btn-sm btn-ff" (click)="applySuggestion(s)">{{ dayLabel(s.start) }} {{ hm(s.start) }} · {{ s.technicianName }}</button>
            }
          </div>
        </div>
      }

      <div class="ff-modal-actions">
        <button type="button" class="btn btn-ff" (click)="cancel()" [disabled]="busy()">Mégse</button>
        <button type="button" class="btn btn-mint" (click)="confirm()" [disabled]="busy() || !techId() || unchanged() || !preview()?.ok" data-testid="assign-confirm">
          @if (busy()) { <span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Mentés… } @else { {{ req().current ? 'Áthelyezés megerősítése' : 'Kiosztás megerősítése' }} }
        </button>
      </div>
    </div>
  `,
})
export class AssignDialogComponent {
  private readonly ops = inject(OperationsApi);
  private readonly woRepo = inject(WorkOrderRepository);
  private readonly toast = inject(ToastService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  req = input.required<AssignRequest>();
  technicians = input.required<TechnicianProfile[]>();
  areas = input.required<Area[]>();
  skillNames = input<Record<string, string>>({});
  /** A naptár által betöltött (szűretlen) kiszállások – az előnézet ezekből számol. */
  visits = input.required<Visit[]>();
  /** Igaz, amíg a naptár a (párbeszédben választott) nap kiszállásait tölti: addig nincs előnézet és megerősítés. */
  loading = input(false);
  date = input.required<LocalDate>();
  now = input<number>(Date.now());

  dateChange = output<LocalDate>();
  closed = output<'saved' | 'cancel' | 'invalid'>();

  protected readonly times = TIMES;
  protected readonly techId = signal('');
  protected readonly time = signal('09:00');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly suggestions = signal<{ start: number; technicianId: string; technicianName: string }[]>([]);

  constructor() {
    afterNextRender(() => {
      const r = this.req();
      this.techId.set(r.technicianId ?? r.current?.technicianId ?? '');
      const st = r.start ?? r.current?.start;
      if (st) this.time.set(localTimeOf(st));
      this.host.nativeElement.querySelector<HTMLElement>('#ad-tech')?.focus();
    });
  }

  protected readonly job = computed(() => {
    const s = this.req().snapshot;
    return { postalCode: s.postalCode, durationMinutes: s.durationMinutes, travelBufferMinutes: s.travelBufferMinutes, requiredSkillIds: s.requiredSkillIds };
  });
  protected readonly bufMs = computed(() => this.req().snapshot.travelBufferMinutes * 60_000);
  protected readonly startMs = computed(() => zonedMs(this.date(), this.time()));
  protected readonly endMs = computed(() => this.startMs() + this.req().snapshot.durationMinutes * 60_000);
  protected readonly techName = computed(() => this.technicians().find((t) => t.uid === this.techId())?.displayName ?? '');

  protected readonly options = computed(() =>
    this.technicians()
      .filter((t) => t.active)
      .map((t) => {
        const r = checkEligibility(toSched(t), this.job(), this.areas());
        return { uid: t.uid, name: t.displayName, reason: r.eligible ? '' : r.reasons.map((x) => describeIneligibility(x, this.job(), this.skillNames())).join('; ') };
      })
      .sort((a, b) => Number(!!a.reason) - Number(!!b.reason)),
  );

  /** Az adott technikus adott napi ÖSSZES foglalása (nem a szűrt lista), áthelyezésnél a saját nélkül (S8). */
  private readonly bookings = computed<Booking[]>(() =>
    this.visits()
      .filter((v) => v.technicianId === this.techId() && v.status !== 'cancelled' && localDateOf(+v.start) === this.date())
      .map((v) => ({ visitId: v.id, start: +v.start, end: +v.end, bufferMinutes: v.travelBufferMinutes })),
  );

  protected readonly preview = computed(() => {
    const t = this.technicians().find((x) => x.uid === this.techId());
    if (!t || this.loading()) return null;
    return checkAssignment(toSched(t), this.job(), this.areas(), this.startMs(), this.bookings(), { now: this.now(), excludeVisitId: this.req().current?.visitId }, this.skillNames());
  });

  /** Fókuszcsapda: Tab / Shift+Tab a párbeszéden belül körbe jár (aria-modal). */
  protected trapTab(e: Event) {
    const ev = e as KeyboardEvent;
    const modal = ev.currentTarget as HTMLElement;
    const items = Array.from(modal.querySelectorAll<HTMLElement>('button, select, input, a[href], [tabindex]:not([tabindex="-1"])')).filter(
      (el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null,
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (ev.shiftKey && (active === first || !modal.contains(active))) {
      last.focus();
      ev.preventDefault();
    } else if (!ev.shiftKey && (active === last || !modal.contains(active))) {
      first.focus();
      ev.preventDefault();
    }
  }

  protected hm = (ms: number) => formatTimeHu(ms);
  protected dayLabel = (ms: number) => {
    const d = localDateOf(ms);
    return `${formatLocalDateHu(d)} (${formatWeekdayHu(d)})`;
  };

  protected onDate(v: string) {
    if (v) this.dateChange.emit(v as LocalDate);
  }

  protected applySuggestion(s: { start: number; technicianId: string }) {
    this.techId.set(s.technicianId);
    this.time.set(localTimeOf(s.start));
    if (localDateOf(s.start) !== this.date()) this.dateChange.emit(localDateOf(s.start));
    this.error.set(null);
  }

  cancel() {
    if (this.busy()) return;
    this.closed.emit('cancel');
  }

  /** Áthelyezésnél a kért beosztás azonos a jelenlegivel: nincs mit menteni (és utólag sem igazolható „siker”). */
  protected readonly unchanged = computed(() => {
    const c = this.req().current;
    return !!c && c.technicianId === this.techId() && c.start === this.startMs();
  });

  async confirm() {
    if (this.busy() || !this.techId() || this.unchanged()) return; // dupla beküldés és üres módosítás ellen
    const r = this.req();
    const technicianId = this.techId();
    const start = this.startMs();
    this.busy.set(true);
    this.error.set(null);
    this.suggestions.set([]);
    try {
      const res = await this.ops.scheduleVisit({ workOrderId: r.workOrderId, technicianId, start });
      this.toast.show(`${r.workOrderNumber}: ${res.technicianName}, ${this.dayLabel(res.start)} ${this.hm(res.start)}–${this.hm(res.end)}`, 'success');
      this.closed.emit('saved');
    } catch (e) {
      const err = toAppError(e);
      if (err.code === 'CONFLICT' || err.code === 'SLOT_TAKEN') {
        this.error.set(`${err.message} A korábbi beosztás változatlan maradt.`);
        await this.loadSuggestions(technicianId);
      } else if (err.code === 'INVALID_STATE') {
        this.toast.show(`${err.message} A naptár frissült.`, 'danger');
        this.closed.emit('invalid');
      } else if (UNCERTAIN.has(err.code ?? '')) {
        // Bizonytalan eredmény: a tényleges állapot ellenőrzése, nem vak újrapróbálás (S9).
        // Siker csak akkor, ha a szerver állapota a KÉRT módosítást mutatja; mivel a kért beosztás eltér a
        // kiindulótól (`unchanged` tiltja az azonosat), az egyezés a változás megtörténtét igazolja.
        const ok = await this.verify(r.workOrderId, technicianId, start, r.current ?? null);
        if (ok) {
          this.toast.show(`${r.workOrderNumber}: a mentés a szerveren megtörtént.`, 'success');
          this.closed.emit('saved');
        } else {
          this.error.set(
            r.current
              ? `${err.message} Ellenőriztük: az áthelyezés nem történt meg, a korábbi beosztás érvényes.`
              : `${err.message} Ellenőriztük: a foglalás nem jött létre, a korábbi állapot érvényes.`,
          );
        }
      } else {
        this.error.set(err.message);
      }
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * A munkalap élő olvasása: sikernek csak akkor számít, ha a szerver állapota (aktív kiszállás kezdése
   * és technikus) az elvárt. A helyi gyorsítótár első, régi értéke nem dönt: legfeljebb 6 mp-ig várunk.
   */
  private async verify(workOrderId: string, technicianId: string, start: number, before: { technicianId: string; start: number } | null): Promise<boolean> {
    // védőháló: azonos kiinduló és cél állapotnál az egyezés semmit nem bizonyít
    if (before && before.technicianId === technicianId && before.start === start) return false;
    try {
      await firstValueFrom(
        this.woRepo.workOrder(workOrderId).pipe(
          filter((wo) => !!wo && wo.activeTechnicianId === technicianId && !!wo.activeVisitStart && +wo.activeVisitStart === start),
          timeout(6000),
        ),
      );
      return true;
    } catch {
      return false;
    }
  }

  private async loadSuggestions(technicianId: string) {
    try {
      const id = this.req().workOrderId;
      let r = await this.ops.suggestSlots({ workOrderId: id, fromDate: this.date(), days: 1, technicianId });
      if (!r.slots.length) r = await this.ops.suggestSlots({ workOrderId: id, fromDate: this.date(), days: 7 });
      this.suggestions.set(r.slots.slice(0, 4).map((s) => ({ start: +s.start, technicianId: s.technicianId, technicianName: s.technicianName })));
    } catch {
      /* az ajánlat nem kötelező: a hibaüzenet már látszik */
    }
  }
}
