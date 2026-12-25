// İstanbul gerçekçilik eklentileri: hız çarpanı (İBB kalibrasyonu) ve İBB geohash yardımcıları.
// Ana koşul: çarpan verilmediğinde motor önerideki modelin aynısını üretir.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
import { geohash, geohashBounds, cellsFor } from '../scripts/fetch-ibb-traffic.mjs';

const LON0 = 28.86, LAT0 = 40.98;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (xm, ym) => [LON0 + xm * DX, LAT0 + ym * DY];
const road = (id, pts, extra = {}, nodes = null) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, ...(nodes ? { osm_nodes: nodes } : {}), ...extra } });
const square = (x, y, s = 12) => ({ type: 'Feature', id: `b${x}_${y}`, properties: { type: 'building', source: 'osm', geometry_source: 'overpass', floors: 4 },
  geometry: { type: 'Polygon', coordinates: [[at(x - s, y - s), at(x + s, y - s), at(x + s, y + s), at(x - s, y + s), at(x - s, y - s)]] } });

function grid() {
  const n = 3, step = 140, roads = [];
  for (let r = 0; r < n; r++) roads.push(road(`h${r}`, Array.from({ length: n }, (_, c) => [c * step, r * step]), r === 1 ? { highway: 'primary', lanes: '4' } : {}, Array.from({ length: n }, (_, c) => r * 10 + c)));
  for (let c = 0; c < n; c++) roads.push(road(`v${c}`, Array.from({ length: n }, (_, r) => [c * step, r * step]), {}, Array.from({ length: n }, (_, r) => r * 10 + c)));
  roads.push(road('wIn', [[-150, step], [0, step]], { highway: 'primary', lanes: '4' }, [900, 10]));
  roads.push(road('eOut', [[2 * step, step], [2 * step + 150, step]], { highway: 'primary', lanes: '4' }, [12, 901]));
  const ring = [at(-150, -150), at(2 * step + 150, -150), at(2 * step + 150, 2 * step + 150), at(-150, 2 * step + 150), at(-150, -150)];
  const buildings = Array.from({ length: 4 }, (_, i) => square((i % 2) * step + 70, Math.floor(i / 2) * step + 70));
  const graph = buildRoadGraph(roads, { boundary: ring, laneMode: 'osm' });
  return { graph, weights: nodeWeights(graph, buildings).weights };
}

test('hız çarpanı 1 iken sonuç önerideki modelle bit bit aynı', () => {
  const { graph, weights } = grid();
  for (const seed of SEEDS.slice(0, 2)) {
    const a = new Simulation(graph, weights, { rate: 0.8, seed, warmup: 20, measure: 120 }).run();
    const b = new Simulation(graph, weights, { rate: 0.8, seed, warmup: 20, measure: 120, speedFactor: 1 }).run();
    assert.deepEqual(b, a);
    assert.equal(a.speedFactor, undefined);
  }
});

test('hız çarpanı serbest akışta ortalama hızı düşürür', () => {
  const { graph, weights } = grid();
  const fast = new Simulation(graph, weights, { rate: 0.2, seed: SEEDS[0], warmup: 20, measure: 200 }).run();
  const slow = new Simulation(graph, weights, { rate: 0.2, seed: SEEDS[0], warmup: 20, measure: 200, speedFactor: 0.6 }).run();
  assert.ok(slow.meanSpeedKmh < fast.meanSpeedKmh * 0.85, `${slow.meanSpeedKmh} / ${fast.meanSpeedKmh}`);
});

test('geohash: Ataköy T2 merkezi sxk90u, sınırlar noktayı içerir, pencere hücreleri', () => {
  assert.equal(geohash(40.97995, 28.8624), 'sxk90u');
  const b = geohashBounds('sxk90u');
  assert.ok(b.south <= 40.97995 && 40.97995 <= b.north && b.west <= 28.8624 && 28.8624 <= b.east);
  assert.deepEqual(cellsFor({ south: 40.9773581, west: 28.8589668, north: 40.9825418, east: 28.8658332 }).sort(), ['sxk90e', 'sxk90g', 'sxk90s', 'sxk90u']);
});
