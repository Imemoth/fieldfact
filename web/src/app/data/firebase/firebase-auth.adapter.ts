import { Injectable } from '@angular/core';
import { confirmPasswordReset, onIdTokenChanged, signInWithEmailAndPassword, signOut, verifyPasswordResetCode } from 'firebase/auth';
import { Observable } from 'rxjs';
import { ROLES, type Role } from '@shared';
import { AuthPort, type SessionUser } from '../../core/ports';
import { firebase } from './firebase-app';

@Injectable()
export class FirebaseAuthAdapter extends AuthPort {
  private readonly fb = firebase();

  authState(): Observable<SessionUser | null> {
    return new Observable((sub) =>
      onIdTokenChanged(this.fb.auth, async (u) => {
        if (!u) return sub.next(null);
        const token = await u.getIdTokenResult();
        const raw = token.claims['roles'];
        const roles = (Array.isArray(raw) ? raw : []).filter((r): r is Role => ROLES.includes(r as Role));
        sub.next({ uid: u.uid, email: u.email ?? '', displayName: u.displayName ?? u.email ?? '', roles });
      }),
    );
  }

  async signIn(email: string, password: string): Promise<void> {
    await signInWithEmailAndPassword(this.fb.auth, email, password);
  }

  async signOut(): Promise<void> {
    await signOut(this.fb.auth);
  }

  async confirmPasswordSetup(oobCode: string, newPassword: string): Promise<string> {
    const email = await verifyPasswordResetCode(this.fb.auth, oobCode);
    await confirmPasswordReset(this.fb.auth, oobCode, newPassword);
    return email;
  }
}
