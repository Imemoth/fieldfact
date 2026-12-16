import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SessionService } from '../../core/session.service';

@Component({
  selector: 'ff-no-access-page',
  imports: [RouterLink],
  template: `
    <div class="container ff-main" style="max-width: 640px">
      <div class="ff-card text-center py-5">
        <h1 class="h4">Nincs jogosultságod ehhez az oldalhoz</h1>
        <p class="ff-muted">Az oldal nem létezik, vagy a szerepköröd nem engedi a megtekintését.</p>
        <a class="btn btn-primary" [routerLink]="session.user() ? session.homeRoute() : '/belepes'">Vissza a kezdőlapra</a>
      </div>
    </div>
  `,
})
export class NoAccessPage {
  protected readonly session = inject(SessionService);
}
