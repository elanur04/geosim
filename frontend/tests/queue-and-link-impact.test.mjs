// Yeni yolun etkisi kapatmayla aynı yöntemle ölçülür; kuyruk ölçümü modeli değiştirmez
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { buildScenarios } from '../src/simulation/scenarios.js';
import { measureClosureImpact, SPILL_SHARE } from '../src/simulation/impact.js';
import { simulationOptions } from '../src/simulation/profiles.js';
import { spillStreets } from '../src/app/flowLayer.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const box = (id, x, y) => ({ type: 'Feature', id, properties: { type: 'building', source: 'osm', floors: 4 },
  geometry: { type: 'Polygon', coordinates: [[at(x - 15, y - 15), at(x + 15, y - 15), at(x + 15, y + 15), at(x - 15, y + 15), at(x - 15, y - 15)]] } });
const setup = () => {
  const roads = [];
  for (let r = 0; r < 4; r++) roads.push(road(`h${r}`, [0, 1, 2, 3].map((c) => [c * 100, r * 100]), [0, 1, 2, 3].map((c) => r * 10 + c)));
  for (let c = 0; c < 4; c++) roads.push(road(`v${c}`, [0, 1, 2, 3].map((r) => [c * 100, r * 100]), [0, 1, 2, 3].map((r) => r * 10 + c)));
  const buildings = [box('b0', 250, 50), box('b1', 50, 250), box('b2', 150, 150)];
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  return { g, buildings, weights: nodeWeights(g, buildings).weights };
};
const options = simulationOptions({ profile: 'research' });

test('kuyruk ölçümü sonuçları değiştirmez ve kuyruk sokak boyunu aşmaz', () => {
  const { g, weights } = setup();
  const opts = { ...options, rate: 1.4, seed: 5, warmup: 30, measure: 120 };
  const a = new Simulation(g, weights, opts), b = new Simulation(g, weights, { ...opts, trackQueues: true });
  assert.deepEqual(a.run(), b.run());
  assert.equal(a.edgeQueue, null);
  assert.ok(b.edgeQueue.ticks > 0 && b.edgeQueue.sum.some((v) => v > 0));
  g.edges.forEach((e, i) => assert.ok(b.edgeQueue.max[i] <= e.length + 1e-9 && b.edgeQueue.spill[i] <= b.edgeQueue.ticks));
});

test('yeni yol ölçümü: yeni yol akış listesinde görünür; kuyruk metrikleri eşleştirilmiş verilir', () => {
  const { g, weights, buildings } = setup();
  const sc = buildScenarios(g, weights, { auto: false, connector: { fromLonLat: at(0, 200), toLonLat: at(100, 100) }, buildings, externalShare: 0 });
  const r = measureClosureImpact({ s0: sc.S0, s1: sc.S2, weights, densities: { medium: 1.2 }, seeds: [1, 2, 3], warmup: 20, measure: 150, simOptions: options });
  const added = r.flows.medium.find((f) => f.name === 'Yeni yol');
  assert.ok(added && added.s0 === 0 && added.s1 > 0 && !added.closed);
  const q = r.perDensity.medium.metrics.totalQueueM;
  assert.equal(q.diff.n, 3);
  assert.ok(q.s0.mean > 0 && Math.abs(q.diff.mean - (q.s1.mean - q.s0.mean)) < 1e-9);
  assert.ok(r.queues.medium.every((x) => x.path.length >= 2 && x.s1.spill >= 0 && x.s1.spill <= 1));
});

test('taşma listesi: yalnız eşiği geçen sokaklar; mevcut ağda taşmayan yeni sayılır', () => {
  const q = (key, s0, s1) => ({ key, s0: { spill: s0 }, s1: { spill: s1 } });
  const list = spillStreets([q('a', 0, 0.2), q('b', 0.3, 0.4), q('c', 0.5, 0.01)], SPILL_SHARE);
  assert.deepEqual(list.map((x) => [x.key, x.isNew]), [['a', true], ['b', false]]);
});

test('akış haritası: tekrarlar arasında tutarsız değişim gizlenir', async () => {
  const { visibleFlowChanges } = await import('../src/app/flowLayer.js');
  const f = (diff, consistent) => ({ diff, consistent, closed: false });
  const r = visibleFlowChanges([f(100, true), f(-60, true), f(40, false), f(30, false)]);
  assert.deepEqual(r.data.map((x) => x.diff), [100, -60]);
  assert.equal(r.hidden, 2);
  assert.equal(visibleFlowChanges([f(40, undefined)]).data.length, 1, 'eski sonuç: alan yoksa gösterilir');
});

test('akış: yeni yolun bölündüğü sokak S0 sokağıyla eşlenir, kapalı sayılmaz ve çift sayılmaz', async () => {
  const { buildScenarios: bs } = await import('../src/simulation/scenarios.js');
  const at = (x, y) => [28.95 + x / (111320 * Math.cos(41.03 * Math.PI / 180)), 41.03 + y / 111320];
  const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) }, properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
  const roads = [];
  for (let r = 0; r < 3; r++) roads.push(road(`h${r}`, [0, 1, 2].map((c) => [c * 100, r * 100]), [0, 1, 2].map((c) => r * 10 + c)));
  for (let c = 0; c < 3; c++) roads.push(road(`v${c}`, [0, 1, 2].map((r) => [c * 100, r * 100]), [0, 1, 2].map((r) => r * 10 + c)));
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  const { weights } = nodeWeights(g, []);
  const sc = bs(g, weights, { auto: false, connector: { fromLonLat: at(1, 50), toLonLat: at(100, 50) }, externalShare: 0 });
  assert.ok(sc.S2 && sc.S2.connector.fromSplit, 'x=0 sokağının ortasına bağlandı');
  const r = measureClosureImpact({ s0: sc.S0, s1: sc.S2, weights, densities: { low: 0.4 }, seeds: [202601, 202602], warmup: 10, measure: 60 });
  const flows = r.flows.low;
  assert.equal(flows.filter((f) => f.closed).length, 0, 'bölünen sokak kapalı görünmez');
  const keys = new Set(flows.map((f) => f.key));
  assert.equal(keys.size, flows.length);
  assert.ok(flows.some((f) => f.name === 'Yeni yol'));
});

test('öncesi/sonrası kuyruk katmanı: 1 m altı çizilmez, uzun kuyruk koyu ton', async () => {
  const { queueLayers, queueTone } = await import('../src/app/flowLayer.js');
  const path = [[28.95, 41.03], [28.951, 41.03]];
  const qs = [{ key: 'a', path, s0: { mean: 0.5 }, s1: { mean: 40 } }, { key: 'b', path, s0: { mean: 12 }, s1: { mean: 3 } }];
  assert.deepEqual(queueLayers(qs, 's0', 'q')[1].props.data.map((d) => d.key), ['b']);
  assert.equal(queueLayers(qs, 's1', 'q')[1].props.data.length, 2);
  assert.deepEqual([queueTone(3), queueTone(12), queueTone(40)], [0, 1, 2]);
  assert.deepEqual(queueLayers([], 's0', 'q'), []);
});
