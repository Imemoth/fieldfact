import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthPort, type SessionUser } from './ports';
import { DEFAULT_PREFERENCES, LocalStoragePreferencesStore, PreferencesStore, prefsKey, sanitizePreferences } from './preferences';
import { PreferencesService } from './preferences.service';

class FakeAuth extends AuthPort {
  readonly state = new BehaviorSubject<SessionUser | null>(null);
  authState() { return this.state.asObservable(); }
  async signIn() {}
  async signOut() { this.state.next(null); }
  async confirmPasswordSetup() { return ''; }
}

const anna: SessionUser = { uid: 'anna', email: 'a@x.test', displayName: 'Anna', roles: ['dispatcher'] };
const bela: SessionUser = { uid: 'bela', email: 'b@x.test', displayName: 'Béla', roles: ['dispatcher'] };

function setup() {
  const auth = new FakeAuth();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AuthPort, useValue: auth }, { provide: PreferencesStore, useExisting: LocalStoragePreferencesStore }],
  });
  const svc = TestBed.inject(PreferencesService);
  const login = (u: SessionUser | null) => { auth.state.next(u); TestBed.tick(); };
  return { svc, login };
}

describe('sanitizePreferences', () => {
  it('hiányzó / hibás érték → alapérték, ismeretlen mező elvész', () => {
    expect(sanitizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences('x')).toEqual(DEFAULT_PREFERENCES);
    const r = sanitizePreferences({ theme: 'light', axis: 'diagonal', density: 'detailed', navCollapsed: 'yes', extra: 1 });
    expect(r).toEqual({ ...DEFAULT_PREFERENCES, theme: 'light', density: 'detailed' });
  });
  it('alapérték: sötét, vízszintes', () => {
    expect(DEFAULT_PREFERENCES.theme).toBe('dark');
    expect(DEFAULT_PREFERENCES.axis).toBe('horizontal');
  });
});

describe('PreferencesService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

  it('kijelentkezve alapérték és sötét dokumentum', () => {
    const { svc } = setup();
    TestBed.tick();
    expect(svc.prefs()).toEqual(DEFAULT_PREFERENCES);
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
  });

  it('felhasználónként, verziózott kulcson ment és újratöltés után visszaad', () => {
    const { svc, login } = setup();
    login(anna);
    svc.update({ theme: 'light', axis: 'vertical' });
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('light');
    const stored = JSON.parse(localStorage.getItem(prefsKey('anna'))!);
    expect(stored.v).toBe(1);
    expect(stored.prefs.axis).toBe('vertical');
    expect(prefsKey('anna')).toBe('fieldfact.prefs.v1.anna');
    // „újratöltés”: új injektor ugyanazzal a tárolóval
    TestBed.resetTestingModule();
    const again = setup();
    again.login(anna);
    expect(again.svc.prefs().axis).toBe('vertical');
    expect(again.svc.prefs().theme).toBe('light');
  });

  it('két felhasználó egy böngészőben nem látja egymás értékét; kilépéskor alapérték', () => {
    const { svc, login } = setup();
    login(anna);
    svc.update({ theme: 'light', axis: 'vertical' });
    login(null);
    expect(svc.prefs()).toEqual(DEFAULT_PREFERENCES);
    login(bela);
    expect(svc.prefs()).toEqual(DEFAULT_PREFERENCES);
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    login(anna);
    expect(svc.prefs().axis).toBe('vertical');
  });

  it('sérült tárolt érték → alapérték, hiba nélkül', () => {
    localStorage.setItem(prefsKey('anna'), '{nem json');
    const { svc, login } = setup();
    login(anna);
    expect(svc.prefs()).toEqual(DEFAULT_PREFERENCES);
    localStorage.setItem(prefsKey('bela'), JSON.stringify({ v: 1, prefs: { theme: 'neon', axis: 'vertical' } }));
    login(bela);
    expect(svc.prefs()).toEqual({ ...DEFAULT_PREFERENCES, axis: 'vertical' });
  });

  it('tiltott tároló: a munkamenetben működik, storageOk=false', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    const { svc, login } = setup();
    login(anna);
    expect(svc.prefs()).toEqual(DEFAULT_PREFERENCES);
    svc.update({ axis: 'vertical' });
    expect(svc.prefs().axis).toBe('vertical');
    expect(svc.storageOk()).toBe(false);
  });

  it('visszaállítás törli a tárolt értéket', () => {
    const { svc, login } = setup();
    login(anna);
    svc.update({ theme: 'system', density: 'compact', queueCollapsed: true });
    svc.reset();
    expect(svc.prefs()).toEqual(DEFAULT_PREFERENCES);
    expect(localStorage.getItem(prefsKey('anna'))).toBeNull();
  });

  it('Rendszer mód az OS-sémát élőben követi', () => {
    const { svc, login } = setup();
    login(anna);
    svc.update({ theme: 'system' });
    svc.systemDark.set(false);
    TestBed.tick();
    expect(svc.resolvedTheme()).toBe('light');
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('light');
    svc.systemDark.set(true);
    TestBed.tick();
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
  });
});
