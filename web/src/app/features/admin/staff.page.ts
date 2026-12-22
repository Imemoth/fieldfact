import { Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ROLES, ROLE_LABELS, EMAIL_RE, type Role, type StaffUser } from '@shared';
import { OperationsApi, StaffRepository } from '../../core/ports';
import { SessionService } from '../../core/session.service';
import { ToastService } from '../../core/toast.service';
import { errorText } from '../../core/errors';
import { UI, pageOf } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-staff-page',
  imports: [ReactiveFormsModule, FormsModule, NgTemplateOutlet, PageHeaderComponent, ...UI],
  template: `
    <div class="container-xxl ff-main ff-staff">
      <ff-page-header title="Munkatársak és hozzáférések" description="Szerepkörök, hozzáférés és meghívók. A meghívott a jelszóbeállító linken állítja be a jelszavát." />
      <ng-template #setupBox let-s>
        <div class="ff-card ff-setup-box" role="status" data-testid="setup-link">
          <h2 class="h6 mb-1">Jelszóbeállító link: {{ s.email }}</h2>
          <p class="small mb-2"><i class="bi bi-hourglass-split me-1" aria-hidden="true"></i>7 napig érvényes, és csak egyszer használható. Lejárat után kérj „Új jelszólinket”.</p>
          <p class="small ff-muted mb-2">A FieldFact nem küld levelet. Juttasd el ezt a linket a munkatársnak.</p>
          <div class="input-group input-group-sm mb-2">
            <input class="form-control" [value]="s.link" readonly aria-label="Jelszóbeállító link" />
            <button type="button" class="btn btn-outline-secondary" (click)="copyLink(s.link)"><i class="bi bi-clipboard me-1" aria-hidden="true"></i>Másolás</button>
          </div>
          <button type="button" class="btn btn-sm btn-link px-0" (click)="setup.set(null)">Bezárás</button>
        </div>
      </ng-template>
      <div class="row g-3">
        <div class="col-lg-8">
          @if (setup(); as s) {
            @if (!rowHasSetup()) { <div class="mb-3"><ng-container *ngTemplateOutlet="setupBox; context: { $implicit: s }" /></div> }
          }
          @if (users() === undefined) { <ff-loading /> }
          @else {
            <ff-pager [total]="users()!.length" [filtered]="users()!.length" [size]="pageSize" unit="munkatárs" [(page)]="page" />
            <div class="table-responsive ff-card p-0">
              <table class="table align-middle mb-0 ff-staff-table">
                <thead><tr><th>Név / e-mail</th><th>Szerepkörök</th><th>Hozzáférés</th><th></th></tr></thead>
                <tbody>
                  @for (u of paged(); track u.uid) {
                    <tr>
                      <td>
                        @if (editing() === u.uid) {
                          <input class="form-control form-control-sm mb-1" [(ngModel)]="editName" aria-label="Név" />
                          <input class="form-control form-control-sm mb-1" type="email" [(ngModel)]="editEmail" placeholder="e-mail-cím" aria-label="E-mail-cím" />
                          <button type="button" class="btn btn-sm btn-primary me-1" (click)="saveDetails(u)" [disabled]="busy()">Mentés</button>
                          <button type="button" class="btn btn-sm btn-link" (click)="editing.set(null)">Mégse</button>
                        } @else {
                          <strong>{{ u.displayName }}</strong><br /><span class="small ff-muted">{{ u.email || 'nincs e-mail-cím' }}</span>
                          <br /><button type="button" class="btn btn-sm btn-link p-0 text-nowrap" (click)="startEdit(u)">Név / e-mail szerkesztése</button>
                        }
                      </td>
                      <td><div class="ff-staff-roles">
                        @for (r of roles; track r) {
                          <div class="form-check mb-0 small">
                            <input class="form-check-input" type="checkbox" [id]="u.uid + r" [checked]="draft(u).includes(r)" (change)="toggleRole(u, r)" />
                            <label class="form-check-label" [for]="u.uid + r">{{ roleLabels[r] }}</label>
                          </div>
                        }
                        </div>
                      </td>
                      <td>
                        <div class="form-check form-switch">
                          <input class="form-check-input" type="checkbox" role="switch" [id]="'act-' + u.uid" [checked]="u.active" (change)="setActive(u, !u.active)" [disabled]="busy() || u.uid === session.user()?.uid" />
                          <label class="form-check-label small" [for]="'act-' + u.uid">{{ u.active ? 'Engedélyezve' : 'Letiltva' }}</label>
                        </div>
                      </td>
                      <td class="text-nowrap">
                        <button type="button" class="btn btn-sm btn-primary" (click)="saveRoles(u)" [disabled]="busy() || !changed(u)">Szerepkör mentése</button>
                        <button type="button" class="btn btn-sm btn-link" (click)="resend(u)" [disabled]="busy() || !u.email" [attr.title]="u.email ? null : 'Előbb adj meg e-mail-címet.'">Új jelszólink</button>
                      </td>
                    </tr>
                    @if (setup(); as s) {
                      @if (s.email === u.email) { <tr><td colspan="4" class="border-0 pt-0"><ng-container *ngTemplateOutlet="setupBox; context: { $implicit: s }" /></td></tr> }
                    }
                  }
                </tbody>
              </table>
            </div>
            <ff-pager [total]="users()!.length" [filtered]="users()!.length" [size]="pageSize" unit="munkatárs" [(page)]="page" />
          }
          @if (error()) { <div class="alert alert-danger mt-3" role="alert">{{ error() }}</div> }
        </div>
        <div class="col-lg-4">
          <form class="ff-card" [formGroup]="invite" (ngSubmit)="sendInvite()" novalidate aria-labelledby="inv-title">
            <h2 id="inv-title" class="h5">Munkatárs meghívása</h2>
            <p class="small ff-muted">A meghívott egy linket kap, amellyel beállítja a jelszavát.</p>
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
  styles: `
    /* Állandó oszlopszélességek: lapozáskor ne ugráljanak az oszlopok, a hosszú név férjen el. */
    .ff-staff { max-width: 1640px; }
    .ff-staff-table { table-layout: fixed; min-width: 800px; }
    .ff-staff-table th:nth-child(1) { width: 205px; }
    .ff-staff-table th:nth-child(3) { width: 145px; }
    .ff-staff-table th:nth-child(4) { width: 240px; }
    .ff-staff-table td:first-child { overflow-wrap: anywhere; }
    .ff-staff-roles { display: grid; grid-template-columns: repeat(auto-fit, minmax(115px, 1fr)); gap: .15rem .5rem; }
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
  protected readonly pageSize = 25;
  protected readonly page = signal(0);
  protected readonly paged = computed(() => pageOf(this.users() ?? [], this.page(), this.pageSize));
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
  protected readonly editing = signal<string | null>(null);
  protected editName = '';
  protected editEmail = '';
  startEdit(u: StaffUser) {
    this.editName = u.displayName;
    this.editEmail = u.email ?? '';
    this.editing.set(u.uid);
  }
  saveDetails(u: StaffUser) {
    const displayName = this.editName.trim();
    const email = this.editEmail.trim().toLowerCase();
    if (!displayName) return this.error.set('A név nem lehet üres.');
    if (email && !EMAIL_RE.test(email)) return this.error.set('Érvénytelen e-mail-cím.');
    return this.run(async () => {
      await this.ops.updateStaff({ uid: u.uid, displayName, ...(email && email !== (u.email ?? '') ? { email } : {}) });
      this.editing.set(null);
      this.toast.show(`${displayName} adatai mentve. Levelet a rendszer nem küldött.`);
    });
  }
  setActive(u: StaffUser, active: boolean) {
    return this.run(async () => {
      await this.ops.updateStaff({ uid: u.uid, active });
      this.toast.show(active ? `${u.displayName} hozzáférése engedélyezve.` : `${u.displayName} hozzáférése letiltva.`);
    });
  }
  /** Levélküldés nélküli üzemben (éles) a szerver a linket adja vissza: az admin juttatja el. */
  protected readonly setup = signal<{ email: string; link: string } | null>(null);
  /** A link doboza a munkatárs sora alatt jelenik meg; ha az oldalon nincs ilyen sor, a táblázat fölött. */
  protected readonly rowHasSetup = computed(() => {
    const s = this.setup();
    return !!s && this.paged().some((u) => u.email === s.email);
  });
  private afterLink(email: string, link: string | undefined, sentText: string) {
    if (link) {
      this.setup.set({ email, link });
      this.toast.show(`Jelszóbeállító link elkészült: ${email}`);
    } else {
      this.setup.set(null);
      this.toast.show(sentText);
    }
  }
  copyLink(link: string) {
    void navigator.clipboard?.writeText(link).then(
      () => this.toast.show('Link a vágólapon.'),
      () => this.error.set('A másolás nem sikerült, jelöld ki a linket kézzel.'),
    );
  }
  resend(u: StaffUser) {
    return this.run(async () => {
      const r = await this.ops.resendInvite(u.uid);
      this.afterLink(u.email, r.setupLink, `Jelszóbeállító link elküldve: ${u.email}`);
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
      const email = v.email.trim().toLowerCase();
      const r = await this.ops.inviteStaff({ email, displayName: v.displayName.trim(), roles: this.inviteRoles() });
      this.invite.reset();
      this.afterLink(email, r.setupLink, `Meghívó elküldve: ${v.email}`);
    });
  }
}
