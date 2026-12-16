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
    <div class="container ff-main" style="max-width: 640px">
      <a routerLink="/feladataim" class="small">‹ Feladataim</a>
      @if (denied()) { <ff-error text="Ez a kiszállás nem érhető el számodra." /> }
      @else if (visit() === undefined) { <ff-loading /> }
      @else if (visit() === null) { <ff-empty text="A kiszállás nem található." /> }
      @else {
        @let v = visit()!;
        <div class="d-flex justify-content-between align-items-center mt-2">
          <h1 class="h4 mb-0">{{ v.workOrderNumber }}</h1><ff-status [status]="v.status" kind="visit" />
        </div>
        <p class="fs-5 fw-semibold mb-1">{{ v.start | huTime }}–{{ v.end | huTime }} <span class="fs-6 fw-normal ff-muted">{{ v.start | huDate }}</span></p>

        <section class="ff-card mb-3">
          <h2 class="h6 text-uppercase ff-muted">Helyszín</h2>
          <div class="fw-semibold">{{ v.snapshot.siteName }}</div>
          <div>{{ v.snapshot.siteAddress }}</div>
          @if (v.snapshot.accessNotes) { <div class="alert alert-info py-2 mt-2 mb-0 small"><strong>Bejutás:</strong> {{ v.snapshot.accessNotes }}</div> }
        </section>
        <section class="ff-card mb-3">
          <h2 class="h6 text-uppercase ff-muted">Kapcsolattartó</h2>
          <div class="fw-semibold">{{ v.snapshot.contactName }}</div>
          @if (v.snapshot.contactPhone) { <a class="btn btn-outline-primary btn-sm mt-1" [href]="'tel:' + v.snapshot.contactPhone.replaceAll(' ', '')">Hívás: {{ v.snapshot.contactPhone }}</a> }
        </section>
        <section class="ff-card mb-3">
          <h2 class="h6 text-uppercase ff-muted">Feladat</h2>
          <div class="fw-semibold">{{ v.snapshot.serviceName }} ({{ v.snapshot.durationMinutes }} perc)</div>
          <div style="white-space: pre-line">{{ v.snapshot.description || '–' }}</div>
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
              @if (busy()) { <span class="spinner-border spinner-border-sm me-2"></span> } Munka megkezdése
            </button>
          </div>
        }

        @if (v.status === 'in_progress') {
          <form class="ff-card mb-3" [formGroup]="form" (ngSubmit)="complete()" novalidate aria-labelledby="ws-title">
            <h2 id="ws-title" class="h5">Munkalap</h2>
            <p class="small ff-muted">Megkezdve: {{ v.startedAt | huDateTime }}</p>
            <div class="mb-3">
              <label class="form-label" for="workDone">Elvégzett munka *</label>
              <textarea id="workDone" class="form-control" rows="4" formControlName="workDone" [class.is-invalid]="form.controls.workDone.touched && form.controls.workDone.invalid"></textarea>
              <div class="invalid-feedback">Írd le az elvégzett munkát.</div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="customerNote">Megjegyzés az ügyfélnek</label>
              <textarea id="customerNote" class="form-control" rows="2" formControlName="customerNote"></textarea>
              <div class="form-text">Megjelenik az ügyfélnek küldött PDF-en.</div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="internalNote">Belső megjegyzés</label>
              <textarea id="internalNote" class="form-control" rows="2" formControlName="internalNote"></textarea>
              <div class="form-text">Nem kerül az ügyfél példányára.</div>
            </div>
            <fieldset class="mb-3">
              <legend class="form-label fs-6">Eredmény *</legend>
              <div class="form-check ff-touch d-flex align-items-center gap-2"><input class="form-check-input" type="radio" id="o-done" value="done" formControlName="outcome" /><label class="form-check-label" for="o-done">{{ labels.done }} – a munkalap lezárható</label></div>
              <div class="form-check ff-touch d-flex align-items-center gap-2"><input class="form-check-input" type="radio" id="o-follow" value="followup_required" formControlName="outcome" /><label class="form-check-label" for="o-follow">{{ labels.followup_required }}</label></div>
            </fieldset>
            @if (form.controls.outcome.value === 'followup_required') {
              <div class="mb-3">
                <label class="form-label" for="followupReason">A további kiszállás oka *</label>
                <textarea id="followupReason" class="form-control" rows="2" formControlName="followupReason" [class.is-invalid]="followupMissing()"></textarea>
                <div class="invalid-feedback">Add meg, miért kell újra kimenni.</div>
              </div>
            }
            <div class="ff-sticky-actions">
              <button type="submit" class="btn btn-mint w-100 ff-touch" [disabled]="busy()">
                @if (busy()) { <span class="spinner-border spinner-border-sm me-2"></span> } Befejezés és lezárás
              </button>
            </div>
          </form>
        }

        @if (v.status === 'completed') {
          <section class="ff-card mb-3">
            <div class="alert alert-success" role="status">A kiszállás lezárva ({{ v.finishedAt | huDateTime }}). Eredmény: {{ v.outcome ? labels[v.outcome] : '–' }}.</div>
            <p class="mb-1"><strong>Elvégzett munka:</strong> {{ v.workDone }}</p>
            @if (v.customerNote) { <p class="mb-1"><strong>Ügyfélnek:</strong> {{ v.customerNote }}</p> }
            @if (v.internalNote) { <p class="mb-1"><strong>Belső:</strong> {{ v.internalNote }}</p> }
            @if (v.outcome === 'done') {
              <button type="button" class="btn btn-outline-primary ff-touch w-100 mt-2" (click)="pdf()" [disabled]="busy()">Munkalap PDF letöltése</button>
            }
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
      this.toast.show(r.workOrderStatus === 'completed' ? 'Munkalap lezárva, az ügyfél megkapta a PDF-et.' : 'Kiszállás befejezve, a munkalap újra ütemezésre vár.');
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
