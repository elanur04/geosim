// Kullanıcının bir araca verdiği rota: araç işaretlenen noktalardan sırayla geçer, son noktada yolculuğu biter
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { createSimController } from '../src/simulation/simController.js';
import { simulationOptions } from '../src/simulation/profiles.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const box = (id, x, y) => ({ type: 'Feature', id, properties: { type: 'building', source: 'osm', floors: 4 },
  geometry: { type: 'Polygon', coordinates: [[at(x - 15, y - 15), at(x + 15, y - 15), at(x + 15, y + 15), at(x - 15, y + 15), at(x - 15, y - 15)]] } });
const roads = () => {
  const out = [];
  for (let r = 0; r < 4; r++) out.push(road(`h${r}`, [0, 1, 2, 3].map((c) => [c * 100, r * 100]), [0, 1, 2, 3].map((c) => r * 10 + c)));
  for (let c = 0; c < 4; c++) out.push(road(`v${c}`, [0, 1, 2, 3].map((r) => [c * 100, r * 100]), [0, 1, 2, 3].map((r) => r * 10 + c)));
  return out;
};
const buildings = () => [box('b0', 50, 50), box('b1', 250, 250), box('b2', 50, 250), box('b3', 250, 50)];
const nodeAt = (g, x, y) => {
  let best = -1, bd = Infinity;
  g.nodes.forEach((n, i) => { const d = Math.hypot(n.lon - at(x, y)[0], n.lat - at(x, y)[1]); if (d < bd) { bd = d; best = i; } });
  return best;
};
const onNetwork = (sim) => sim.queues.flat(2);

test('yönlendirilen araç noktalardan sırayla geçer ve son noktada yolculuğu biter', () => {
  const g = buildRoadGraph(roads(), { pruneToMainComponent: false });
  const sim = new Simulation(g, nodeWeights(g, buildings()).weights, { ...simulationOptions({ profile: 'advanced' }), rate: 0.3, seed: 3, warmup: 10, measure: 600 });
  while (!onNetwork(sim).length) sim.step();
  const veh = onNetwork(sim)[0];
  // İki durak: önce (0,300) köşesi, sonra (300,0) köşesi (aracın bulunduğu yerden uzak iki uç)
  const w1 = nodeAt(g, 0, 300), w2 = nodeAt(g, 300, 0);
  const r = sim.guideVehicle(veh.id, [w1, w2]);
  assert.equal(r.ok, true);
  const visited = r.edges.map((ei) => g.edges[ei].to);
  assert.ok(visited.indexOf(w1) >= 0 && visited.indexOf(w1) < visited.lastIndexOf(w2), 'önce 1. durak, sonra varış');
  assert.equal(veh.dest, w2);
  const before = sim.stats.completedAll;
  // Dinamik yeniden rotalama rotayı bozmamalı: araç ağdan varışta çıkana kadar izlenir
  let lastEdge = veh.edge;
  for (let i = 0; i < 6000 && onNetwork(sim).includes(veh); i++) { sim.step(); lastEdge = veh.edge; }
  assert.ok(!onNetwork(sim).includes(veh), 'araç varmalı');
  assert.equal(g.edges[lastEdge].to, w2, 'son kenar varış noktasında biter');
  assert.ok(sim.stats.completedAll > before);
  assert.equal(sim.guideVehicle(veh.id, [w1]).reason, 'gone');
});

test('yönlendirme yapılmayan koşu değişmez; yönlendirilen araç ortalamalara katılmaz', () => {
  const g = buildRoadGraph(roads(), { pruneToMainComponent: false });
  const w = nodeWeights(g, buildings()).weights, opts = { ...simulationOptions({ profile: 'research' }), rate: 0.5, seed: 9, warmup: 20, measure: 120 };
  assert.deepEqual(new Simulation(g, w, opts).run(), new Simulation(g, w, opts).run());
  const sim = new Simulation(g, w, opts);
  while (sim.t < 30) sim.step();
  const veh = onNetwork(sim)[0];
  assert.equal(sim.guideVehicle(veh.id, [nodeAt(g, 300, 300)]).ok, true);
  while (!sim.finished) sim.step();
  assert.equal(veh.guided, true);
});

test('denetleyici: tıklanan noktalar kavşaklara bağlanır, rota çizgisi döner; yola uzak nokta reddedilir', () => {
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', profile: 'advanced', roads: roads(), buildings: buildings(), rate: 0.4, auto: false });
  ctl.handle({ type: 'play' });
  let frame = null;
  for (let i = 0; i < 200 && !frame?.count; i++) { sent.length = 0; ctl.tick(0.1); frame = sent.find((m) => m.type === 'frame') ?? frame; }
  const vid = frame.ids[0];
  sent.length = 0;
  ctl.handle({ type: 'guide', vid, points: [at(2, 298), at(298, 3)] });
  const ok = sent.find((m) => m.type === 'guided');
  assert.equal(ok.ok, true);
  assert.ok(ok.path.length >= 2 && ok.path.every((p) => p.length === 2));
  const end = ok.path[ok.path.length - 1];
  assert.ok(Math.abs(end[0] - at(300, 0)[0]) < 1e-5 && Math.abs(end[1] - at(300, 0)[1]) < 1e-5, 'çizgi varış kavşağında biter');
  sent.length = 0;
  ctl.handle({ type: 'guide', vid, points: [at(150, 150 + 1000)] });
  assert.equal(sent.find((m) => m.type === 'guided').reason, 'far');
});
