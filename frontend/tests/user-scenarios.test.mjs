// Arayüzde senaryoları yalnız kullanıcı kurar: sistem kendiliğinden yol kapatmaz ya da yol eklemez
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { buildScenarios, checkConnector } from '../src/simulation/scenarios.js';
import { createSimController } from '../src/simulation/simController.js';
import { Simulation } from '../src/simulation/engine.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const box = (id, x, y) => ({ type: 'Feature', id, properties: { type: 'building', source: 'osm', floors: 4 },
  geometry: { type: 'Polygon', coordinates: [[at(x - 15, y - 15), at(x + 15, y - 15), at(x + 15, y + 15), at(x - 15, y + 15), at(x - 15, y - 15)]] } });

// 4×4 ızgara (100 m); (250, 50) bloğunda bina var
const roads = () => {
  const out = [];
  for (let r = 0; r < 4; r++) out.push(road(`h${r}`, [0, 1, 2, 3].map((c) => [c * 100, r * 100]), [0, 1, 2, 3].map((c) => r * 10 + c)));
  for (let c = 0; c < 4; c++) out.push(road(`v${c}`, [0, 1, 2, 3].map((r) => [c * 100, r * 100]), [0, 1, 2, 3].map((r) => r * 10 + c)));
  return out;
};
const buildings = () => [box('b0', 250, 50), box('b1', 50, 250), box('b2', 150, 150)];
const setup = () => {
  const g = buildRoadGraph(roads(), { pruneToMainComponent: false });
  return { g, weights: nodeWeights(g, buildings()).weights };
};

test('öneri kapalıyken kullanıcı seçmedikçe yalnız S0 kurulur', () => {
  const { g, weights } = setup();
  assert.deepEqual(Object.keys(buildScenarios(g, weights, { auto: false, buildings: buildings(), externalShare: 0 })), ['S0']);
  // Kullanıcı yalnız yol kapatırsa S2 kendiliğinden eklenmez
  const sc = buildScenarios(g, weights, { auto: false, closeAt: { wayId: 'h1', lonLat: at(150, 102) }, buildings: buildings(), externalShare: 0 });
  assert.ok(sc.S1 && !sc.S2);
});

test('kullanıcının çizdiği yeni yol en yakın kavşaklara bağlanır ve S2 olur', () => {
  const { g, weights } = setup();
  // (0,100) – (100,200) bloğunun köşegeni: bina yok, yolu kesmiyor; tıklamalar kavşaktan birkaç metre sapık
  const connector = { fromLonLat: at(4, 103), toLonLat: at(97, 196) };
  const sc = buildScenarios(g, weights, { auto: false, connector, buildings: buildings(), externalShare: 0 });
  const c = sc.S2.connector;
  assert.equal(c.manual, true);
  assert.ok(Math.abs(c.euclidM - Math.hypot(100, 100)) < 1);
  assert.ok(Math.abs(c.networkM - 200) < 1 && c.detour > 1.4);
  assert.equal(sc.S2.graph.edges.length, g.edges.length + 2); // iki yönlü
  assert.ok(!sc.S1);
});

test('mantıksız çizim reddedilir ve nedeni bildirilir', () => {
  const { g } = setup();
  const why = (a, b) => checkConnector(g, at(...a), at(...b), { buildings: buildings() }).problem;
  assert.equal(why([200, 0], [300, 100]), 'buildings'); // binanın içinden
  assert.equal(why([0, 0], [200, 100]), 'roads');       // x = 100 yolunu kavşaksız kesiyor
  assert.equal(why([0, 0], [100, 0]), 'adjacent');      // zaten bağlı
  assert.equal(why([0, 0], [3, 2]), 'same');
  assert.equal(why([-200, -200], [100, 100]), 'far');
  assert.equal(why([0, 100], [100, 200]), null);
});

test('arayüz motoru: öneri yok; reddedilen yeni yolun nedeni hazır mesajında', () => {
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', profile: 'research', roads: roads(), buildings: buildings(), auto: false, rate: 0.5 });
  const ready = sent.find((m) => m.type === 'ready');
  assert.deepEqual(Object.keys(ready.scenarios), ['S0']);
  assert.equal(ready.connectorRejected, null);
  const sent2 = [], ctl2 = createSimController((m) => sent2.push(m));
  ctl2.handle({ type: 'init', profile: 'research', roads: roads(), buildings: buildings(), auto: false, rate: 0.5,
    connector: { fromLonLat: at(200, 0), toLonLat: at(300, 100) } });
  const r2 = sent2.find((m) => m.type === 'ready');
  assert.equal(r2.scenarios.S2, undefined);
  assert.equal(r2.connectorRejected.problem, 'buildings');
});

test('serbest çizilen yol ara noktalardan geçer; ara noktalar kavşağa çekilmez', () => {
  const { g, weights } = setup();
  const via = [at(20, 170), at(70, 130)];
  const connector = { fromLonLat: at(2, 101), toLonLat: at(99, 198), via };
  const sc = buildScenarios(g, weights, { auto: false, connector, buildings: buildings(), externalShare: 0 });
  const c = sc.S2.connector;
  assert.deepEqual(c.via, via);
  assert.equal(c.pathLonLat.length, 4);
  assert.ok(c.lengthM > c.euclidM + 20, 'eğri yol düz çizgiden uzun');
  const added = sc.S2.graph.edges.filter((e) => e.wayId === 'connector');
  assert.equal(added.length, 2);
  assert.equal(added[0].pts.length, 4);
  assert.ok(Math.abs(added[0].length - c.lengthM) < 0.01 && Math.abs(added[0].cum.at(-1) - c.lengthM) < 0.01);
  assert.deepEqual(added[1].pts, [...added[0].pts].reverse());
  // Ara nokta başka bir yolu kesecek şekilde seçilirse reddedilir; aynı iki kavşak ara noktayla artık "bağlı" sayılmaz
  assert.equal(checkConnector(g, at(0, 100), at(100, 200), { buildings: buildings(), via: [at(150, 150)] }).problem, 'roads');
  assert.equal(checkConnector(g, at(0, 0), at(100, 0), { buildings: buildings(), via: [at(50, 40)] }).problem, null);
});

test('yeni yol sokağın ortasına bağlanabilir: sokak bölünür, yeni kavşak oluşur', () => {
  const { g, weights } = setup();
  // x=0 sokağının y=150 noktası ile x=100 sokağının y=150 noktası (ikisi de kavşak değil)
  const c = checkConnector(g, at(1, 150), at(102, 152), { buildings: buildings() });
  assert.equal(c.problem, null);
  assert.ok(c.fromSplit && c.toSplit);
  assert.ok(Math.abs(c.lengthM - 100) < 1);
  const sc = buildScenarios(g, weights, { auto: false, connector: { fromLonLat: at(1, 150), toLonLat: at(102, 152) }, buildings: buildings(), externalShare: 0 });
  const s2 = sc.S2.graph;
  assert.equal(s2.nodes.length, g.nodes.length + 2);
  assert.equal(s2.edges.length, g.edges.length + 4 + 2); // iki sokak × iki yön bölündü + yeni yol iki yön
  assert.equal(s2.baseNodeCount, g.nodes.length);
  // Eski düğüm numaraları ve konumları aynı (talep S0 numaralarıyla üretilir)
  g.nodes.forEach((n, i) => assert.equal(s2.nodes[i].x, n.x));
  // Bölünen yarılar toplamı eski uzunluğa eşit ve hepsi S0 kenarına bağlı
  const halves = s2.edges.filter((e) => e.splitOf);
  assert.equal(halves.length, 8);
  const byOrig = new Map();
  for (const e of halves) byOrig.set(e.splitOf.id, (byOrig.get(e.splitOf.id) ?? 0) + e.length);
  for (const [id, len] of byOrig) assert.ok(Math.abs(len - g.edges.find((e) => e.id === id).length) < 1e-6);
  // Araçlar yeni kavşaktan geçebilir: simülasyon hatasız koşar
  const sim = new Simulation(s2, weights, { rate: 0.5, seed: 202601, warmup: 10, measure: 60, demandGraph: g });
  const r = sim.run();
  assert.ok(r.entered > 0);
});

test('kavşağın yakınında bitirilen yol eskisi gibi kavşağa bağlanır; köprünün ortasına bağlanılmaz', () => {
  const { g } = setup();
  const c = checkConnector(g, at(4, 103), at(97, 196), { buildings: buildings() });
  assert.equal(c.fromSplit, null);
  assert.equal(c.toSplit, null);
  const bridged = roads().map((r) => (r.id === 'v0' ? { ...r, properties: { ...r.properties, bridge: 'yes', layer: 1 } } : r));
  const gb = buildRoadGraph(bridged, { pruneToMainComponent: false });
  const cb = checkConnector(gb, at(1, 150), at(102, 152), { buildings: buildings() });
  assert.equal(cb.problem, 'far', 'köprünün ortası bölünmez; yakında başka sokak/kavşak yok');
});

test('eksik yol: elle çizilen yolun uçları sokağa oturur ve OSM düğümlü ağa gerçekten bağlanır', async () => {
  const { snapEnds } = await import('../src/app/streetTools.js');
  const { buildRoadGraph } = await import('../src/simulation/roadGraph.js');
  const line = (id, coordinates, osm_nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates }, properties: { type: 'road', highway: 'residential', ...(osm_nodes ? { osm_nodes } : {}) } });
  // U biçimli mahalle: iki paralel sokak (yaklaşık 110 m arayla) bir ucundan bağlı
  const roads = [line('a', [[28, 41], [28.003, 41]], [1, 2]), line('b', [[28, 41.001], [28.003, 41.001]], [3, 4]), line('c', [[28, 41], [28, 41.001]], [1, 3])];
  const drawn = [[28.002, 41.00004], [28.00203, 41.0005], [28.002, 41.00095]]; // iki uç da sokağa 4–6 m uzakta
  const { path, joined } = snapEnds(drawn, roads);
  assert.equal(joined, 2);
  assert.deepEqual(path[1], drawn[1], 'aradaki noktalar değişmez');
  const nodes = (extra) => buildRoadGraph([...roads, ...extra], { pruneToMainComponent: false }).nodes.length;
  const degree3 = (p) => { const g = buildRoadGraph([...roads, line('yeni', p)], { pruneToMainComponent: false }); return g.out.filter((o) => o.length === 3).length; };
  assert.ok(nodes([line('yeni', path)]) > nodes([]));
  assert.equal(degree3(path), 2, 'iki yeni T kavşağı oluşur');
  assert.equal(degree3(drawn), 0, 'uçlar oturtulmazsa ağa bağlanmaz');
  assert.equal(snapEnds([[28.01, 41.01], [28.011, 41.01]], roads).joined, 0);
});
