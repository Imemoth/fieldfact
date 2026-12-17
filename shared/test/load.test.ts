import { describe, expect, it } from 'vitest';
import { dayLoad, formatLoadHu } from '../src/load';
import { zonedMs } from '../src/time';

const hours = { '1': [{ start: '08:00', end: '16:00' }], '2': [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '17:00' }] };
const MON = '2027-03-01';
const v = (s: string, e: string, status = 'scheduled', d = MON) => ({ start: zonedMs(d, s), end: zonedMs(d, e), status });

describe('dayLoad', () => {
  it('munkaidő és foglalt idő puffer nélkül, lemondott nélkül', () => {
    const l = dayLoad(hours, [], MON, [v('10:30', '11:30'), v('13:00', '14:30', 'completed'), v('15:00', '16:00', 'cancelled')]);
    expect(l).toEqual({ bookedMinutes: 150, workMinutes: 480 });
    expect(formatLoadHu(l)).toBe('2,5 / 8 óra');
  });
  it('más nap kiszállása nem számít; osztott munkaidő összeadódik', () => {
    const l = dayLoad(hours, [], '2027-03-02', [v('09:00', '10:00', 'scheduled', '2027-03-02'), v('09:00', '10:00')]);
    expect(l).toEqual({ bookedMinutes: 60, workMinutes: 480 });
  });
  it('távollét csökkenti a munkaidőt, átfedő távollét nem duplán', () => {
    const abs = [
      { start: zonedMs(MON, '07:00'), end: zonedMs(MON, '10:00') },
      { start: zonedMs(MON, '09:00'), end: zonedMs(MON, '11:00') },
    ];
    expect(dayLoad(hours, abs, MON, []).workMinutes).toBe(300);
    expect(formatLoadHu(dayLoad(hours, abs, MON, []))).toBe('0 / 5 óra');
  });
  it('munkaszüneti nap: 0 / 0', () => {
    expect(dayLoad(hours, [], '2027-03-06', [])).toEqual({ bookedMinutes: 0, workMinutes: 0 });
  });
});
