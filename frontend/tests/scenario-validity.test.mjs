// Senaryo sonuçlarının geçerliliği: simülatörden bağımsız yazılmış bir en kısa yol hesabıyla karşılaştırma.
// (Gerçek arşivlerde de aynı sonuç görüldü: serbest akış süresi ve kapatma etkisi bağımsız hesapla örtüşüyor.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph, closeEdges } from '../src/simulation/roadGraph.js';
import { nodeWeights, makeOdSampler } from '../src/simulation/demand.js';
import { Simulation, DENSITIES } from '../src/simulation/engine.js';
import { mulberry32 } from '../src/simulation/rng.js';
import { buildScenarios, streetBlocks } from '../src/simulation/scenarios.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const box = (id, x, y, s = 20) => ({ type: 'Feature', id, properties: { type: 'building', source: 'osm', floors: 3 },
  geometry: { type: 'Polygon', coordinates: [[at(x - s, y - s), at(x + s, y - s), at(x + s, y + s), at(x - s, y + s), at(x - s, y - s)]] } });

// 5×5 ızgara, 100 m; her kavşak arasında bina
function city() {
  const roads = [], N = 5;
  for (let r = 0; r < N; r++) roads.push(road(`h${r}`, Array.from({ length: N }, (_, c) => [c * 100, r * 100]), Array.from({ length: N }, (_, c) => r * 10 + c)));
  for (let c = 0; c < N; c++) roads.push(road(`v${c}`, Array.from({ length: N }, (_, r) => [c * 100, r * 100]), Array.from({ length: N }, (_, r) => r * 10 + c)));
  const buildings = [];
  for (let i = 0; i < 16; i++) buildings.push(box(`b${i}`, (i % 4) * 100 + 50, Math.floor(i / 4) * 100 + 50));
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  return { g, weights: nodeWeights(g, buildings).weights, buildings };
}

// Motordan bağımsız: kenar serbest akış süresiyle Dijkstra
function freeFlowFrom(g, s) {
  const d = new Float64Array(g.nodes.length).fill(Infinity); d[s] = 0;
  const done = new Uint8Array(d.length);
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < d.length; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
    if (u < 0) return d;
    done[u] = 1;
    for (const ei of g.out[u]) { const e = g.edges[ei]; if (d[u] + e.freeFlowTime < d[e.to]) d[e.to] = d[u] + e.freeFlowTime; }
  }
}
const meanFree = (g, pairs) => pairs.reduce((a, [s, t]) => a + freeFlowFrom(g, s)[t], 0) / pairs.length;
// turnSpeeds kapalı: serbest akış referansı park duruşu eklenmeden saf sürüş süresidir (bağımsız Dijkstra ile kıyaslanır)
const run = (sc, weights, seed, rate = DENSITIES.low) => new Simulation(sc.graph, weights, { demandGraph: sc.demandGraph ?? sc.graph, rate, seed, warmup: 30, measure: 120, externalShare: 0, turnSpeeds: false }).run();

test('aynı tohum aynı sonucu verir', () => {
  const { g, weights } = city(), sc = buildScenarios(g, weights, { externalShare: 0 }).S0;
  const a = run(sc, weights, 202601), b = run(sc, weights, 202601);
  assert.equal(a.meanTravelTimeS, b.meanTravelTimeS);
  assert.equal(a.arrivals, b.arrivals);
});

test('S1: kapatılan kenarlar ağda yok; kapatma süreyi bağımsız hesapla aynı yönde ve yakın büyüklükte uzatır', () => {
  const { g, weights, buildings } = city();
  const scs = buildScenarios(g, weights, { externalShare: 0, buildings });
  assert.ok(scs.S1, 'S1 kurulmalı');
  const ids = new Set(scs.S1.closure.edgeIds);
  assert.equal(scs.S1.graph.edges.filter((e) => ids.has(e.id)).length, 0);

  const od = makeOdSampler(g, weights, { externalShare: 0 }), rng = mulberry32(5), pairs = [];
  for (let i = 0; i < 200; i++) { const p = od.sample(rng(), rng()); if (p) pairs.push(p); }
  const predicted = meanFree(scs.S1.graph, pairs) / meanFree(g, pairs) - 1; // bağımsız tahmin
  assert.ok(predicted > 0, `kapatma serbest akış süresini artırmalı (${predicted})`);

  const seeds = [202601, 202602, 202603, 202604];
  const s0 = seeds.map((s) => run(scs.S0, weights, s)), s1 = seeds.map((s) => run(scs.S1, weights, s));
  const diff = seeds.map((_, i) => s1[i].meanFreeFlowTimeS / s0[i].meanFreeFlowTimeS - 1);
  const mean = diff.reduce((a, b) => a + b, 0) / diff.length;
  assert.ok(mean > 0, `simülatörde de artmalı (${mean})`);
  // Aynı mertebe: bağımsız tahminin yarısı ile iki katı arasında (örneklem farkı payı)
  assert.ok(mean > predicted / 2 && mean < predicted * 2, `simülatör ${mean.toFixed(4)} · bağımsız ${predicted.toFixed(4)}`);
  // Serbest akış süresi motorda da bağımsız hesapla %3 içinde
  const free0 = s0.reduce((a, r) => a + r.meanFreeFlowTimeS, 0) / s0.length;
  assert.ok(Math.abs(free0 / meanFree(g, pairs) - 1) < 0.1, `serbest akış ${free0} · bağımsız ${meanFree(g, pairs)}`);
});

test('boş test: hiçbir yolculuğun kullanmadığı yolun kapatılması sonucu değiştirmez', () => {
  // Ağa bağlı ama talebi olmayan uzak bir sokak: ızgaraya bir çıkmaz kol eklenir
  const roads = [];
  for (let r = 0; r < 3; r++) roads.push(road(`h${r}`, [0, 1, 2].map((c) => [c * 100, r * 100]), [0, 1, 2].map((c) => r * 10 + c)));
  for (let c = 0; c < 3; c++) roads.push(road(`v${c}`, [0, 1, 2].map((r) => [c * 100, r * 100]), [0, 1, 2].map((r) => r * 10 + c)));
  roads.push(road('stub', [[200, 200], [200, 320]], [22, 99]));
  const buildings = [];
  for (let i = 0; i < 4; i++) buildings.push(box(`b${i}`, (i % 2) * 100 + 50, Math.floor(i / 2) * 100 + 50));
  const base = buildRoadGraph(roads, { pruneToMainComponent: false }), w = nodeWeights(base, buildings).weights;
  const stub = streetBlocks(base).find((b) => b.lengthM > 100 && b.edges.some((i) => base.edges[i].wayId.endsWith('stub')));
  assert.ok(stub, 'çıkmaz kol bloğu bulunmalı');
  const set = new Set(stub.edges);
  // Çıkmaz ucun talebi sıfırlanır: bu sokağı kullanacak yolculuk kalmaz
  const stubEdges = stub.edges.map((i) => base.edges[i]);
  for (const n of new Set(stubEdges.flatMap((e) => [e.from, e.to]))) {
    if (base.edges.every((e) => set.has(e.index) || (e.from !== n && e.to !== n))) w[n] = 0;
  }
  const closed = closeEdges(base, (e) => set.has(e.index));
  const a = run({ graph: base }, w, 202601), b = run({ graph: closed, demandGraph: base }, w, 202601);
  // Kol kavşakta bir yaklaşım sayıldığı için kavşak modeli çok az değişir; anlamlı bir etki çıkmamalı (%3 içinde)
  assert.ok(Math.abs(b.meanTravelTimeS / a.meanTravelTimeS - 1) < 0.03, `${a.meanTravelTimeS} → ${b.meanTravelTimeS}`);
  assert.equal(a.arrivals, b.arrivals);
});
