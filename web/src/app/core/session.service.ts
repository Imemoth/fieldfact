import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { homeRouteFor, type Role } from '@shared';
import { AuthPort, type SessionUser } from './ports';

@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly auth = inject(AuthPort);
  private readonly router = inject(Router);
  readonly user = signal<SessionUser | null>(null);
  readonly ready = signal(false);
  readonly roles = computed<Role[]>(() => this.user()?.roles ?? []);
  readonly homeRoute = computed(() => homeRouteFor(this.roles()));
  private readyPromise: Promise<void>;

  constructor() {
    let resolve!: () => void;
    this.readyPromise = new Promise((r) => (resolve = r));
    this.auth.authState().subscribe((u) => {
      this.user.set(u);
      if (!this.ready()) {
        this.ready.set(true);
        resolve();
      }
    });
  }

  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  has(...roles: Role[]): boolean {
    return roles.some((r) => this.roles().includes(r));
  }

  async signIn(email: string, password: string) {
    await this.auth.signIn(email, password);
  }

  async signOut() {
    await this.auth.signOut();
    await this.router.navigateByUrl('/belepes');
  }
}
