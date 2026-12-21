import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { compareHu, type SyncRun, type TechnicianProfile } from '@shared';
import { MinicrmSyncApi, StaffRepository, TravelApi, type GeocodeStatusDto } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

const TRIGGER_LABELS: Record<SyncRun['trigger'], string> = { schedule: 'Ütemezett', manual: 'Kézi', webhook: 'Webhook', initial: 'Kezdeti betöltés', open: 'Megnyitáskor' };

/** MiniCRM Munkalap → FieldFact szinkron: futások, kézi indítás, telepítő-párosítás (docs/MINICRM-SYNC.md). */
@Component({
  selector: 'ff-minicrm-page',
  imports: [FormsModule, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header title="MiniCRM szinkron" description="A MiniCRM Munkalap modul „Telepítőhöz rendelve” adatlapjainak terepi teendői munkalapként jelennek meg. Irány: csak MiniCRM → FieldFact. Személyes adat nem kerül át.">
        <button type="button" class="btn btn-mint" (click)="runAll()" [disabled]="busy()"><i class="bi bi-arrow-repeat me-1" aria-hidden="true"></i>Szinkron most</button>
      </ff-page-header>
      @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }

      <div class="row g-3">
        <div class="col-lg-7">
          <section class="ff-card" aria-labelledby="runs-title">
            <h2 id="runs-title" class="ff-group-title"><i class="bi bi-clock-history" aria-hidden="true"></i>Legutóbbi futások</h2>
            @if (runs() === undefined) { <ff-loading /> }
            @else if (!runs()!.length) { <ff-empty text="Még nem futott szinkron." /> }
            @else {
              <div class="table-responsive">
                <table class="table table-sm align-middle mb-0">
                  <thead><tr><th>Időpont</th><th>Indítás</th><th class="text-end">Új</th><th class="text-end">Frissült</th><th class="text-end">Visszavonva</th><th class="text-end">Változatlan</th><th>Állapot</th></tr></thead>
                  <tbody>
                    @for (r of runs(); track r.id) {
                      <tr>
                        <td class="text-nowrap">{{ r.startedAt | huDateTime }}</td>
                        <td>{{ triggerLabel(r) }}@if (r.projectId) { <span class="small ff-muted"> · #{{ r.projectId }}</span> }</td>
                        <td class="text-end">{{ r.created }}</td>
                        <td class="text-end">{{ r.updated }}</td>
                        <td class="text-end">{{ r.cancelled }}</td>
                        <td class="text-end">{{ r.unchanged }}</td>
                        <td><div class="d-flex flex-wrap gap-1">
                          @if (r.ok) { <span class="badge text-bg-success">Rendben</span> } @else { <span class="badge text-bg-danger">{{ r.errors.length }} hiba</span> }
                          @if (r.warnings.length) { <span class="badge text-bg-warning" [title]="r.warnings.length + ' figyelmeztetés'">{{ r.warnings.length }} figyelm.</span> }
                        </div></td>
                      </tr>
                      @if (r.errors.length || r.warnings.length) {
                        <tr><td colspan="7" class="small">
                          <details><summary>Részletek</summary>
                            <ul class="mb-0">@for (m of r.errors; track $index) { <li class="text-danger">{{ m }}</li> } @for (m of r.warnings; track $index) { <li>{{ m }}</li> }</ul>
                          </details>
                        </td></tr>
                      }
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>
          <section class="ff-card mt-3" aria-labelledby="one-title">
            <h2 id="one-title" class="ff-group-title"><i class="bi bi-file-earmark-arrow-down" aria-hidden="true"></i>Egy adatlap szinkronja</h2>
            <form class="d-flex gap-2" (ngSubmit)="runOne()">
              <label class="visually-hidden" for="one-id">MiniCRM munkalap azonosító</label>
              <input id="one-id" name="oneId" class="form-control" inputmode="numeric" placeholder="MiniCRM munkalap azonosító, pl. 593119" [(ngModel)]="oneId" />
              <button class="btn btn-ff text-nowrap" [disabled]="busy() || !oneId.trim()">Szinkron</button>
            </form>
          </section>
          <section class="ff-card mt-3" aria-labelledby="geo-title" data-testid="geo-status">
            <h2 id="geo-title" class="ff-group-title"><i class="bi bi-geo-alt" aria-hidden="true"></i>Helyszín-koordináták</h2>
            <p class="small ff-muted">A menetidőhöz és a térképhez a helyszínek címét koordinátára fordítjuk (openrouteservice, napi kb. 1000 keresés). A szinkron a maradék idejében magától is halad.</p>
            @if (geo(); as g) {
              <ul class="list-unstyled small mb-2">
                <li>Összes helyszín: <strong>{{ g.total }}</strong></li>
                <li>Megtalálva: <strong>{{ g.ok }}</strong> · kézzel megadva: <strong>{{ g.manual }}</strong></li>
                <li>Nem található: <strong>{{ g.notFound }}</strong> · feldolgozásra vár: <strong data-testid="geo-pending">{{ g.pending }}</strong></li>
              </ul>
              @if (!g.orsEnabled) { <div class="ff-callout small mb-2">A címkereső nincs beállítva (ORS_API_KEY hiányzik).</div> }
              @if (session.has('admin') || session.has('dispatcher')) {
                <button type="button" class="btn btn-sm btn-primary" data-testid="geo-run" (click)="runGeocode()" [disabled]="busy() || !g.orsEnabled || !g.pending">Hiányzók feldolgozása</button>
              }
            } @else { <ff-loading /> }
          </section>
        </div>

        <div class="col-lg-5">
          <section class="ff-card" aria-labelledby="pair-title">
            <h2 id="pair-title" class="ff-group-title"><i class="bi bi-link-45deg" aria-hidden="true"></i>Telepítő-párosítás</h2>
            <p class="small ff-muted">A MiniCRM teendő felelőse (felhasználó-azonosító) alapján kerül a munka a technikushoz. Párosítatlan felelős esetén a munkalap „Ütemezésre vár” állapotba kerül.</p>
            @if (unpaired().length) {
              <div class="ff-callout small mb-2"><strong>Párosításra vár:</strong> {{ unpaired().join(', ') }}</div>
            }
            @if (techs() === undefined) { <ff-loading /> }
            @else {
              <ul class="list-unstyled mb-0">
                @for (t of techs(); track t.uid) {
                  <li class="d-flex align-items-center gap-2 py-1 border-bottom">
                    <span class="flex-grow-1 text-truncate">{{ t.displayName }}</span>
                    @if (session.has('admin')) {
                      <label class="visually-hidden" [for]="'mc-' + t.uid">{{ t.displayName }} MiniCRM azonosítója</label>
                      <input [id]="'mc-' + t.uid" class="form-control form-control-sm" style="max-width: 8rem" inputmode="numeric" placeholder="MiniCRM #" [ngModel]="draft(t)" (ngModelChange)="setDraft(t, $event)" [name]="'mc-' + t.uid" />
                      <button type="button" class="btn btn-sm btn-primary" (click)="savePairing(t)" [disabled]="busy() || draft(t) === (t.minicrmUserId ?? '')">Mentés</button>
                    } @else {
                      <span class="small ff-muted">{{ t.minicrmUserId ? '#' + t.minicrmUserId : 'nincs párosítva' }}</span>
                    }
                  </li>
                }
              </ul>
            }
          </section>
        </div>
      </div>
    </div>
  `,
})
export class MinicrmPage {
  private readonly api = inject(MinicrmSyncApi);
  private readonly staff = inject(StaffRepository);
  private readonly toast = inject(ToastService);
  private readonly travel = inject(TravelApi);
  protected readonly geo = signal<GeocodeStatusDto | null>(null);
  protected readonly session = inject(SessionService);
  protected readonly runs = toSignal(this.api.runs());
  private readonly allTechs = toSignal(this.staff.technicians());
  protected readonly techs = computed(() => {
    const l = this.allTechs();
    return l ? [...l].filter((t) => t.active).sort((a, b) => compareHu(a.displayName, b.displayName)) : undefined;
  });
  protected readonly unpaired = computed(() => {
    const last = this.runs()?.find((r) => !r.projectId);
    const ids = new Set<string>();
    for (const w of last?.warnings ?? []) {
      const m = /Párosítatlan MiniCRM felhasználó #(\d+)/.exec(w);
      if (m) ids.add('#' + m[1]);
    }
    return [...ids];
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly drafts = signal<Record<string, string>>({});
  protected oneId = '';

  constructor() {
    void this.loadGeo();
  }
  private async loadGeo() {
    try {
      this.geo.set(await this.travel.geocodeStatus());
    } catch {
      /* a kártya töltőben marad; a szinkron oldal többi része működik */
    }
  }
  runGeocode() {
    return this.run(async () => {
      const r = await this.travel.geocodeSites();
      if (r.error) throw new Error(r.error);
      this.toast.show(r.queued ? 'A címek feldolgozása elindult a háttérben (néhány perc).' : `Feldolgozva: ${r.geocoded} megtalálva, ${r.notFound} nem található, ${r.remaining} maradt.`);
      await this.loadGeo();
    });
  }
  triggerLabel(r: SyncRun) {
    return TRIGGER_LABELS[r.trigger] ?? r.trigger;
  }
  draft(t: TechnicianProfile) {
    return this.drafts()[t.uid] ?? t.minicrmUserId ?? '';
  }
  setDraft(t: TechnicianProfile, v: string) {
    this.drafts.update((m) => ({ ...m, [t.uid]: v.trim() }));
  }

  private async run(fn: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(null);
    try {
      await fn();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
  private report(r: { created: number; updated: number; cancelled: number; errors: string[]; skipped?: boolean; queued?: boolean }) {
    if (r.queued) this.toast.show('A teljes szinkron elindult a háttérben (néhány perc). Az eredmény a futások között jelenik meg.');
    else if (r.skipped) this.toast.show('Már fut egy szinkron, próbáld újra néhány perc múlva.', 'danger');
    else if (r.errors.length) this.toast.show(`Szinkron hibával zárult (${r.errors.length}). Részletek a futások között.`, 'danger');
    else this.toast.show(`Szinkron kész: ${r.created} új, ${r.updated} frissült, ${r.cancelled} visszavonva.`);
  }
  runAll() {
    return this.run(async () => this.report(await this.api.runSync()));
  }
  runOne() {
    const id = this.oneId.trim();
    if (!/^\d+$/.test(id)) {
      this.error.set('A MiniCRM munkalap azonosítója szám.');
      return;
    }
    return this.run(async () => this.report(await this.api.runSync(id)));
  }
  savePairing(t: TechnicianProfile) {
    return this.run(async () => {
      const v = this.draft(t);
      if (v && !/^\d+$/.test(v)) throw new Error('A MiniCRM felhasználó-azonosító szám.');
      await this.api.setPairing(t.uid, v || null);
      this.toast.show(v ? `${t.displayName} párosítva: MiniCRM #${v}` : `${t.displayName} párosítása törölve.`);
    });
  }
}
