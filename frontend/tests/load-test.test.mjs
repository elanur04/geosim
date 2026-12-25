// Yük testi ve canlı yük değişimi
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation } from '../src/simulation/engine.js';
import { runLoadTest, trafficState, capacityEstimate } from '../src/simulation/loadTest.js';
import { createSimController } from '../src/simulation/simController.js';

const LON0 = 28.98, LAT0 = 41.04, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const grid = () => {
  const roads = []; let id = 1;
  for (let r = 0; r < 3; r++) roads.push({ type: 'Feature', id: `h${r}`, geometry: { type: 'LineString', coordinates: [0, 1, 2].map((c) => at(c * 100, r * 100)) }, properties: { type: 'road', highway: 'residential', osm_id: id++, osm_nodes: [0, 1, 2].map((c) => r * 10 + c) } });
  for (let c = 0; c < 3; c++) roads.push({ type: 'Feature', id: `v${c}`, geometry: { type: 'LineString', coordinates: [0, 1, 2].map((r) => at(c * 100, r * 100)) }, properties: { type: 'road', highway: 'residential', osm_id: id++, osm_nodes: [0, 1, 2].map((r) => r * 10 + c) } });
  return roads;
};

test('yük testi: araç arttıkça hız düşer, durum akıcıdan sıkışığa döner; kapasite tahmini ilk sıkışmadan önceki yük', () => {
  const g = buildRoadGraph(grid(), { boundary: 'auto' });
  const pts = runLoadTest(g, g.nodes.map(() => 1), { rates: [0.05, 0.5, 3], seeds: [202601], warmup: 20, measure: 120 });
  assert.equal(pts.length, 3);
  assert.ok(pts[0].meanSpeedKmh > pts[2].meanSpeedKmh, `hız ${pts.map((p) => p.meanSpeedKmh?.toFixed(1))}`);
  assert.equal(pts[0].state.key, 'free');
  assert.notEqual(pts[2].state.key, 'free');
  assert.equal(trafficState({ gridlockRuns: 1 }).key, 'jam');
  assert.equal(capacityEstimate([{ vehPerHour: 100, state: { key: 'free' } }, { vehPerHour: 200, state: { key: 'dense' } }, { vehPerHour: 300, state: { key: 'congested' } }]), 200);
});

test('canlı yük değişimi: koşu sıfırlanmadan varış hızı değişir, araçlar ağda kalır', () => {
  const g = buildRoadGraph(grid(), { boundary: 'auto' });
  const sim = new Simulation(g, g.nodes.map(() => 1), { rate: 0.1, seed: 202601, warmup: 0, measure: 600 });
  for (let i = 0; i < 300; i++) sim.step();
  const before = sim.stats.arrivals, inNet = sim.vehicleCount, t = sim.t;
  sim.setRate(2);
  assert.equal(sim.t, t); assert.equal(sim.vehicleCount, inNet);
  for (let i = 0; i < 300; i++) sim.step();
  assert.ok(sim.stats.arrivals - before > 30, `yeni varış ${sim.stats.arrivals - before}`);

  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', roads: grid(), buildings: [], rate: 0.1 });
  ctl.handle({ type: 'load', rate: 1.5 });
  assert.ok(!sent.some((m) => m.type === 'error'));
});
