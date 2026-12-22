import { Component, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, of, switchMap } from 'rxjs';
import { VISIT_OUTCOME_LABELS, type Visit } from '@shared';
import { OperationsApi, VisitRepository } from '../../core/ports';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI, downloadBlob } from '../../ui/ui';

/** Technikus mobil munkalap: megkezdés, rögzítés, lezárás (R-14). */
@Component({
  selector: 'ff-visit-page',
  imports: [ReactiveFormsModule, RouterLink, ...UI],
  template: `
    <div class="container ff-main ff-field" style="max-width: 640px">
      <a routerLink="/feladataim" class="ff-back-link">‹ Feladataim</a>
      @if (denied()) { <ff-error text="Ez a kiszállás nem érhető el számodra." /> }
      @else if (visit() === undefined) { <ff-loading /> }
      @else if (visit() === null) { <ff-empty text="Ez a kiszállás nem található, vagy nem érhető el számodra." /> }
      @else {
        @let v = visit()!;
        <header class="ff-visit-head">
          <div class="d-flex justify-content-between align-items-center gap-2">
            <h1 class="ff-page-title">{{ v.workOrderNumber }}</h1><ff-status [status]="v.status" kind="visit" />
          </div>
          <p class="ff-visit-time mb-0">{{ v.start | huTime }}–{{ v.end | huTime }} <span class="ff-visit-date">{{ v.start | huDate }}</span></p>
          <p class="ff-muted mb-0">{{ v.snapshot.serviceName }} · {{ v.snapshot.durationMinutes }} perc</p>
        </header>

        <section class="ff-card mb-3" aria-labelledby="v-site">
          <h2 id="v-site" class="ff-group-title"><i class="bi bi-geo-alt" aria-hidden="true"></i>Helyszín</h2>
          <div class="fw-semibold fs-5">{{ v.snapshot.siteName }}</div>
          <div>{{ v.snapshot.siteAddress }}</div>
          <ff-map-link [address]="v.snapshot.siteAddress" [navigate]="true" />
          @if (v.snapshot.accessNotes) { <div class="ff-callout mt-2"><strong>Bejutás:</strong> {{ v.snapshot.accessNotes }}</div> }
        </section>
        <section class="ff-card mb-3" aria-labelledby="v-contact">
          <h2 id="v-contact" class="ff-group-title"><i class="bi bi-person" aria-hidden="true"></i>Kapcsolattartó</h2>
          <div class="fw-semibold">{{ v.snapshot.contactName }}</div>
          @if (v.snapshot.contactPhone) {
            <a class="btn btn-ff ff-touch w-100 mt-2" [href]="'tel:' + v.snapshot.contactPhone.replaceAll(' ', '')"><i class="bi bi-telephone me-2" aria-hidden="true"></i>Hívás: {{ v.snapshot.contactPhone }}</a>
          } @else { <div class="small ff-muted">Nincs megadott telefonszám.</div> }
        </section>
        <section class="ff-card mb-3" aria-labelledby="v-task">
          <h2 id="v-task" class="ff-group-title"><i class="bi bi-tools" aria-hidden="true"></i>Feladat</h2>
          <div class="fw-semibold">{{ v.snapshot.serviceName }} ({{ v.snapshot.durationMinutes }} perc)</div>
          <div class="ff-pre"><ff-linked-text [text]="v.snapshot.description" /></div>
          @if (v.previousVisits.length) {
            <h3 class="h6 mt-3">Korábbi kiszállások</h3>
            @for (p of v.previousVisits; track $index) {
              <div class="small border-top py-1"><strong>{{ p.date | huDate }}</strong> · {{ p.technicianName }}: {{ p.workDone }}</div>
            }
          }
        </section>

        @if (error()) { <div class="alert alert-danger" role="alert">{{ error() }}</div> }

        @if (v.status === 'scheduled') {
          <div class="ff-sticky-actions">
            <button type="button" class="btn btn-mint w-100 ff-touch" (click)="start()" [disabled]="busy()">
              @if (busy()) { <span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span> } Munka megkezdése
            </button>
          </div>
        }

        @if (v.status === 'in_progress') {
          <form class="ff-card mb-3" [formGroup]="form" (ngSubmit)="complete()" novalidate aria-labelledby="ws-title">
            <h2 id="ws-title" class="h5">Munkalap</h2>
            <p class="small ff-muted">Megkezdve: {{ v.startedAt | huDateTime }}</p>
            <div class="mb-3">
              <label class="form-label" for="workDone">Elvégzett munka *</label>
              <textarea id="workDone" class="form-control" rows="4" formControlName="workDone" aria-describedby="workDone-hint" [class.is-invalid]="form.controls.workDone.touched && form.controls.workDone.invalid"></textarea>
              <div class="invalid-feedback">Írd le az elvégzett munkát.</div>
              <div id="workDone-hint" class="form-text"><span class="badge ff-badge-public">Ügyfélnek látható</span> A PDF-en és a lezáró levélben szerepel.</div>
            </div>
            <div class="mb-3 ff-note ff-note-public">
              <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
                <label class="form-label mb-0" for="customerNote">Megjegyzés az ügyfélnek</label>
                <span class="badge ff-badge-public" id="customerNote-badge">Ügyfélnek látható</span>
              </div>
              <textarea id="customerNote" class="form-control" rows="2" formControlName="customerNote" aria-describedby="customerNote-badge customerNote-hint"></textarea>
              <div id="customerNote-hint" class="form-text">Megjelenik az ügyfélnek küldött PDF-en.</div>
            </div>
            <div class="mb-3 ff-note ff-note-internal">
              <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
                <label class="form-label mb-0" for="internalNote">Belső megjegyzés</label>
                <span class="badge ff-badge-internal" id="internalNote-badge">Belső, nem kerül az ügyfélhez</span>
              </div>
              <textarea id="internalNote" class="form-control" rows="2" formControlName="internalNote" aria-describedby="internalNote-badge internalNote-hint"></textarea>
              <div id="internalNote-hint" class="form-text">Csak a munkaszervező látja; az ügyfél példányára nem kerül.</div>
            </div>
            <fieldset class="mb-3">
              <legend class="form-label fs-6">Eredmény *</legend>
              <div class="form-check ff-touch d-flex align-items-center gap-2"><input class="form-check-input" type="radio" id="o-done" value="done" formControlName="outcome" /><label class="form-check-label" for="o-done">{{ labels.done }} – a munkalap lezárható</label></div>
              <div class="form-check ff-touch d-flex align-items-center gap-2"><input class="form-check-input" type="radio" id="o-follow" value="followup_required" formControlName="outcome" /><label class="form-check-label" for="o-follow">{{ labels.followup_required }}</label></div>
            </fieldset>
            @if (form.controls.outcome.value === 'followup_required') {
              <div class="mb-3">
                <label class="form-label" for="followupReason">A további kiszállás oka *</label>
                <textarea id="followupReason" class="form-control" rows="2" formControlName="followupReason" [class.is-invalid]="followupMissing()" aria-describedby="followupReason-hint"></textarea>
                <div class="invalid-feedback">Add meg, miért kell újra kimenni.</div>
                <div id="followupReason-hint" class="form-text">A munkalap visszakerül az ütemezésre várók közé; a munkaszervező új időpontot egyeztet.</div>
              </div>
            }
            <div class="ff-sticky-actions">
              <button type="submit" class="btn btn-mint w-100 ff-touch" [disabled]="busy()" data-testid="close-visit">
                @if (busy()) { <span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span> }
                {{ form.controls.outcome.value === 'followup_required' ? 'Kiszállás befejezése és újraütemezés kérése' : 'Munkalap lezárása' }}
              </button>
            </div>
          </form>
        }

        @if (v.status === 'completed') {
          <section class="ff-card mb-3" aria-labelledby="v-result">
            <h2 id="v-result" class="visually-hidden">Eredmény</h2>
            @if (v.outcome === 'done') {
              <div class="alert alert-success" role="status" data-testid="visit-result"><strong>A munkalap lezárva.</strong> Befejezve: {{ v.finishedAt | huDateTime }}. Az ügyfél e-mailben megkapta az ügyfélpéldányt.</div>
            } @else {
              <div class="alert alert-info" role="status" data-testid="visit-result"><strong>A kiszállás befejeződött, a munkalap újra ütemezésre vár.</strong> Befejezve: {{ v.finishedAt | huDateTime }}. A munkaszervező új időpontot egyeztet.</div>
              @if (v.followupReason) { <p class="mb-2"><strong>A további kiszállás oka:</strong> {{ v.followupReason }}</p> }
            }
            <p class="mb-1"><strong>Eredmény:</strong> {{ v.outcome ? labels[v.outcome] : '–' }}</p>
            <p class="mb-1"><strong>Elvégzett munka:</strong> {{ v.workDone }}</p>
            @if (v.customerNote) { <p class="mb-1"><span class="badge ff-badge-public me-1">Ügyfélnek látható</span>{{ v.customerNote }}</p> }
            @if (v.internalNote) { <p class="mb-1"><span class="badge ff-badge-internal me-1">Belső</span>{{ v.internalNote }}</p> }
            @if (v.outcome === 'done') {
              <button type="button" class="btn btn-mint ff-touch w-100 mt-2" (click)="pdf()" [disabled]="busy()"><i class="bi bi-file-earmark-pdf me-2" aria-hidden="true"></i>Munkalap PDF letöltése (ügyfélpéldány)</button>
            }
            <a routerLink="/feladataim" class="btn btn-ff ff-touch w-100 mt-2">Vissza a feladataimhoz</a>
          </section>
        }
      }
    </div>
  `,
})
export class VisitPage {
  id = input.required<string>();
  private readonly repo = inject(VisitRepository);
  private readonly ops = inject(OperationsApi);
  private readonly toast = inject(ToastService);
  protected readonly labels = VISIT_OUTCOME_LABELS;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly denied = signal(false);
  protected readonly visit = toSignal<Visit | null | undefined>(
    toObservable(this.id).pipe(
      switchMap((id) =>
        this.repo.visit(id).pipe(
          catchError(() => {
            this.denied.set(true);
            return of(null);
          }),
        ),
      ),
    ),
  );
  protected readonly form = inject(FormBuilder).nonNullable.group({
    workDone: ['', Validators.required],
    customerNote: [''],
    internalNote: [''],
    outcome: ['done' as 'done' | 'followup_required', Validators.required],
    followupReason: [''],
  });
  private submitted = signal(false);
  protected followupMissing = () => this.submitted() && this.form.controls.outcome.value === 'followup_required' && !this.form.controls.followupReason.value.trim();

  async start() {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.ops.startVisit(this.id());
      this.toast.show('Munka megkezdve.');
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  async complete() {
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (this.form.invalid || this.followupMissing()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const v = this.form.getRawValue();
      const r = await this.ops.completeVisit({ visitId: this.id(), workDone: v.workDone.trim(), customerNote: v.customerNote.trim(), internalNote: v.internalNote.trim(), outcome: v.outcome, followupReason: v.followupReason.trim() || undefined });
      // A részletes eredményt az oldal mutatja (data-testid="visit-result"); a toast csak nyugtáz.
      this.toast.show(r.workOrderStatus === 'completed' ? 'Mentve, az ügyfél e-mailt kap.' : 'Mentve.');
      window.scrollTo({ top: 0 });
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  async pdf() {
    this.busy.set(true);
    try {
      const r = await this.ops.workOrderPdf(this.visit()!.workOrderId, 'customer');
      downloadBlob(r.blob, r.filename);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
