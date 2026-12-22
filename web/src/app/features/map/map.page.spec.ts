import { buildMapView } from './map.page';
import type { MapDataDto } from '../../core/ports';

const geo = (lat: number, lng: number) => ({ lat, lng });
const data: MapDataDto = {
  builtAt: 0,
  missingGeo: 1,
  points: [
    { workOrderId: 'a', number: 'M-1', status: 'unscheduled', siteName: 'A', address: 'cím', serviceName: 'Javítás', geo: geo(47.5, 19), technicianId: null, technicianName: null, start: null },
    { workOrderId: 'b', number: 'M-2', status: 'scheduled', siteName: 'B', address: 'cím', serviceName: 'Javítás', geo: geo(47.4, 19.1), technicianId: 't1', technicianName: 'Kiss', start: 1 },
  ],
};

describe('buildMapView', () => {
  it('állapot és technikus szerint szűr', () => {
    const all = new Set(['unscheduled', 'scheduled', 'in_progress']);
    expect(buildMapView(data, { technicianId: '', statuses: all }).markers.length).toBe(2);
    expect(buildMapView(data, { technicianId: '-', statuses: all }).markers.map((m) => m.number)).toEqual(['M-1']);
    expect(buildMapView(data, { technicianId: '', statuses: new Set(['scheduled']) }).markers.map((m) => m.number)).toEqual(['M-2']);
  });

  it('napi nézetben technikusonként időrendi útvonalat épít, a koordináta nélküli állomást kihagyja', () => {
    const day: MapDataDto = {
      ...data,
      day: {
        date: '2026-12-21',
        visits: [
          { visitId: 'v2', workOrderId: 'b', workOrderNumber: 'M-2', technicianId: 't1', technicianName: 'Kiss', start: 200, end: 300, siteName: 'B', address: 'B utca 1.', status: 'scheduled', geo: geo(47.4, 19.1) },
          { visitId: 'v1', workOrderId: 'a', workOrderNumber: 'M-1', technicianId: 't1', technicianName: 'Kiss', start: 100, end: 150, siteName: 'A', address: 'A utca 1.', status: 'completed', geo: geo(47.5, 19) },
          { visitId: 'v3', workOrderId: 'c', workOrderNumber: 'M-3', technicianId: 't1', technicianName: 'Kiss', start: 400, end: 500, siteName: 'C', address: 'C utca 1.', status: 'scheduled', geo: null },
        ],
      },
    };
    const v = buildMapView(day, { technicianId: '', statuses: new Set(['scheduled', 'in_progress', 'completed']) });
    expect(v.routes).toHaveLength(1);
    expect(v.routes[0].path).toEqual([[47.5, 19], [47.4, 19.1]]);
    expect(v.routes[0].stops).toBe(3);
    expect(v.routes[0].list.map((s) => [s.order, s.address, s.hasGeo])).toEqual([[1, 'A utca 1.', true], [2, 'B utca 1.', true], [3, 'C utca 1.', false]]);
    expect(v.markers.map((m) => [m.order, m.status])).toEqual([[1, 'completed'], [2, 'scheduled']]);

    // menetidő az előző címtől; a szűrővel elrejtett előző cím után nincs félrevezető adat
    const legs = [
      { technicianId: 't1', fromVisitId: null, toVisitId: 'v1', minutes: 12, gapMinutes: null, fromLabel: 'Lakhely: Vác' },
      { technicianId: 't1', fromVisitId: 'v1', toVisitId: 'v2', minutes: 25, gapMinutes: 20, fromLabel: 'A' },
      { technicianId: 't1', fromVisitId: 'v2', toVisitId: 'v3', minutes: null, gapMinutes: 60, fromLabel: 'B' },
    ];
    const w = buildMapView(day, { technicianId: 't1', statuses: new Set(['scheduled', 'in_progress', 'completed']) }, legs).routes[0];
    expect(w.travelMinutes).toBe(37);
    expect(w.list.map((s) => s.leg && [s.leg.minutes, s.leg.fromHome, s.leg.tight])).toEqual([[12, true, false], [25, false, true], null]);
    expect(w.legLabels).toEqual([{ lat: 47.45, lng: 19.05, text: '25 perc', tight: true }]);
    const hidden = buildMapView(day, { technicianId: 't1', statuses: new Set(['scheduled']) }, legs).routes[0];
    expect(hidden.list[0].leg).toBeNull();
  });
});
