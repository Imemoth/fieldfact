import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { PageHeaderComponent } from './page-header.component';

@Component({
  imports: [PageHeaderComponent],
  template: `<ff-page-header title="Munkalapok" description="Leírás" backLink="/szervezes" backLabel="Naptár">
    <span ffHeaderBadge class="badge">Ütemezve</span>
    <button type="button">Művelet</button>
  </ff-page-header>`,
})
class HostComponent {}

@Component({
  imports: [PageHeaderComponent],
  template: `<ff-page-header title="Csak cím" />`,
})
class MinimalHostComponent {}

describe('PageHeaderComponent', () => {
  it('megjeleníti a címet, leírást, vissza-linket, jelvényt és a műveleteket', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Munkalapok');
    expect(el.querySelector('.ff-page-desc')?.textContent?.trim()).toBe('Leírás');
    const back = el.querySelector('a.ff-back-link') as HTMLAnchorElement;
    expect(back.textContent?.trim()).toBe('‹ Naptár');
    expect(back.getAttribute('href')).toBe('/szervezes');
    expect(el.querySelector('.ff-page-head-title .badge')?.textContent).toBe('Ütemezve');
    expect(el.querySelector('.ff-page-head-actions button')?.textContent).toBe('Művelet');
  });

  it('leírás és vissza-link nélkül csak a címet rajzolja ki', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(MinimalHostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Csak cím');
    expect(el.querySelector('.ff-page-desc')).toBeNull();
    expect(el.querySelector('.ff-back-link')).toBeNull();
  });
});
