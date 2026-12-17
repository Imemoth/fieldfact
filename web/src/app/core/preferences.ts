/**
 * Személyes megjelenési beállítások (V11-04, docs/V1.1-PLAN.md 3. fejezet).
 * Csak megjelenési értékek kerülhetnek ide – ügyféladat, munkalaptartalom vagy token soha.
 */
import { Injectable } from '@angular/core';

export type ThemeChoice = 'dark' | 'light' | 'system';
export type TimelineAxis = 'horizontal' | 'vertical';
export type Density = 'compact' | 'normal' | 'detailed';

export interface Preferences {
  theme: ThemeChoice;
  axis: TimelineAxis;
  density: Density;
  navCollapsed: boolean;
  queueCollapsed: boolean;
}

export const PREFS_VERSION = 1;

/** Alapértékek: sötét téma, vízszintes időtengely – világos OS mellett is (rögzített termékdöntés). */
export const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze({
  theme: 'dark',
  axis: 'horizontal',
  density: 'normal',
  navCollapsed: false,
  queueCollapsed: false,
});

const THEMES: readonly ThemeChoice[] = ['dark', 'light', 'system'];
const AXES: readonly TimelineAxis[] = ['horizontal', 'vertical'];
const DENSITIES: readonly Density[] = ['compact', 'normal', 'detailed'];

/**
 * Tárolt (ismeretlen szerkezetű) érték javítása mezőnként: ami hiányzik vagy hibás, alapértékre áll;
 * ismeretlen mezők elvesznek. Más verziójú tárolt érték esetén is mezőnként próbál menteni.
 */
export function sanitizePreferences(raw: unknown): Preferences {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = <T>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def);
  const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  return {
    theme: pick(src['theme'], THEMES, DEFAULT_PREFERENCES.theme),
    axis: pick(src['axis'], AXES, DEFAULT_PREFERENCES.axis),
    density: pick(src['density'], DENSITIES, DEFAULT_PREFERENCES.density),
    navCollapsed: bool(src['navCollapsed'], DEFAULT_PREFERENCES.navCollapsed),
    queueCollapsed: bool(src['queueCollapsed'], DEFAULT_PREFERENCES.queueCollapsed),
  };
}

/** Port: hol él a preferencia. V1.1: böngésző (localStorage); később cserélhető szerveroldalira. */
export abstract class PreferencesStore {
  abstract load(uid: string): unknown;
  /** false, ha a mentés nem sikerült (tiltott / teli tároló) – a munkamenet ettől még működik. */
  abstract save(uid: string, prefs: Preferences): boolean;
  abstract clear(uid: string): void;
}

export const prefsKey = (uid: string) => `fieldfact.prefs.v${PREFS_VERSION}.${uid}`;

@Injectable({ providedIn: 'root' })
export class LocalStoragePreferencesStore extends PreferencesStore {
  private storage(): Storage | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null; // pl. tiltott sütik / tárhely
    }
  }

  load(uid: string): unknown {
    try {
      const raw = this.storage()?.getItem(prefsKey(uid));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { v?: unknown; prefs?: unknown };
      return parsed && typeof parsed === 'object' ? parsed.prefs : null;
    } catch {
      return null; // sérült JSON → alapértékek
    }
  }

  save(uid: string, prefs: Preferences): boolean {
    try {
      const s = this.storage();
      if (!s) return false;
      s.setItem(prefsKey(uid), JSON.stringify({ v: PREFS_VERSION, prefs }));
      return true;
    } catch {
      return false;
    }
  }

  clear(uid: string): void {
    try {
      this.storage()?.removeItem(prefsKey(uid));
    } catch {
      /* nincs teendő */
    }
  }
}
