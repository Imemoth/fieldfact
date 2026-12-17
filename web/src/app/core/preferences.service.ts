import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { DEFAULT_PREFERENCES, PreferencesStore, sanitizePreferences, type Preferences } from './preferences';
import { SessionService } from './session.service';

/**
 * A bejelentkezett munkatárs megjelenési beállításai (téma, időtengely, sűrűség, panelek).
 * Kijelentkezve és betöltés előtt az alapérték érvényes, így másik fiók értéke nem villanhat fel.
 */
@Injectable({ providedIn: 'root' })
export class PreferencesService {
  private readonly session = inject(SessionService);
  private readonly store = inject(PreferencesStore);
  private readonly doc = inject(DOCUMENT);

  /** Felhasználónként betöltött érték; kulcs: uid. */
  private readonly loaded = signal<{ uid: string; prefs: Preferences } | null>(null);
  readonly storageOk = signal(true);

  /** Az OS színsémája (élőben követve, a „Rendszer” beállításhoz). */
  readonly systemDark = signal(this.mediaQuery()?.matches ?? true);

  /** Az aktuális felhasználó beállításai – szinkron számítva a felhasználó signalból. */
  readonly prefs = computed<Preferences>(() => {
    const uid = this.session.user()?.uid;
    if (!uid) return DEFAULT_PREFERENCES;
    const l = this.loaded();
    if (l && l.uid === uid) return l.prefs;
    return sanitizePreferences(this.store.load(uid));
  });

  readonly resolvedTheme = computed<'dark' | 'light'>(() => {
    const t = this.prefs().theme;
    return t === 'system' ? (this.systemDark() ? 'dark' : 'light') : t;
  });

  constructor() {
    const mq = this.mediaQuery();
    mq?.addEventListener?.('change', (e) => this.systemDark.set(e.matches));
    // A téma a dokumentum gyökerén (Bootstrap color mode + saját tokenek).
    effect(() => {
      const theme = this.resolvedTheme();
      const root = this.doc.documentElement;
      root.setAttribute('data-bs-theme', theme);
      root.style.colorScheme = theme;
      this.doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0C151C' : '#102B30');
    });
  }

  update(patch: Partial<Preferences>): void {
    const uid = this.session.user()?.uid;
    if (!uid) return;
    const next = sanitizePreferences({ ...this.prefs(), ...patch });
    this.loaded.set({ uid, prefs: next });
    this.storageOk.set(this.store.save(uid, next));
  }

  reset(): void {
    const uid = this.session.user()?.uid;
    if (!uid) return;
    this.store.clear(uid);
    this.loaded.set({ uid, prefs: { ...DEFAULT_PREFERENCES } });
  }

  private mediaQuery(): MediaQueryList | null {
    try {
      return this.doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    } catch {
      return null;
    }
  }
}
