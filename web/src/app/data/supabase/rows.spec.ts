import { describe, expect, it } from 'vitest';
import { fromRow, withUid } from './rows';

describe('fromRow', () => {
  it('camelCase mezőneveket és Date időpontokat ad', () => {
    const v = fromRow<Record<string, unknown>>({ id: 'v1', start_at: '2026-12-21T08:00:00+00:00', local_date: '2026-12-21', started_at: null, work_order_id: 'w1' });
    expect(v).toEqual({ id: 'v1', start: new Date('2026-12-21T08:00:00Z'), localDate: '2026-12-21', startedAt: null, workOrderId: 'w1' });
  });
  it('a JSON-oszlopok időpontjait is átalakítja, a többi mezőjüket nem', () => {
    const t = fromRow<Record<string, unknown>>({
      absences: [{ id: 'a', start: '2026-12-21T08:00:00Z', end: '2026-12-22T08:00:00Z', reason: 'szabadság' }],
      working_hours: { '1': [{ start: '08:00', end: '16:00' }] },
      external: { projectId: '12', checkedAt: '2026-12-21T08:00:00Z' },
    });
    expect((t['absences'] as { start: Date }[])[0].start).toBeInstanceOf(Date);
    expect(t['workingHours']).toEqual({ '1': [{ start: '08:00', end: '16:00' }] });
    expect(t['external']).toEqual({ projectId: '12', checkedAt: new Date('2026-12-21T08:00:00Z') });
  });
  it('munkatársnál uid az azonosító, a hiányzó e-mail üres szöveg', () => {
    expect(withUid({ id: 'u1', email: null, display_name: 'Anna' })).toEqual({ uid: 'u1', email: '', displayName: 'Anna' });
  });
});
