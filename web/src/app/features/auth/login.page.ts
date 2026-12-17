import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SessionService } from '../../core/session.service';
import { errorText } from '../../core/errors';
import { DevMailboxApi } from '../../core/ports';

@Component({
  selector: 'ff-login-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <div class="ff-login-bg d-flex align-items-center justify-content-center p-3">
      <div class="ff-route-motif"></div>
      <div class="position-relative w-100" style="max-width: 420px">
        <div class="text-center mb-4">
          <h1 class="ff-login-brand mb-1">FieldFact</h1>
          <p class="ff-login-tagline mb-0">Right people. Right place. Right time.</p>
        </div>
        <form class="ff-card ff-auth-card" [formGroup]="form" (ngSubmit)="submit()" novalidate>
          <h2 class="h5 mb-1">Belépés munkatársaknak</h2>
          <p class="small ff-muted mb-3">Munkaszervezők, technikusok és adminisztrátorok fiókja.</p>
          @if (error()) {
            <div class="alert alert-danger py-2" role="alert">{{ error() }}</div>
          }
          <div class="mb-3">
            <label for="email" class="form-label">E-mail-cím</label>
            <input id="email" type="email" class="form-control" formControlName="email" autocomplete="username" [class.is-invalid]="touched('email')" />
            <div class="invalid-feedback">Adj meg egy érvényes e-mail-címet.</div>
          </div>
          <div class="mb-3">
            <label for="password" class="form-label">Jelszó</label>
            <input id="password" type="password" class="form-control" formControlName="password" autocomplete="current-password" [class.is-invalid]="touched('password')" />
            <div class="invalid-feedback">Add meg a jelszavad.</div>
          </div>
          <button type="submit" class="btn btn-mint w-100 ff-touch" [disabled]="busy()">
            @if (busy()) { <span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span> }
            Belépés
          </button>
        </form>
        @if (mailbox.enabled) {
          <div class="ff-card ff-auth-card mt-3 small">
            <strong>Helyi demó</strong> – a fiókok a README-ben vannak (jelszó: <code>Demo1234!</code>).
            Kiküldött levelek: <a routerLink="/fejleszto/levelek">helyi levélnézet</a>.
          </div>
        }
      </div>
    </div>
  `,
})
export class LoginPage {
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly mailbox = inject(DevMailboxApi);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  touched(name: 'email' | 'password') {
    const c = this.form.controls[name];
    return c.invalid && (c.touched || c.dirty);
  }

  async submit() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const { email, password } = this.form.getRawValue();
      await this.session.signIn(email.trim(), password);
      // várunk, amíg a szerepköröket tartalmazó token betöltődik
      for (let i = 0; i < 50 && !this.session.user(); i++) await new Promise((r) => setTimeout(r, 50));
      const back = this.route.snapshot.queryParamMap.get('vissza');
      await this.router.navigateByUrl(back && back.startsWith('/') ? back : this.session.homeRoute());
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
