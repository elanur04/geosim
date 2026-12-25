// Trafik kuralları: OSM dönüş yasakları, otoyol giriş/çıkışı, yolun ortasında geri dönüş yasağı ve viraj hızı.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { shortestRoute, shortestRouteByTurns } from '../src/simulation/routing.js';
import { movementRules } from '../src/simulation/turnRules.js';
import { Simulation, bendSpeed } from '../src/simulation/engine.js';
import { angleDiff } from '../src/simulation/junctions.js';

const LON0 = 28.98, LAT0 = 41.04;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (xm, ym) => [LON0 + xm * DX, LAT0 + ym * DY];
const road = (id, pts, nodes, extra = {}) => ({ type: 'Feature', id: `osm_way_${id}`, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes, ...extra } });
const opts = { pruneToMainComponent: false };
const nodeOf = (g, osm) => g.nodes.findIndex((n) => n.id === `n${osm}`);
const edgeOf = (g, osmId, fromOsm, toOsm) => g.edges.findIndex((e) => e.osmId === osmId && e.from === nodeOf(g, fromOsm) && e.to === nodeOf(g, toOsm));

test('OSM dönüş yasağı (no_left_turn): rota yasak hareketi yapmaz, bloğun etrafından dolaşır', () => {
  // Ana cadde (1) batıdan doğuya; 5 numaralı kavşakta kuzeye sola dönüş yasak. Kuzeydeki 9 düğümüne başka yoldan gidilir.
  const roads = [
    road(1, [[0, 0], [100, 0], [200, 0]], [4, 5, 6], { highway: 'secondary', turn_restrictions: [{ via: 5, to: 2, kind: 'no_left_turn' }] }),
    road(2, [[100, 0], [100, 100]], [5, 9]),
    road(3, [[200, 0], [200, 100]], [6, 10]),
    road(4, [[100, 100], [200, 100]], [9, 10]),
  ];
  const g = buildRoadGraph(roads, opts), rules = movementRules(g);
  assert.equal(rules.count, 1);
  const from = edgeOf(g, 1, 4, 5), left = edgeOf(g, 2, 5, 9);
  assert.equal(rules.forbidden(from, left), 'restriction');
  const naive = shortestRoute(g, nodeOf(g, 4), nodeOf(g, 9));
  assert.deepEqual(naive.edges, [from, left], 'kuralsız Dijkstra yasak sola dönüşü kullanırdı');
  const legal = shortestRouteByTurns(g, nodeOf(g, 4), nodeOf(g, 9), rules);
  assert.ok(!legal.edges.some((e, i) => i > 0 && rules.forbidden(legal.edges[i - 1], e)), 'yasak hareket yok');
  assert.ok(legal.edges.includes(edgeOf(g, 4, 10, 9)), 'doğudaki sokaktan dolaşır');
});

test('only_straight_on: o yaklaşımdan yalnız düz gidilir', () => {
  const roads = [
    road(1, [[0, 0], [100, 0]], [1, 2], { turn_restrictions: [{ via: 2, to: 3, kind: 'only_straight_on' }] }),
    road(3, [[100, 0], [200, 0]], [2, 3]),
    road(4, [[100, 0], [100, 100]], [2, 4]),
  ];
  const g = buildRoadGraph(roads, opts), rules = movementRules(g);
  const a = edgeOf(g, 1, 1, 2);
  assert.equal(rules.forbidden(a, edgeOf(g, 3, 2, 3)), null);
  assert.equal(rules.forbidden(a, edgeOf(g, 4, 2, 4)), 'restriction');
});

test('otoyol: bağlantı yolu dışından girilmez / çıkılmaz; bağlantı yolundan girilir', () => {
  const roads = [
    road(1, [[0, 0], [300, 0]], [1, 2], { highway: 'motorway' }),
    road(2, [[300, 0], [600, 0]], [2, 3], { highway: 'motorway' }),
    road(3, [[300, 0], [300, -100]], [2, 4], { highway: 'residential' }),
    road(4, [[200, -60], [300, 0]], [5, 2], { highway: 'motorway_link', oneway: 'yes' }),
  ];
  const g = buildRoadGraph(roads, opts), rules = movementRules(g);
  const mw = edgeOf(g, 1, 1, 2);
  assert.equal(rules.forbidden(mw, edgeOf(g, 3, 2, 4)), 'motorway', 'otoyoldan mahalle sokağına doğrudan çıkılmaz');
  assert.equal(rules.forbidden(edgeOf(g, 3, 4, 2), edgeOf(g, 2, 2, 3)), 'motorway', 'mahalle sokağından otoyola doğrudan girilmez');
  assert.equal(rules.forbidden(edgeOf(g, 4, 5, 2), edgeOf(g, 2, 2, 3)), null, 'bağlantı yolundan girilir');
  assert.equal(rules.forbidden(mw, edgeOf(g, 2, 2, 3)), null);
});

test('geri dönüş: yolun ortasında ve ana yolda yasak, çıkmaz sonunda serbest, ara sokak kavşağında yalnız başka yol yoksa', () => {
  const roads = [
    road(1, [[0, 0], [100, 0], [200, 0]], [1, 2, 3]),            // 2: yolun ortası (iki komşu)
    road(2, [[200, 0], [300, 0]], [3, 4]),                         // 4: çıkmaz
    road(3, [[200, 0], [200, 100]], [3, 5]),
    road(4, [[200, 0], [200, -100]], [3, 6], { highway: 'primary' }),
  ];
  const g = buildRoadGraph(roads, opts), rules = movementRules(g);
  // Yolun ortasındaki düğümde (2) geri dönüş: 1 numaralı yolun 1→2 kenarı ile 2→1 kenarı aynı yolun iki yönü
  const mid = g.edges.findIndex((e) => e.to === nodeOf(g, 2) && e.from === nodeOf(g, 1));
  const back = g.edges.findIndex((e) => e.from === nodeOf(g, 2) && e.to === nodeOf(g, 1));
  if (nodeOf(g, 2) >= 0) assert.equal(rules.forbidden(mid, back), 'uturn');
  assert.equal(rules.forbidden(edgeOf(g, 2, 3, 4), edgeOf(g, 2, 4, 3)), null, 'çıkmazda döner');
  assert.equal(rules.forbidden(edgeOf(g, 4, 6, 3), edgeOf(g, 4, 3, 6)), 'uturn', 'ana yolda kavşakta geri dönüş yok');
  const minor = rules.penalty(edgeOf(g, 3, 5, 3), edgeOf(g, 3, 3, 5));
  assert.ok(minor > 0 && Number.isFinite(minor), 'ara sokak kavşağında caydırıcı ceza');
});

test('canlı simülasyon: araçlar yasak dönüş ve yolun ortasında geri dönüş yapmaz', () => {
  const roads = [];
  let id = 1;
  // 3x3 ızgara; ortadaki kavşakta doğuya giden ana caddeden kuzeye sola dönüş yasak
  for (let r = 0; r < 3; r++) roads.push(road(id++, [0, 1, 2].map((c) => [c * 120, r * 120]), [0, 1, 2].map((c) => 100 + r * 10 + c),
    r === 1 ? { highway: 'secondary', turn_restrictions: [{ via: 111, to: 5, kind: 'no_left_turn' }] } : {}));
  for (let c = 0; c < 3; c++) roads.push(road(id++, [0, 1, 2].map((r) => [c * 120, r * 120]), [0, 1, 2].map((r) => 100 + r * 10 + c)));
  // Not: osm_id 5 = ortadaki dikey yol (c = 1)
  const g = buildRoadGraph(roads, { boundary: 'auto' });
  const rules = movementRules(g);
  assert.ok(rules.count >= 1);
  const weights = g.nodes.map(() => 1);
  const sim = new Simulation(g, weights, { rate: 0.6, seed: 202601, warmup: 10, measure: 240 });
  const last = new Map();
  let moves = 0;
  while (!sim.finished) {
    sim.step();
    for (let ei = 0; ei < sim.queues.length; ei++) for (const q of sim.queues[ei]) for (const v of q) {
      const p = last.get(v.id);
      if (p != null && p !== ei) { moves++; assert.equal(rules.forbidden(p, ei), null, `araç ${v.id}: ${p} → ${ei} yasak hareket`); }
      last.set(v.id, ei);
    }
  }
  assert.ok(moves > 50, `yeterli hareket gözlenmeli (${moves})`);
});

test('viraj hızı: keskin kırılma yavaş, hafif kıvrım serbest; araç kırılmada yön sıçratmaz', () => {
  assert.equal(bendSpeed(10 * Math.PI / 180, 20), Infinity);
  assert.ok(bendSpeed(90 * Math.PI / 180, 16) < 6, 'dik köşe ≈ 20 km/sa altında');
  assert.ok(bendSpeed(45 * Math.PI / 180, 20) > bendSpeed(90 * Math.PI / 180, 20));
  // L biçimli tek yol (köşe kavşak değil, yolun kendi geometrisi)
  const g = buildRoadGraph([road(1, [[0, 0], [150, 0], [150, 150]], [1, 2, 3])], { pruneToMainComponent: false });
  const ei = g.edges.findIndex((e) => e.from === nodeOf(g, 1));
  const sim = new Simulation(g, g.nodes.map(() => 1), { rate: 0.001, seed: 1, warmup: 0, measure: 60 });
  const veh = { id: 1, route: [ei], routeIdx: 0, lane: 0, pos: 0, v: 13.9, created: 0, entered: 0, freeFlow: 1, traveled: 0, distance: 0, waitSince: null, edge: ei, nextReroute: Infinity };
  sim.queues[ei][0].push(veh);
  let minAtCorner = Infinity, prevH = null, maxTurn = 0;
  while (sim.queues[ei][0].length && sim.t < 60) {
    sim.step();
    if (!sim.queues[ei][0].length) break;
    if (Math.abs(veh.pos - 150) < 3) minAtCorner = Math.min(minAtCorner, veh.v);
    const h = sim.positions().data[2];
    if (prevH != null && veh.v > 1) maxTurn = Math.max(maxTurn, Math.abs(angleDiff(prevH, h)));
    prevH = h;
  }
  assert.ok(minAtCorner < 7, `köşeye yavaşlayarak girer (${minAtCorner.toFixed(1)} m/sn)`);
  assert.ok(maxTurn < 25, `bir adımda en çok ${maxTurn.toFixed(1)}° döner`);
});

test('karar özeti: küçük / dikkat / riskli kapatma ve yeni yol yorumları', async () => {
  const { impactVerdict } = await import('../src/simulation/impact.js');
  const d = (rel, ci, spill = 0, done = 0) => ({ metrics: {
    meanTravelTimeS: { s0: { mean: 100 }, s1: { mean: 100 * (1 + rel) }, diff: { mean: 100 * rel, ci95: ci } },
    spillStreets: { diff: { mean: spill } }, completionRate: { diff: { mean: done } } } });
  assert.equal(impactVerdict(d(0.01, [-1, 3])).tone, 'good');
  assert.equal(impactVerdict(d(0.08, [5, 11])).tone, 'warn');
  assert.equal(impactVerdict(d(0.25, [20, 30])).tone, 'bad');
  assert.equal(impactVerdict(d(0.02, [1, 3], 0, -0.05)).tone, 'bad', 'tamamlanma düşüşü riskli');
  assert.equal(impactVerdict(d(-0.06, [-8, -4]), 'connector').tone, 'good');
  assert.equal(impactVerdict(d(0.0, [-1, 1]), 'connector').tone, 'flat');
  assert.equal(impactVerdict(null), null);
});
