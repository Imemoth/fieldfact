import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { AuthPort, type SessionUser } from './ports';
import { requireRoles } from './guards';

class FakeAuth extends AuthPort {
  readonly state = new BehaviorSubject<SessionUser | null>(null);
  authState() { return this.state.asObservable(); }
  async signIn() {}
  async signOut() {}
  async confirmPasswordSetup() { return ''; }
}

function setup(user: SessionUser | null) {
  const auth = new FakeAuth();
  auth.state.next(user);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthPort, useValue: auth }] });
  return TestBed.inject(Router);
}

const run = (roles: Parameters<typeof requireRoles>, url = '/munkalapok') =>
  TestBed.runInInjectionContext(() =>
    requireRoles(...roles)({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
  ) as Promise<boolean | UrlTree>;

const tech: SessionUser = { uid: 'u1', email: 't@x.test', displayName: 'T', roles: ['technician'] };

describe('requireRoles guard', () => {
  it('bejelentkezés nélkül a belépésre irányít, visszatérési címmel', async () => {
    const router = setup(null);
    const res = await run(['dispatcher']);
    expect(router.serializeUrl(res as UrlTree)).toBe('/belepes?vissza=%2Fmunkalapok');
  });

  it('hiányzó szerepkörnél a "nincs jogosultság" oldalra irányít', async () => {
    const router = setup(tech);
    const res = await run(['dispatcher', 'admin']);
    expect(router.serializeUrl(res as UrlTree)).toBe('/nincs-jogosultsag');
  });

  it('megfelelő szerepkörrel átenged', async () => {
    setup({ ...tech, roles: ['dispatcher', 'technician'] });
    expect(await run(['dispatcher'])).toBe(true);
  });
});
