// Simülasyon ekranı araçları: darboğaz listesi ve kavşak faz zaman çizelgesi (yalnız gösterim)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hotspots } from '../src/simulation/simController.js';
import { phaseSegments } from '../src/app/phaseTimeline.js';

test('darboğaz: kuyruk aynı yolun parçalarında toplanır, en çok kuyruklu önde, 2 araçtan azı listelenmez', () => {
  const veh = (v) => ({ v });
  const sim = {
    graph: { edges: [{ wayId: 'a', name: 'Cadde A', highway: 'primary' }, { wayId: 'a', name: 'Cadde A', highway: 'primary' },
      { wayId: 'b', name: null, highway: 'residential' }, { wayId: 'c', name: 'Sokak C', highway: 'residential' }] },
    queues: [[[veh(0), veh(1), veh(10)]], [[veh(0.5)]], [[veh(0), veh(0), veh(0), veh(0), veh(0)]], [[veh(0), veh(9)]]],
  };
  const h = hotspots(sim);
  assert.deepEqual(h.map((x) => [x.key, x.queued]), [['b', 5], ['a', 3]]);
  assert.deepEqual(h[1].edges, [0, 1]);
  assert.ok(Math.abs(h[1].meanSpeedKmh - ((0 + 1 + 10 + 0.5) / 4) * 3.6) < 1e-9);
  assert.equal(hotspots(sim, 1).length, 1);
});

test('faz çizelgesi: etkin faz yeşil / sarı, diğerleri kırmızı; ardışık aynı renk birleşir', () => {
  const hist = [{ t: 0, phase: 0, state: 2 }, { t: 1, phase: 0, state: 2 }, { t: 2, phase: 0, state: 1 }, { t: 3, phase: 1, state: 2 }, { t: 4, phase: 1, state: 2 }];
  const p0 = phaseSegments(hist, 0), p1 = phaseSegments(hist, 1);
  assert.deepEqual(p0.map((s) => [s.t0, s.t1, s.color]), [[0, 2, 'rgb(31,138,76)'], [2, 3, 'rgb(217,138,22)'], [3, 4, 'rgb(204,51,43)']]);
  assert.deepEqual(p1.map((s) => [s.t0, s.t1, s.color]), [[0, 3, 'rgb(204,51,43)'], [3, 4, 'rgb(31,138,76)']]);
});
