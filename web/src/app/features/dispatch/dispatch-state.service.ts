import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { localDateOf, type LocalDate } from '@shared';
import { SessionService } from '../../core/session.service';

export type Selection = { kind: 'visit'; id: string } | { kind: 'job'; id: string } | null;

/**
 * A munkaszervezői naptár munkamenet-állapota (V1.1 PLAN 3.): dátum, nézet, szűrők, kijelölés, görgetés.
 * Root szintű, hogy a munkalapról visszatérve megmaradjon; NEM preferencia, nem kerül tárolóba.
 * Kijelentkezéskor és felhasználóváltáskor alapállapotba áll.
 */
@Injectable({ providedIn: 'root' })
export class DispatchStateService {
  private readonly session = inject(SessionService);

  readonly mode = signal<'day' | 'week'>('day');
  readonly date = signal<LocalDate>(localDateOf(Date.now()));
  readonly techFilter = signal('');
  readonly areaFilter = signal('');
  readonly selection = signal<Selection>(null);
  readonly scroll = signal<{ left: number; top: number }>({ left: -1, top: -1 });

  constructor() {
    let lastUid: string | null | undefined;
    effect(() => {
      const uid = this.session.user()?.uid ?? null;
      untracked(() => {
        if (lastUid !== undefined && uid !== lastUid) this.reset();
        lastUid = uid;
      });
    });
  }

  reset(): void {
    this.mode.set('day');
    this.date.set(localDateOf(Date.now()));
    this.techFilter.set('');
    this.areaFilter.set('');
    this.selection.set(null);
    this.scroll.set({ left: -1, top: -1 });
  }
}
