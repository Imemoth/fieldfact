import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SessionService } from '../../core/session.service';

@Component({
  selector: 'ff-no-access-page',
  imports: [RouterLink],
  template: `
    <div class="container ff-main" style="max-width: 640px">
      <div class="ff-card ff-state-card text-center">
        <span class="ff-state-icon" aria-hidden="true"><i class="bi bi-shield-lock"></i></span>
        <h1 class="ff-page-title fs-4 mb-2">Nincs jogosultságod ehhez az oldalhoz</h1>
        <p class="ff-muted">Az oldal nem létezik, vagy a szerepköröd nem engedi a megtekintését. Ha szerinted ez hiba, fordulj az adminisztrátorhoz.</p>
        <a class="btn btn-mint" [routerLink]="session.user() ? session.homeRoute() : '/belepes'">Vissza a kezdőlapra</a>
      </div>
    </div>
  `,
})
export class NoAccessPage {
  protected readonly session = inject(SessionService);
}
