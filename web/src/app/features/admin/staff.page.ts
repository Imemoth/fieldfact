import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ROLES, ROLE_LABELS, EMAIL_RE, type Role, type StaffUser } from '@shared';
import { OperationsApi, StaffRepository } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-staff-page',
  imports: [ReactiveFormsModule, FormsModule, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header title="Munkatársak és hozzáférések" description="Szerepkörök, hozzáférés és meghívók. A meghívott a levélben kapott linken állítja be a jelszavát." />
      <div class="row g-3">
        <div class="col-lg-8">
          @if (users() === undefined) { <ff-loading /> }
          @else {
            <div class="table-responsive ff-card p-0">
              <table class="table align-middle mb-0">
                <thead><tr><th>Név / e-mail</th><th>Szerepkörök</th><th>Hozzáférés</th><th></th></tr></thead>
                <tbody>
                  @for (u of users(); track u.uid) {
                    <tr>
                      <td><strong>{{ u.displayName }}</strong><br /><span class="small ff-muted">{{ u.email }}</span></td>
                      <td>
                        @for (r of roles; track r) {
                          <div class="form-check form-check-inline small">
                            <input class="form-check-input" type="checkbox" [id]="u.uid + r" [checked]="draft(u).includes(r)" (change)="toggleRole(u, r)" />
                            <label class="form-check-label" [for]="u.uid + r">{{ roleLabels[r] }}</label>
                          </div>
                        }
                      </td>
                      <td>
                        <div class="form-check form-switch">
                          <input class="form-check-input" type="checkbox" role="switch" [id]="'act-' + u.uid" [checked]="u.active" (change)="setActive(u, !u.active)" [disabled]="busy() || u.uid === session.user()?.uid" />
                          <label class="form-check-label small" [for]="'act-' + u.uid">{{ u.active ? 'Engedélyezve' : 'Letiltva' }}</label>
                        </div>
                      </td>
                      <td class="text-nowrap">
                        <button type="button" class="btn btn-sm btn-primary" (click)="saveRoles(u)" [disabled]="busy() || !changed(u)">Szerepkör mentése</button>
                        <button type="button" class="btn btn-sm btn-link" (click)="resend(u)" [disabled]="busy()">Új jelszólink</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (error()) { <div class="alert alert-danger mt-3" role="alert">{{ error() }}</div> }
        </div>
        <div class="col-lg-4">
          <form class="ff-card" [formGroup]="invite" (ngSubmit)="sendInvite()" novalidate aria-labelledby="inv-title">
            <h2 id="inv-title" class="h5">Munkatárs meghívása</h2>
            <p class="small ff-muted">A meghívott e-mailben kap egy linket, amellyel beállítja a jelszavát.</p>
            <div class="mb-2"><label class="form-label" for="i-name">Név *</label><input id="i-name" class="form-control" formControlName="displayName" /></div>
            <div class="mb-2"><label class="form-label" for="i-email">E-mail *</label><input id="i-email" type="email" class="form-control" formControlName="email" [class.is-invalid]="invite.controls.email.touched && invite.controls.email.invalid" /><div class="invalid-feedback">Érvényes e-mail-cím kell.</div></div>
            <fieldset class="mb-3">
              <legend class="form-label fs-6">Szerepkörök *</legend>
              @for (r of roles; track r) {
                <div class="form-check"><input class="form-check-input" type="checkbox" [id]="'inv-' + r" [checked]="inviteRoles().includes(r)" (change)="toggleInviteRole(r)" /><label class="form-check-label" [for]="'inv-' + r">{{ roleLabels[r] }}</label></div>
              }
            </fieldset>
            <button class="btn btn-mint w-100" [disabled]="busy()">Meghívó küldése</button>
          </form>
        </div>
      </div>
    </div>
  `,
})
export class StaffPage {
  private readonly staff = inject(StaffRepository);
  private readonly ops = inject(OperationsApi);
  private readonly toast = inject(ToastService);
  protected readonly session = inject(SessionService);
  protected readonly roles = ROLES;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly users = toSignal(this.staff.users());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly drafts = signal<Record<string, Role[]>>({});
  protected readonly inviteRoles = signal<Role[]>(['technician']);
  protected readonly invite = inject(FormBuilder).nonNullable.group({ displayName: ['', Validators.required], email: ['', [Validators.required, Validators.pattern(EMAIL_RE)]] });

  draft(u: StaffUser): Role[] {
    return this.drafts()[u.uid] ?? u.roles;
  }
  changed(u: StaffUser) {
    const d = this.drafts()[u.uid];
    return !!d && [...d].sort().join() !== [...u.roles].sort().join();
  }
  toggleRole(u: StaffUser, r: Role) {
    const cur = this.draft(u);
    this.drafts.update((m) => ({ ...m, [u.uid]: cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r] }));
  }
  toggleInviteRole(r: Role) {
    this.inviteRoles.update((l) => (l.includes(r) ? l.filter((x) => x !== r) : [...l, r]));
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
  saveRoles(u: StaffUser) {
    return this.run(async () => {
      await this.ops.updateStaff({ uid: u.uid, roles: this.draft(u) });
      this.drafts.update((m) => {
        const rest = { ...m };
        delete rest[u.uid];
        return rest;
      });
      this.toast.show(`${u.displayName} szerepkörei mentve.`);
    });
  }
  setActive(u: StaffUser, active: boolean) {
    return this.run(async () => {
      await this.ops.updateStaff({ uid: u.uid, active });
      this.toast.show(active ? `${u.displayName} hozzáférése engedélyezve.` : `${u.displayName} hozzáférése letiltva.`);
    });
  }
  resend(u: StaffUser) {
    return this.run(async () => {
      await this.ops.resendInvite(u.uid);
      this.toast.show(`Jelszóbeállító link elküldve: ${u.email}`);
    });
  }
  sendInvite() {
    this.invite.markAllAsTouched();
    if (this.invite.invalid) return;
    if (!this.inviteRoles().length) {
      this.error.set('Válassz legalább egy szerepkört.');
      return;
    }
    return this.run(async () => {
      const v = this.invite.getRawValue();
      await this.ops.inviteStaff({ email: v.email.trim().toLowerCase(), displayName: v.displayName.trim(), roles: this.inviteRoles() });
      this.invite.reset();
      this.toast.show(`Meghívó elküldve: ${v.email}`);
    });
  }
}
