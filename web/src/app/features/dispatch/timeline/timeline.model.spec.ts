import { describe, expect, it } from 'vitest';
import { zonedMs } from '@shared';
import { TimeScale, computeWindow, offHours, UNIT_PX } from './timeline.model';

describe('TimeScale', () => {
  for (const axis of ['horizontal', 'vertical'] as const) {
    it(`${axis}: 10:30 + 60 perc = pontosan 2 × 30 perces egység`, () => {
      const s = new TimeScale('2027-03-01', 7, 19, axis);
      const start = zonedMs('2027-03-01', '10:30');
      expect(s.size(start, start + 60 * 60_000)).toBe(2 * UNIT_PX[axis]);
      expect(s.pos(start)).toBe(7 * UNIT_PX[axis]);
    });
  }
  it('rácsra illesztés és ablakra vágás', () => {
    const s = new TimeScale('2027-03-01', 7, 19, 'horizontal');
    expect(s.snap(3 * 48 + 10)).toBe(zonedMs('2027-03-01', '08:30'));
    expect(s.snap(-50)).toBe(zonedMs('2027-03-01', '07:00'));
    expect(s.snap(1e6)).toBe(zonedMs('2027-03-01', '18:30'));
    expect(s.pos(zonedMs('2027-03-01', '06:00'))).toBe(0);
  });
  it('DST tavasszal (2027-03-28): 0–24 ablak 23 óra, a feliratok valós időpontok', () => {
    const s = new TimeScale('2027-03-28', 0, 24, 'horizontal');
    expect(s.totalMinutes).toBe(23 * 60);
    const labels = s.ticks().filter((t) => t.label).map((t) => t.label);
    expect(labels).not.toContain('02:00');
    expect(labels).toContain('03:00');
    // 10:30 + 60 perc DST-napon is 2 egység
    const st = zonedMs('2027-03-28', '10:30');
    expect(s.size(st, st + 3600_000)).toBe(96);
  });
  it('DST ősszel (2027-10-31): 25 órás nap', () => {
    expect(new TimeScale('2027-10-31', 0, 24, 'vertical').totalMinutes).toBe(25 * 60);
  });
});

describe('computeWindow', () => {
  const hours = { '1': [{ start: '08:00', end: '16:00' }] };
  it('alap 07–19', () => {
    expect(computeWindow('2027-03-01', [hours], [])).toEqual({ startHour: 7, endHour: 19 });
  });
  it('korai munkaidő és késői kiszállás (pufferrel) kibővíti, egész órára', () => {
    const early = { '1': [{ start: '05:30', end: '13:30' }] };
    const late = { start: zonedMs('2027-03-01', '19:00'), end: zonedMs('2027-03-01', '20:15') };
    expect(computeWindow('2027-03-01', [hours, early], [late])).toEqual({ startHour: 5, endHour: 21 });
  });
  it('éjfélen átnyúló elem (pl. késő esti kiszállás pufferrel) a nap végéig', () => {
    const abs = { start: zonedMs('2027-03-01', '22:00'), end: zonedMs('2027-03-02', '06:00') };
    expect(computeWindow('2027-03-01', [hours], [abs])).toEqual({ startHour: 7, endHour: 24 });
  });
});

describe('offHours', () => {
  it('munkaidő előtti és utáni sáv', () => {
    const s = new TimeScale('2027-03-01', 7, 19, 'horizontal');
    const o = offHours({ '1': [{ start: '08:00', end: '16:00' }] }, s);
    expect(o).toEqual([
      { start: zonedMs('2027-03-01', '07:00'), end: zonedMs('2027-03-01', '08:00') },
      { start: zonedMs('2027-03-01', '16:00'), end: zonedMs('2027-03-01', '19:00') },
    ]);
    expect(offHours({}, s)).toEqual([{ start: s.startMs, end: s.endMs }]);
  });
});
