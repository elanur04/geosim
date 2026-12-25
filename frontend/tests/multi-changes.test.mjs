// İstenen kadar kapatma ve yeni yol: birlikte kurulan senaryo (S3), uygulanamayan seçimler ve etki ölçümü
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { buildScenarios } from '../src/simulation/scenarios.js';
import { measureClosureImpact } from '../src/simulation/impact.js';
import { createSimController } from '../src/simulation/simController.js';
import { buildExperiment, experimentHtml, metricRows, sourceRows } from '../src/app/experiments.js';
import { addClosure, addLink, clearChanges, closedIndexAt, impactRuns, removeClosure, removeLink, scenarioShapes } from '../src/app/roadChanges.js';

const LON = 28.95, LAT = 41.03, KY = 6371008.8 * Math.PI / 180, KX = KY * Math.cos(LAT * Math.PI / 180);
const at = (x, y) => [LON + x / KX, LAT + y / KY];
const line = (id, ...pts) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map((p) => at(...p)) }, properties: { type: 'road', highway: 'residential', name: id } });
const N = [0, 100, 200, 300];
// 4 × 4 ızgara, 100 m aralık
const roads = () => [...N.map((y) => line(`h${y}`, ...N.map((x) => [x, y]))), ...N.map((x) => line(`v${x}`, ...N.map((y) => [x, y])))];
const buildings = () => N.flatMap((x) => N.map((y) => ({ type: 'Feature', id: `b${x}-${y}`, properties: { floors: 3 },
  geometry: { type: 'Polygon', coordinates: [[[x + 8, y + 8], [x + 16, y + 8], [x + 16, y + 16], [x + 8, y + 16], [x + 8, y + 8]].map((p) => at(...p))] } })));
const close = (id, x, y) => ({ wayId: id, lonLat: at(x, y) });
const link = (a, b) => ({ fromLonLat: at(...a), toLonLat: at(...b) });
const setup = (list = roads()) => { const g = buildRoadGraph(list, { pruneToMainComponent: false }); return { g, weights: nodeWeights(g, buildings()).weights }; };
const build = (opts, list) => { const { g, weights } = setup(list); let rejected; const sc = buildScenarios(g, weights, { auto: false, externalShare: 0, onRejected: (r) => { rejected = r; }, ...opts }); return { g, weights, sc, rejected }; };

test('birden çok kapatma ve yeni yol: S1 bütün kapatmalar, S2 bütün yollar, S3 ikisi birlikte', () => {
  const closeAt = [close('h100', 150, 100), close('v200', 200, 250)], connector = [link([0, 150], [100, 150]), link([200, 50], [300, 50])];
  const { g, sc, rejected } = build({ closeAt, connector });
  assert.deepEqual(Object.keys(sc), ['S0', 'S1', 'S2', 'S3']);
  assert.deepEqual(rejected, { closures: [], connectors: [] });
  assert.equal(sc.S1.closure.items.length, 2); assert.equal(sc.S1.graph.edges.length, g.edges.length - 4);
  assert.ok(Math.abs(sc.S1.closure.lengthM - 200) < 1);
  assert.deepEqual([...new Set(sc.S2.graph.edges.map((e) => e.wayId).filter((w) => /^connector/.test(w)))], ['connector', 'connector-2']);
  assert.equal(new Set(sc.S2.graph.edges.map((e) => e.id)).size, sc.S2.graph.edges.length, 'kenar kimlikleri tekil');
  assert.equal(sc.S3.graph.edges.length, sc.S2.graph.edges.length - 4);
  assert.equal(sc.S3.graph.baseNodeCount, g.nodes.length); assert.equal(sc.S3.demandGraph, g);
  const shapes = scenarioShapes(sc.S3);
  assert.deepEqual([...new Set(shapes.closure.map((f) => f.properties.index))], [0, 1]); assert.equal(shapes.connectors.length, 2);
});

test('yeni yolun böldüğü sokak kapatılınca iki yarısı da kapanır', () => {
  const { sc } = build({ closeAt: [close('v0', 0, 170)], connector: [link([0, 150], [100, 150])] });
  assert.ok(sc.S2.graph.edges.some((e) => e.splitOf && e.wayId === 'v0'));
  assert.ok(!sc.S3.graph.edges.some((e) => e.splitOf && e.wayId === 'v0'));
});

test('kapatmalar tek tek uygun olsa da birlikte ağı bölüyorsa sonuncusu atlanır ve bildirilir', () => {
  // (100,100) kavşağının dört sokağından üçü kapanabilir; dördüncüsü de kapanırsa kavşağa ulaşılamaz
  const { sc, rejected } = build({ closeAt: [close('h100', 50, 100), close('h100', 150, 100), close('v100', 100, 50), close('v100', 100, 150), close('h100', 50, 100)] });
  assert.deepEqual(sc.S1.closure.items.map((c) => c.index), [0, 1, 2]);
  assert.equal(rejected.closures[0].index, 3); assert.equal(rejected.closures[0].disconnects, true);
  assert.equal(rejected.closures[1].duplicate, true);
});

test('tek başına ağı bölen kapatma, yeni yol alternatif sağlıyorsa S3 içinde kurulur', () => {
  const list = [...roads(), line('cikmaz', [300, 300], [400, 300])];
  const { sc, rejected } = build({ closeAt: [close('cikmaz', 350, 300)], connector: [link([300, 200], [400, 300])] }, list);
  assert.ok(!sc.S1 && sc.S2 && sc.S3);
  assert.equal(rejected.closures[0].onlyWithLinks, true);
});

test('motor: S3 kurulamıyorsa kurulabilen senaryoya geçer; tek değerli eski ayar da çalışır', () => {
  const run = (msg) => { const out = []; createSimController((m) => out.push(m)).handle({ type: 'init', profile: 'advanced', roads: roads(), buildings: buildings(), auto: false, rate: 0.5, ...msg }); return out.find((m) => m.type === 'ready'); };
  const bad = run({ scenario: 'S3', closeAt: [close('h100', 150, 100)], connector: [link([-300, -300], [100, 100])] });
  assert.equal(bad.scenario, 'S1'); assert.equal(bad.rejected.connectors[0].problem, 'far'); assert.equal(bad.connectorRejected.problem, 'far');
  const ok = run({ scenario: 'S3', closeAt: close('h100', 150, 100), connector: link([0, 150], [100, 150]) });
  assert.equal(ok.scenario, 'S3'); assert.ok(ok.scenarios.S3.closure && ok.scenarios.S3.connector);
});

test('etki ölçümü S3 ağında: kapalı sokak akışsız, iki yeni yol ayrı satır', () => {
  const { sc, weights } = build({ closeAt: [close('h100', 150, 100), close('v200', 200, 250)], connector: [link([0, 100], [100, 200]), link([200, 0], [300, 100])] });
  const r = measureClosureImpact({ s0: sc.S0, s1: sc.S3, weights, closure: sc.S3.closure, densities: { medium: 0.6 }, seeds: [1, 2], warmup: 20, measure: 120, simOptions: { externalShare: 0 } });
  const closed = r.flows.medium.filter((f) => f.closed);
  assert.ok(closed.length >= 1 && closed.every((f) => f.s1 === 0 && ['h100', 'v200'].includes(f.name)));
  assert.equal(r.flows.medium.filter((f) => f.name === 'Yeni yol').length, 2);
});

test('liste işlemleri: ekle, tek tek kaldır; senaryo değişikliklere uyar; kapalı sokağa tıklama sırasını verir', () => {
  let s = { closeAt: null, connector: null };
  s = addClosure(s, 'a'); assert.equal(s.scenario, 'S1');
  s = addClosure(s, 'b'); s = addLink(s, 'y'); assert.equal(s.scenario, 'S3'); assert.deepEqual(s.closeAt, ['a', 'b']);
  s = removeClosure(s, 0); assert.deepEqual(s.closeAt, ['b']);
  s = removeLink(s, 0); assert.equal(s.connector, null); assert.equal(s.scenario, 'S1');
  assert.equal(clearChanges().scenario, 'S0');
  const { sc } = build({ closeAt: [close('h100', 150, 100), close('v200', 200, 250)] }), { closure } = scenarioShapes(sc.S1);
  assert.equal(closedIndexAt(closure, roads(), at(200, 240)), 1); assert.equal(closedIndexAt(closure, roads(), at(50, 200)), null);
  assert.equal(closedIndexAt(closure, roads(), at(150, 109)), 0);
});

test('birlikte ölçümde kapatmanın ve yeni yolun payı ayrı, her değişikliğin kendi trafiği yazılır; kayıt ve rapor bundan kurulur', () => {
  const { sc, weights } = build({ closeAt: [close('h100', 150, 100)], connector: [link([0, 100], [100, 200]), link([200, 0], [300, 100])] });
  const seen = [], densities = { medium: 0.6 }, opts = { s0: sc.S0, weights, densities, seeds: [1, 2, 3], warmup: 20, measure: 120, simOptions: { externalShare: 0 } };
  const r = measureClosureImpact({ ...opts, s1: sc.S3, closure: sc.S3.closure, connector: sc.S3.connector, parts: { S1: sc.S1, S2: sc.S2 }, onRun: (p) => seen.push(p) });
  assert.equal(seen.length, 12); assert.deepEqual([seen.at(-1).done, seen.at(-1).total], [12, 12]);
  // Payların ölçümü, aynı senaryonun tek başına ölçümüyle aynı
  const alone = measureClosureImpact({ ...opts, s1: sc.S1, closure: sc.S1.closure });
  assert.deepEqual(r.parts.S1.medium.metrics, alone.perDensity.medium.metrics);
  assert.ok(r.changes.medium.closures[0].before > 0); assert.deepEqual(r.changes.medium.connectors.map((c) => c.index), [0, 1]);
  assert.equal(r.changes.medium.connectors[0].after, Math.max(...r.flows.medium.filter((f) => f.name === 'Yeni yol' && f.path.some(([x]) => Math.abs(x - LON) < 1e-9)).map((f) => f.s1)));

  const rec = buildExperiment({ transfer: null, roads: roads(), buildings: buildings(), regionName: 'Deneme <b>', settings: { closeAt: [1], connector: [1, 2] }, target: 'S3', scenario: sc.S3, result: r });
  assert.equal(rec.name, 'Deneme <b> · 1 kapatma + 2 yeni yol'); assert.equal(rec.payload.area.ring.length, 5);
  const back = JSON.parse(JSON.stringify({ ...rec, created_at: '2026-12-25T10:00:00Z' })); // sunucuya gidip gelen hali
  const html = experimentHtml(back);
  assert.ok(!html.includes('<b> ·') && !/NaN|undefined|Infinity/.test(html));
  for (const t of ['Önce · mevcut ağ', 'Yeni yol 2', 'Yalnız kapatmalar', 'Birlikte', 'h100']) assert.ok(html.includes(t), t);
  assert.equal(sourceRows(alone, 'S1', 'medium').length, 0); assert.equal(metricRows(alone.perDensity.medium).length, 5);
  assert.equal(impactRuns('S3', sc), 120); assert.equal(impactRuns('S1', sc), 60);
});
