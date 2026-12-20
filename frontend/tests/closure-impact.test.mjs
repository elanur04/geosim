// Haritada tıklanan yolu kapatma ve kapatmanın trafik akışına etkisi
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { blockClosureAt, buildScenarios } from '../src/simulation/scenarios.js';
import { measureClosureImpact } from '../src/simulation/impact.js';
import { createSimController } from '../src/simulation/simController.js';
import { simulationOptions } from '../src/simulation/profiles.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const box = (id, x, y) => ({ type: 'Feature', id, properties: { type: 'building', source: 'osm', floors: 4 },
  geometry: { type: 'Polygon', coordinates: [[at(x - 15, y - 15), at(x + 15, y - 15), at(x + 15, y + 15), at(x - 15, y + 15), at(x - 15, y - 15)]] } });

// 4×4 ızgara (100 m) + kuzeye uzanan tek çıkmaz sokak (kapatılırsa ucuna ulaşılamaz)
const roads = () => {
  const out = [];
  for (let r = 0; r < 4; r++) out.push(road(`h${r}`, [0, 1, 2, 3].map((c) => [c * 100, r * 100]), [0, 1, 2, 3].map((c) => r * 10 + c)));
  for (let c = 0; c < 4; c++) out.push(road(`v${c}`, [0, 1, 2, 3].map((r) => [c * 100, r * 100]), [0, 1, 2, 3].map((r) => r * 10 + c)));
  out.push(road('cikmaz', [[300, 300], [300, 400]], [33, 99]));
  return out;
};
const buildings = () => [box('b0', 30, 50), box('b1', 270, 250), box('b2', 50, 250), box('b3', 250, 50), box('b4', 330, 380)];
const setup = () => {
  const g = buildRoadGraph(roads(), { pruneToMainComponent: false });
  return { g, weights: nodeWeights(g, buildings()).weights };
};

test('tıklanan nokta yalnız o iki kavşak arasını kapatır (bütün caddeyi değil)', () => {
  const { g } = setup();
  const c = blockClosureAt(g, 'h1', at(150, 102)); // h1'in x = 100–200 parçası
  assert.ok(c && c.manual && !c.disconnects);
  assert.equal(c.edgeIds.length, 2); // iki yön
  assert.ok(Math.abs(c.lengthM - 100) < 1);
  const xs = c.paths[0].map(([lon]) => (lon - LON0) / DX);
  assert.ok(Math.min(...xs) > 99 && Math.max(...xs) < 201);
  // Başka bir noktaya tıklamak başka bloğu seçer
  assert.notEqual(blockClosureAt(g, 'h1', at(250, 98)).id, c.id);
});

test('ağı bölen kapatma reddedilir: S1 kurulmaz, arayüz nedenini alır', () => {
  const { g, weights } = setup();
  const c = blockClosureAt(g, 'cikmaz', at(300, 350));
  assert.equal(c.disconnects, true);
  assert.equal(buildScenarios(g, weights, { closeAt: { wayId: 'cikmaz', lonLat: at(300, 350) }, externalShare: 0 }).S1, undefined);
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', profile: 'research', roads: roads(), buildings: buildings(), closeAt: { wayId: 'cikmaz', lonLat: at(300, 350) }, rate: 0.5 });
  assert.equal(sent[0].type, 'ready');
  assert.equal(sent[0].scenarios.S1, undefined);
  assert.equal(sent[0].closureRejected.disconnects, true);
  // Bölmeyen kapatma kurulur
  const ok = [], ctl2 = createSimController((m) => ok.push(m));
  ctl2.handle({ type: 'init', profile: 'research', roads: roads(), buildings: buildings(), closeAt: { wayId: 'h1', lonLat: at(150, 102) }, rate: 0.5 });
  assert.ok(ok[0].scenarios.S1.closure.manual);
  assert.equal(ok[0].closureRejected, null);
});

test('akış sayımı sonuçları değiştirmez', () => {
  const { g, weights } = setup();
  const opts = { ...simulationOptions({ profile: 'research' }), rate: 0.6, seed: 7, warmup: 20, measure: 120 };
  const a = new Simulation(g, weights, opts), b = new Simulation(g, weights, { ...opts, trackFlows: true });
  assert.deepEqual(a.run(), b.run());
  assert.equal(a.edgeFlow, null);
  assert.ok(b.edgeFlow.reduce((s, x) => s + x, 0) > 0);
});

test('etki ölçümü: kapatılan sokakta akış sıfırlanır, trafik başka sokaklara kayar; fark eşleştirilmiş', () => {
  const { g, weights } = setup();
  const sc = buildScenarios(g, weights, { closeAt: { wayId: 'v1', lonLat: at(102, 150) }, externalShare: 0 });
  const r = measureClosureImpact({ s0: sc.S0, s1: sc.S1, weights, closure: sc.S1.closure, densities: { low: 0.4, medium: 0.8 }, seeds: [1, 2, 3],
    warmup: 20, measure: 120, simOptions: simulationOptions({ profile: 'research' }) });
  assert.deepEqual(Object.keys(r.perDensity), ['low', 'medium']);
  const tt = r.perDensity.medium.metrics.meanTravelTimeS;
  assert.equal(tt.diff.n, 3);
  assert.ok(Math.abs(tt.diff.mean - (tt.s1.mean - tt.s0.mean)) < 1e-9);
  const closed = r.flows.medium.filter((f) => f.closed);
  assert.ok(closed.length >= 1 && closed.every((f) => f.s1 === 0));
  assert.ok(closed.some((f) => f.s0 > 0), 'kapatılan sokaktan S0\'da araç geçmeli');
  assert.ok(r.gainers.length >= 1 && r.gainers[0].diff > 0);
  assert.ok(r.flows.medium.every((f) => Array.isArray(f.path) && f.path[0].length === 2));
});

test('akış değişimi katmanı: kapatılan sokak ve küçük değişimler çizilmez, artış kırmızı / azalış mavi', async () => {
  const { flowChangeLayer, visibleFlowChanges, flowLegend, FLOW_TONES } = await import('../src/app/flowLayer.js');
  const path = [[28.95, 41.03], [28.951, 41.03]];
  const flows = [
    { key: 'a', path, s0: 100, s1: 0, diff: -100, closed: true },   // kapatılan
    { key: 'b', path, s0: 50, s1: 130, diff: 80, closed: false },   // trafik buraya kaydı
    { key: 'c', path, s0: 90, s1: 60, diff: -30, closed: false },   // azaldı
    { key: 'd', path, s0: 40, s1: 42, diff: 2, closed: false },     // önemsiz
  ];
  const { data } = visibleFlowChanges(flows);
  assert.deepEqual(data.map((f) => f.key), ['b', 'c']);
  const [casing, layer] = flowChangeLayer(flows);
  assert.equal(casing.id, 'flow-change-casing');
  assert.equal(layer.id, 'flow-change');
  // 80 en büyük değişim: koyu kırmızı; 30 (80'in %37'si): orta mavi; renkler opak
  assert.deepEqual(layer.props.getColor(data[0]), [...FLOW_TONES.up[2], 255]);
  assert.deepEqual(layer.props.getColor(data[1]), [...FLOW_TONES.down[1], 255]);
  assert.ok(layer.props.getWidth(data[0]) > layer.props.getWidth(data[1]));
  assert.deepEqual(flowLegend(flows).map((t) => [t.from, t.to]), [[0, 27], [27, 53], [53, 80]]);
  assert.deepEqual(flowChangeLayer([]), []);
});
