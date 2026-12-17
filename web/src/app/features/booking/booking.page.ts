import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { formatLocalDateHu, formatRangeHu, formatTimeHu, formatWeekdayHu, localDateOf } from '@shared';
import { PublicBookingApi, type PublicBookingContext } from '../../core/ports';
import { toAppError } from '../../core/errors';
import { UI } from '../../ui/ui';

interface Slot {
  start: number;
  end: number;
}

/** Ügyféloldali foglalás fiók nélkül, egyedi linken (R-12, R-13). */
@Component({
  selector: 'ff-booking-page',
  imports: [...UI],
  template: `
    <header class="ff-topbar py-3 mb-3 position-relative">
      <div class="ff-route-motif"></div>
      <div class="container position-relative" style="max-width: 760px">
        <span class="navbar-brand fs-4">FieldFact</span>
        <span class="text-white-50 ms-2 small">Időpontfoglalás</span>
      </div>
    </header>
    <div class="container pb-5" style="max-width: 760px">
      @if (loading()) {
        <ff-loading text="Foglalás betöltése…" />
      } @else if (fatal()) {
        <div class="ff-card text-center py-4">
          <h1 class="h4">{{ fatal() }}</h1>
          <p class="ff-muted mb-0">Ha segítségre van szüksége, keresse munkaszervezőnket.</p>
        </div>
      } @else if (ctx(); as c) {
        @if (c.state === 'expired' || c.state === 'revoked') {
          <div class="ff-card text-center py-4" role="alert">
            <h1 class="h4">{{ c.state === 'expired' ? 'A foglalási link lejárt' : 'Ez a foglalási link már nem érvényes' }}</h1>
            <p class="ff-muted mb-0">{{ c.state === 'expired' ? 'Kérjen új linket a munkaszervezőtől.' : 'Valószínűleg új linket kapott, vagy a munkát már nem lehet ezen a linken kezelni.' }}</p>
          </div>
        } @else {
          @let w = c.workOrder!;
          <nav class="ff-steps-wrap mb-3" aria-label="Foglalás lépései">
            <ol class="ff-steps" data-testid="booking-steps">
              @for (st of steps; track st; let i = $index) {
                <li class="ff-step" [class.is-done]="i < step()" [class.is-current]="i === step()" [attr.aria-current]="i === step() ? 'step' : null">
                  <span class="ff-step-dot" aria-hidden="true">@if (i < step()) { <i class="bi bi-check-lg"></i> } @else { {{ i + 1 }} }</span>
                  <span class="ff-step-label">{{ st }}@if (i < step()) {<span class="visually-hidden"> (kész)</span>}</span>
                </li>
              }
            </ol>
            <p class="ff-step-caption mb-0" aria-live="polite">{{ step() + 1 }}/{{ steps.length }}. lépés: {{ stepHint() }}</p>
          </nav>
          <section class="ff-card mb-3" aria-labelledby="job-title">
            <h1 id="job-title" class="h4 mb-2">{{ w.serviceName }}</h1>
            <dl class="ff-kv mb-0">
              <dt>Helyszín</dt><dd>{{ w.siteName }}<br /><span class="small ff-muted">{{ w.siteAddress }}</span></dd>
              <dt>Kapcsolattartó</dt><dd>{{ w.contactName }}</dd>
              <dt>Várható időtartam</dt><dd>kb. {{ w.durationMinutes }} perc</dd>
              <dt>Munkalap</dt><dd>{{ w.number }}</dd>
            </dl>
          </section>

          @if (success()) { <div class="alert alert-success" role="status" data-testid="booking-success">{{ success() }}</div> }
          @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }

          @if (c.state === 'closed') {
            <div class="ff-card" role="status">
              @if (w.status === 'completed') { A munka elkészült, a munkalapot e-mailben küldtük el. }
              @else if (w.status === 'in_progress') { Kollégánk már dolgozik a helyszínen. }
              @else { Ehhez a munkához már nem lehet időpontot választani. }
            </div>
          } @else {
            @if (c.currentVisit; as cv) {
              <section class="ff-card mb-3" aria-labelledby="cur-title">
                <h2 id="cur-title" class="h5">Foglalt időpont</h2>
                <p class="fs-5 fw-semibold mb-2" data-testid="current-booking">{{ range(cv) }}</p>
                @if (c.canChange) {
                  <div class="d-flex flex-wrap gap-2">
                    <button type="button" class="btn btn-ff ff-touch" (click)="startChange()" [disabled]="busy() || changing()">Időpont módosítása</button>
                    <button type="button" class="btn btn-outline-danger ff-touch" (click)="cancel()" [disabled]="busy()">Lemondás</button>
                  </div>
                } @else {
                  <p class="small ff-muted mb-0">A kezdés előtt 24 órán belül már csak telefonon módosítható az időpont.</p>
                }
              </section>
            }
            @if (!c.currentVisit || changing()) {
              <section class="ff-card" aria-labelledby="pick-title">
                <h2 id="pick-title" class="h5">{{ c.currentVisit ? 'Új időpont választása' : 'Válasszon időpontot' }}</h2>
                <p class="small ff-muted">Csak olyan időpontokat mutatunk, amelyekre szakképzett kollégánk biztosan rendelkezésre áll.</p>
                @if (slotsLoading()) { <ff-loading text="Szabad időpontok keresése…" /> }
                @else if (!days().length) {
                  <ff-empty text="Jelenleg nincs szabad időpont a következő 3 hétben. Kérjük, keresse munkaszervezőnket." />
                } @else {
                  <h3 class="ff-section-title">Nap</h3>
                  <div class="d-flex flex-wrap gap-2 mb-3" role="group" aria-label="Nap kiválasztása">
                    @for (d of days(); track d) {
                      <button type="button" class="btn ff-day-btn btn-ff" (click)="selectDay(d)" [attr.aria-pressed]="d === day()">
                        <span class="small text-capitalize">{{ weekday(d) }}</span><br /><strong>{{ short(d) }}</strong>
                      </button>
                    }
                  </div>
                  <h3 class="ff-section-title">Időpont</h3>
                  <div class="d-flex flex-wrap gap-2" role="group" aria-label="Időpont kiválasztása">
                    @for (s of daySlots(); track s.start) {
                      <button type="button" class="btn ff-slot btn-ff" (click)="selectSlot(s)" [attr.aria-pressed]="s.start === selected()?.start">{{ time(s.start) }}</button>
                    }
                  </div>
                  @if (selected(); as sel) {
                    <div class="ff-confirm-bar ff-confirm-sticky mt-3">
                      <div class="ff-confirm-summary">
                        <div class="ff-section-title mb-1">Kiválasztott időpont</div>
                        <div class="fw-semibold">{{ range(sel) }}</div>
                        <div class="small ff-muted">Várható időtartam: kb. {{ w.durationMinutes }} perc</div>
                      </div>
                      <span class="d-flex flex-wrap gap-2 ff-confirm-actions">
                        @if (changing()) { <button type="button" class="btn btn-ff ff-touch" (click)="changing.set(false); selected.set(null); dayTouched.set(false)">Mégse</button> }
                        <button type="button" class="btn btn-mint ff-touch" (click)="book(sel)" [disabled]="busy()">
                          @if (busy()) { <span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span> } Időpont megerősítése
                        </button>
                      </span>
                    </div>
                  }
                }
              </section>
            }
          }
        }
      }
    </div>
  `,
})
export class BookingPage implements OnInit {
  token = input.required<string>();
  private readonly api = inject(PublicBookingApi);
  protected readonly loading = signal(true);
  protected readonly fatal = signal<string | null>(null);
  protected readonly ctx = signal<PublicBookingContext | null>(null);
  protected readonly slots = signal<Slot[]>([]);
  protected readonly slotsLoading = signal(false);
  protected readonly day = signal<string | null>(null);
  protected readonly selected = signal<Slot | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);
  protected readonly changing = signal(false);
  protected readonly dayTouched = signal(false);
  /** Lépésjelző (V11-07): Helyszín → Nap → Időpont → Megerősítés → Eredmény. */
  protected readonly steps = ['Helyszín', 'Nap', 'Időpont', 'Megerősítés', 'Eredmény'];
  protected readonly step = computed(() => {
    const c = this.ctx();
    if (this.selected()) return 3;
    if (this.dayTouched()) return 2;
    if (this.success() || c?.state === 'closed' || (c?.currentVisit && !this.changing())) return 4;
    return 1;
  });
  protected readonly stepHint = computed(() => {
    switch (this.step()) {
      case 1: return 'válasszon napot';
      case 2: return 'válasszon időpontot';
      case 3: return 'ellenőrizze és erősítse meg az időpontot';
      default: return this.ctx()?.state === 'closed' ? 'a foglalás már nem módosítható' : 'a foglalás eredménye';
    }
  });

  protected readonly days = computed(() => [...new Set(this.slots().map((s) => localDateOf(s.start)))]);
  protected readonly daySlots = computed(() => this.slots().filter((s) => localDateOf(s.start) === this.day()));

  protected range = (s: Slot) => formatRangeHu(s.start, s.end);
  protected time = (ms: number) => formatTimeHu(ms);
  protected weekday = (d: string) => formatWeekdayHu(d);
  protected short = (d: string) => formatLocalDateHu(d).slice(6);

  async ngOnInit() {
    await this.reload();
    this.loading.set(false);
  }

  private async reload() {
    try {
      const c = await this.api.context(this.token());
      this.ctx.set(c);
      if (c.state === 'active') await this.loadSlots();
    } catch (e) {
      const err = toAppError(e);
      this.fatal.set(err.code === 'LINK_NOT_FOUND' ? 'A foglalási link érvénytelen.' : err.message);
    }
  }

  private async loadSlots() {
    this.slotsLoading.set(true);
    try {
      const s = await this.api.slots(this.token());
      this.slots.set(s);
      const first = this.days()[0] ?? null;
      if (!this.day() || !this.days().includes(this.day()!)) this.day.set(first);
    } catch (e) {
      this.error.set(toAppError(e).message);
    } finally {
      this.slotsLoading.set(false);
    }
  }

  selectDay(d: string) {
    this.day.set(d);
    this.selected.set(null);
    this.dayTouched.set(true);
  }

  selectSlot(s: Slot) {
    this.selected.set(s);
    this.dayTouched.set(true);
  }

  startChange() {
    this.changing.set(true);
    this.success.set(null);
    this.dayTouched.set(false);
  }

  async book(s: Slot) {
    this.busy.set(true);
    this.error.set(null);
    this.success.set(null);
    try {
      const r = await this.api.book(this.token(), s.start);
      this.success.set(`${r.rescheduled ? 'Időpont módosítva' : 'Köszönjük, az időpontot lefoglaltuk'}: ${formatRangeHu(r.start, r.end)}. Visszaigazolást küldtünk e-mailben.`);
      this.selected.set(null);
      this.dayTouched.set(false);
      this.changing.set(false);
      await this.reload();
    } catch (e) {
      const err = toAppError(e);
      this.error.set(err.message);
      if (err.code === 'SLOT_TAKEN') {
        this.selected.set(null);
        await this.loadSlots();
      }
      if (err.code === 'LINK_EXPIRED' || err.code === 'LINK_REVOKED') await this.reload();
    } finally {
      this.busy.set(false);
    }
  }

  async cancel() {
    if (!confirm('Biztosan lemondja az időpontot?')) return;
    this.busy.set(true);
    this.error.set(null);
    this.success.set(null);
    try {
      await this.api.cancel(this.token());
      this.success.set('Az időpontot lemondtuk. Ha szeretne, válasszon új időpontot.');
      this.selected.set(null);
      this.dayTouched.set(false);
      await this.reload();
    } catch (e) {
      this.error.set(toAppError(e).message);
    } finally {
      this.busy.set(false);
    }
  }
}
