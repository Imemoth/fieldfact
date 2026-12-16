import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import type { Role } from '@shared';
import { SessionService } from './session.service';

/** Bejelentkezés + szerepkör ellenőrzése. A tényleges adatvédelem a Rules/Functions rétegben van. */
export function requireRoles(...roles: Role[]): CanActivateFn {
  return async (_route, state) => {
    const session = inject(SessionService);
    const router = inject(Router);
    await session.whenReady();
    if (!session.user()) return router.createUrlTree(['/belepes'], { queryParams: { vissza: state.url } });
    if (roles.length && !session.has(...roles)) return router.createUrlTree(['/nincs-jogosultsag']);
    return true;
  };
}

export const redirectHome: CanActivateFn = async () => {
  const session = inject(SessionService);
  const router = inject(Router);
  await session.whenReady();
  return router.createUrlTree([session.user() ? session.homeRoute() : '/belepes']);
};
