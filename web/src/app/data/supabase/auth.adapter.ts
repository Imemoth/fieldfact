import { Injectable } from '@angular/core';
import { Observable, type Subscription } from 'rxjs';
import { ROLES, errorMessage, type Role, type StaffUser } from '@shared';
import { toAppError } from '../../core/errors';
import { AppError, AuthPort, type SessionUser } from '../../core/ports';
import { supabase } from './client';
import { forgetCachedTables, watchRows } from './live';
import { call } from './operations';
import { withUid } from './rows';

const ownRow = (authUserId: string) => watchRows<StaffUser>({ table: 'users', query: (q) => q.eq('auth_user_id', authUserId), map: withUid, affects: (r) => r['auth_user_id'] === authUserId });

@Injectable()
export class SupabaseAuthAdapter extends AuthPort {
  private readonly auth = supabase().auth;

  /** A belépett munkatárs. A szerepkörök a munkatárs adatbázissorából jönnek, módosításuk azonnal érvényesül. */
  authState(): Observable<SessionUser | null> {
    return new Observable((sub) => {
      let current: string | null | undefined;
      let row: Subscription | undefined;
      const { data } = this.auth.onAuthStateChange((_event, session) => {
        const id = session?.user.id ?? null;
        if (id === current) return; // pl. tokenfrissítés
        current = id;
        row?.unsubscribe();
        forgetCachedTables();
        if (!id) return sub.next(null);
        // A visszahívásban nem indítható Supabase-kérés (a kliens belső zárja miatt), ezért késleltetjük.
        setTimeout(() => {
          if (current !== id) return;
          row = ownRow(id).subscribe({
            next: ([u]) => {
              if (!u?.active) {
                sub.next(null);
                void this.signOut();
                return;
              }
              sub.next({ uid: u.uid, email: u.email, displayName: u.displayName, roles: u.roles.filter((r): r is Role => ROLES.includes(r)) });
            },
            error: () => sub.next(null),
          });
        });
      });
      return () => {
        row?.unsubscribe();
        data.subscription.unsubscribe();
      };
    });
  }

  async signIn(email: string, password: string): Promise<void> {
    const { data, error } = await this.auth.signInWithPassword({ email, password });
    if (error) throw toAppError(error);
    const own = await supabase().from('users').select('active').eq('auth_user_id', data.user.id).maybeSingle();
    if (own.error) throw toAppError(own.error);
    if (!own.data?.['active']) {
      await this.signOut();
      throw new AppError('Ez a fiók le van tiltva. Fordulj az adminisztrátorhoz.', 'USER_DISABLED');
    }
  }

  async signOut(): Promise<void> {
    await this.auth.signOut({ scope: 'local' });
  }

  async confirmPasswordSetup(token: string, newPassword: string): Promise<string> {
    const r = await call<{ email: string }>('setupPassword', { token, password: newPassword });
    if (!r?.email) throw new AppError(errorMessage('INTERNAL'), 'INTERNAL');
    return r.email;
  }
}
