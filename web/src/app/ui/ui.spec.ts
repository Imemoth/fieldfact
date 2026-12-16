import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { StatusBadgeComponent } from './ui';

@Component({
  imports: [StatusBadgeComponent],
  template: `<ff-status status="unscheduled" /><ff-status status="in_progress" kind="visit" />`,
})
class HostComponent {}

describe('StatusBadgeComponent', () => {
  it('magyar állapotcímkét jelenít meg munkalapra és kiszállásra', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const badges = Array.from(fixture.nativeElement.querySelectorAll('.badge')).map((b) => (b as HTMLElement).textContent?.trim());
    expect(badges[0]).toBe('Ütemezésre vár');
    expect(badges[1]).toBe('Folyamatban');
  });
});
