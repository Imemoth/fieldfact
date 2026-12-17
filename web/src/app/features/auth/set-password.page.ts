import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators, type ValidationErrors } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthPort } from '../../core/ports';
import { errorText } from '../../core/errors';

const same = (g: AbstractControl): ValidationErrors | null => (g.get('password')?.value === g.get('confirm')?.value ? null : { mismatch: true });

@Component({
  selector: 'ff-set-password-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <div class="ff-login-bg d-flex align-items-center justify-content-center p-3">
      <div class="ff-route-motif"></div>
      <div class="position-relative w-100" style="max-width: 440px">
        <div class="text-center mb-4">
          <h1 class="ff-login-brand mb-1">FieldFact</h1>
          <p class="ff-login-tagline mb-0">Fiók aktiválása</p>
        </div>
        <div class="ff-card ff-auth-card">
          <h2 class="h5 mb-1">Jelszó beállítása</h2>
          <p class="small ff-muted mb-3">A meghívó linkjével állítsd be a jelszavad, utána beléphetsz.</p>
          @if (done()) {
            <div class="alert alert-success" role="status">A jelszó beállítva ({{ done() }}). Most már beléphetsz.</div>
            <a routerLink="/belepes" class="btn btn-mint w-100 ff-touch">Tovább a belépéshez</a>
          } @else if (!oobCode) {
            <div class="alert alert-danger" role="alert">A link hiányos. Kérj új meghívót az adminisztrátortól.</div>
          } @else {
            @if (error()) { <div class="alert alert-danger py-2" role="alert">{{ error() }}</div> }
            <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
              <div class="mb-3">
                <label class="form-label" for="pw">Új jelszó (legalább 8 karakter)</label>
                <input id="pw" type="password" class="form-control" formControlName="password" autocomplete="new-password" [class.is-invalid]="form.controls.password.touched && form.controls.password.invalid" />
                <div class="invalid-feedback">Legalább 8 karakter.</div>
              </div>
              <div class="mb-3">
                <label class="form-label" for="pw2">Jelszó újra</label>
                <input id="pw2" type="password" class="form-control" formControlName="confirm" autocomplete="new-password" [class.is-invalid]="form.controls.confirm.touched && form.hasError('mismatch')" />
                <div class="invalid-feedback">A két jelszó nem egyezik.</div>
              </div>
              <button class="btn btn-mint w-100 ff-touch" [disabled]="busy()">Jelszó mentése</button>
            </form>
          }
        </div>
      </div>
    </div>
  `,
})
export class SetPasswordPage {
  private readonly auth = inject(AuthPort);
  protected readonly oobCode = inject(ActivatedRoute).snapshot.queryParamMap.get('oobCode');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly done = signal<string | null>(null);
  protected readonly form = inject(FormBuilder).nonNullable.group(
    { password: ['', [Validators.required, Validators.minLength(8)]], confirm: ['', Validators.required] },
    { validators: same },
  );

  async submit() {
    this.form.markAllAsTouched();
    if (this.form.invalid || !this.oobCode) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.done.set(await this.auth.confirmPasswordSetup(this.oobCode, this.form.getRawValue().password));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
