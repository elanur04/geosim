import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mulberry32, deriveSeed, exponential, SEEDS } from '../src/simulation/rng.js';
import { buildRoadGraph, closeEdges, addConnector, isDrivable, directionLanes, roadLevel } from '../src/simulation/roadGraph.js';
import { shortestRoute } from '../src/simulation/routing.js';
import { idmAcceleration, IDM_DEFAULTS } from '../src/simulation/idm.js';
import { nodeWeights, makeSampler, odWeights, makeOdSampler } from '../src/simulation/demand.js';
import { Simulation, DT } from '../src/simulation/engine.js';
import { buildScenarios, describe as stats } from '../src/simulation/scenarios.js';
import { graphOptions } from '../src/simulation/simController.js';

const LON0 = 32.34, LAT0 = 41.63;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (xm, ym) => [LON0 + xm * DX, LAT0 + ym * DY];
const road = (id, pts, extra = {}, nodes = null) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, ...(nodes ? { osm_nodes: nodes } : {}), ...extra } });
const square = (x, y, s = 10, props = {}) => ({ type: 'Feature', id: `b${x}_${y}`, properties: { type: 'building', source: 'osm', geometry_source: 'overpass', ...props },
  geometry: { type: 'Polygon', coordinates: [[at(x - s, y - s), at(x + s, y - s), at(x + s, y + s), at(x - s, y + s), at(x - s, y - s)]] } });

// 4x4 ızgara, 100 m aralık, OSM düğüm kimlikli çift yönlü yollar
function gridRoads(n = 4, step = 100) {
  const roads = [];
  for (let r = 0; r < n; r++) roads.push(road(`h${r}`, Array.from({ length: n }, (_, c) => [c * step, r * step]), {}, Array.from({ length: n }, (_, c) => r * 10 + c)));
  for (let c = 0; c < n; c++) roads.push(road(`v${c}`, Array.from({ length: n }, (_, r) => [c * step, r * step]), {}, Array.from({ length: n }, (_, r) => r * 10 + c)));
  return roads;
}
const gridBuildings = (n = 4, step = 100) => Array.from({ length: n * n }, (_, i) => square((i % n) * step + 20, Math.floor(i / n) * step + 20, 12, { floors: 4 }));

test('Mulberry32 aynı tohumda aynı diziyi üretir, akışlar bağımsızdır', () => {
  const a = mulberry32(SEEDS[0]), b = mulberry32(SEEDS[0]);
  for (let i = 0; i < 50; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); }
  assert.notEqual(deriveSeed(SEEDS[0], 0), deriveSeed(SEEDS[0], 1));
  assert.notEqual(mulberry32(SEEDS[0])(), mulberry32(SEEDS[1])());
  const r = mulberry32(1); let sum = 0; for (let i = 0; i < 20000; i++) sum += exponential(r, 0.5);
  assert.ok(Math.abs(sum / 20000 - 2) < 0.1); // ortalama 1/λ
});

test('ızgara grafı: 16 düğüm, 24 çift yönlü bağlantı = 48 yönlü kenar', () => {
  const g = buildRoadGraph(gridRoads());
  assert.equal(g.nodes.length, 16);
  assert.equal(g.edges.length, 48);
  assert.equal(g.report.largestNodeShare, 1);
  for (const e of g.edges) assert.ok(Math.abs(e.length - 100) < 0.5);
});

test('tek yön, yaya yolu ve özel erişim kuralları', () => {
  const roads = [
    road('a', [[0, 0], [100, 0]], { oneway: 'yes' }, [1, 2]),
    road('b', [[100, 0], [100, 100]], {}, [2, 3]),
    road('c', [[100, 100], [0, 0]], {}, [3, 1]),
    road('walk', [[0, 0], [0, 50]], { highway: 'footway' }, [1, 9]),
    road('priv', [[100, 100], [200, 100]], { access: 'private' }, [3, 8]),
    road('rev', [[0, 200], [100, 200]], { oneway: '-1' }, [20, 21]),
  ];
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  const has = (from, to) => g.edges.some((e) => g.nodes[e.from].id === `n${from}` && g.nodes[e.to].id === `n${to}`);
  assert.ok(has(1, 2) && !has(2, 1));
  assert.ok(has(21, 20) && !has(20, 21));
  assert.ok(!g.nodes.some((n) => ['n9', 'n8'].includes(n.id)));
});

test('Mapbox yedek katmanındaki raylı hatlar araç yolu sayılmaz', () => {
  for (const cls of ['major_rail', 'minor_rail', 'service_rail', 'aerialway', 'ferry', 'path', 'pedestrian']) {
    assert.equal(isDrivable({ class: cls }), false, cls);
  }
  for (const cls of ['street', 'street_limited', 'primary', 'service']) {
    assert.equal(isDrivable({ class: cls }), true, cls);
  }
});

test('köprü ile alt geçit ortak OSM düğümü yoksa bağlanmaz', () => {
  const roads = [
    road('flat', [[0, 100], [200, 100]], {}, [1, 2]),
    road('bridge', [[100, 0], [100, 200]], { bridge: 'yes', layer: '1' }, [3, 4]),
  ];
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  assert.equal(g.nodes.length, 4);
  assert.equal(g.report.components, 2); // iki ayrı çift yönlü yol, birbirine bağlı değil
});

test('kimliksiz yollar: geometrik kesişim ve T-bağlantı düğüm üretir, köprü üretmez', () => {
  const cross = buildRoadGraph([road('x', [[0, 0], [200, 0]]), road('y', [[100, -100], [100, 100]])], { pruneToMainComponent: false });
  assert.equal(cross.nodes.length, 5); // 4 uç + 1 kesişim
  assert.equal(cross.edges.length, 8);
  const tee = buildRoadGraph([road('x', [[0, 0], [200, 0]]), road('stem', [[100, 1], [100, 120]])], { pruneToMainComponent: false });
  assert.equal(tee.nodes.length, 4); // x'in iki ucu, T noktası ve sapağın serbest ucu
  const bridge = buildRoadGraph([road('x', [[0, 0], [200, 0]]), road('y', [[100, -100], [100, 100]], { bridge: 'yes', layer: '1' })], { pruneToMainComponent: false });
  assert.equal(bridge.nodes.length, 4);
});

test('en büyük güçlü bileşene budama: tek yönlü çıkmaz uç atılır', () => {
  const roads = [...gridRoads(3).filter((r) => r.id.startsWith('h') || r.id.startsWith('v')),
    road('sink', [[200, 200], [400, 200]], { oneway: 'yes' }, [22, 99])];
  const g = buildRoadGraph(roads);
  assert.equal(g.nodes.length, 9);
  assert.ok(g.report.droppedEdges >= 1);
  assert.ok(g.report.components > 1);
});

test('Dijkstra serbest akış süresi en kısa rotayı seçer', () => {
  const g = buildRoadGraph(gridRoads());
  const idx = (id) => g.nodes.findIndex((n) => n.id === `n${id}`);
  const r = shortestRoute(g, idx(0), idx(33));
  assert.equal(r.edges.length, 6);
  assert.ok(Math.abs(r.time - 600 / 13.9) < 0.5);
  assert.equal(shortestRoute(g, idx(0), idx(0)).edges.length, 0);
});

test('yol kapatma ve yeni bağlantı senaryo işlemleri', () => {
  const g = buildRoadGraph(gridRoads());
  const closed = closeEdges(g, new Set(['h0']));
  assert.equal(closed.edges.length, g.edges.length - 6);
  assert.equal(g.edges.length, 48); // özgün graf değişmez
  const idx = (id) => g.nodes.findIndex((n) => n.id === `n${id}`);
  const a = g.nodes[idx(0)], b = g.nodes[idx(33)];
  const linked = addConnector(g, [a.lon, a.lat], [b.lon, b.lat], { maxSnapM: 5 });
  assert.equal(linked.edges.length, 50);
  const r = shortestRoute(linked, idx(0), idx(33));
  assert.equal(r.edges.length, 1);
  assert.throws(() => addConnector(g, at(5000, 5000), at(0, 0)));
});

test('IDM: serbest yolda ivme a, durağan engel önünde fren, denge takip mesafesi', () => {
  assert.ok(Math.abs(idmAcceleration(0, 13.9, Infinity, 0) - IDM_DEFAULTS.a) < 1e-9);
  assert.ok(Math.abs(idmAcceleration(13.9, 13.9, Infinity, 0)) < 1e-9);
  assert.ok(idmAcceleration(13.9, 13.9, 20, 0) < -IDM_DEFAULTS.b);
  const sEq = (IDM_DEFAULTS.s0 + 10 * IDM_DEFAULTS.T) / Math.sqrt(1 - Math.pow(10 / 13.9, 4));
  assert.ok(Math.abs(idmAcceleration(10, 13.9, sEq, 10)) < 1e-6);
  // durağan engele yaklaşan araç çarpmadan durur
  let v = 13.9, x = 0; const wall = 150;
  for (let i = 0; i < 2000; i++) { const a = idmAcceleration(v, 13.9, wall - x, 0); v = Math.max(0, v + a * DT); x += v * DT; assert.ok(x <= wall); }
  assert.ok(v < 0.05 && wall - x >= IDM_DEFAULTS.s0 - 0.5);
});

test('talep ağırlığı: w_i = w_0 + Σ alan×kat, kat medyanı ve kat=1 duyarlılığı', () => {
  const g = buildRoadGraph(gridRoads());
  const b = [square(10, 10, 10, { floors: 4 }), square(190, 190, 10, { floors: 6 }), square(95, 5, 10), square(5000, 5000, 10, { floors: 4 })];
  const d = nodeWeights(g, b, { baseWeight: 1 });
  assert.equal(d.medianFloors, 4); // kat verisi olan binalar: 4, 6 ve uzaktaki 4 -> medyan 4
  assert.equal(d.buildings, 4);
  assert.equal(d.buildingsWithinRadius, 3); // 5 km uzaktaki bina hiçbir düğüme 75 m yakın değil
  const node0 = g.nodes.findIndex((n) => n.id === 'n0');
  assert.ok(d.weights[node0] > 1 + 400 * 4 * 0.99); // 20x20 m bina × 4 kat
  const one = nodeWeights(g, b, { floorsMode: 'one' });
  assert.equal(one.medianFloors, 1);
  assert.ok(one.weights[node0] < d.weights[node0]);
  const sample = makeSampler(d.weights);
  const counts = new Map(); const r = mulberry32(5);
  for (let i = 0; i < 20000; i++) { const k = sample(r()); counts.set(k, (counts.get(k) || 0) + 1); }
  const total = d.weights.reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(counts.get(node0) / 20000 - d.weights[node0] / total) < 0.02);
});

function setup() {
  const g = buildRoadGraph(gridRoads());
  return { g, demand: nodeWeights(g, gridBuildings()) };
}
// Izgarada kısayol yeri yok (en fazla 1,4 kat dolanma); uçları 100 m, yol üzerinden 340 m olan iki çıkmaz sokak eklenir
const stubRoads = () => [road('c1', [[100, 300], [100, 420]], {}, [31, 91]), road('c2', [[200, 300], [200, 420]], {}, [32, 92])];
function setupStubs() {
  const g = buildRoadGraph([...gridRoads(), ...stubRoads()]);
  return { g, demand: nodeWeights(g, gridBuildings()) };
}

test('simülasyon deterministik: aynı tohum aynı sonuç, farklı tohum farklı sonuç', () => {
  const { g, demand } = setup();
  const run = (seed) => new Simulation(g, demand.weights, { rate: 0.35, seed, warmup: 20, measure: 60 }).run();
  assert.deepEqual(run(SEEDS[0]), run(SEEDS[0]));
  assert.notDeepEqual(run(SEEDS[0]), run(SEEDS[1]));
});

test('seyrek trafikte gecikme oranı ~1 ve araçlar çakışmaz', () => {
  const { g, demand } = setup();
  const s = new Simulation(g, demand.weights, { rate: 0.05, seed: SEEDS[2], warmup: 30, measure: 300 }).run();
  assert.ok(s.completedInWindow > 5, `tamamlanan ${s.completedInWindow}`);
  assert.ok(s.meanDelayRatio >= 0.99 && s.meanDelayRatio < 1.5, `gecikme oranı ${s.meanDelayRatio}`);
  assert.equal(s.overlapEvents, 0);
  assert.equal(s.gridlock, false);
});

test('yoğunluk arttıkça hız düşer, süre ve gecikme artar (kilitlenme yok)', () => {
  const { g, demand } = setup();
  const run = (rate) => new Simulation(g, demand.weights, { rate, seed: SEEDS[3], warmup: 60, measure: 300 }).run();
  const low = run(0.15), high = run(0.6);
  assert.ok(high.meanSpeedMs <= low.meanSpeedMs + 1e-9);
  assert.ok(high.meanDelayRatio >= low.meanDelayRatio);
  assert.equal(low.overlapEvents + high.overlapEvents, 0);
  assert.equal(high.gridlock, false);
});

test('senaryolar aynı varış dizisini kullanır (ortak rastgele sayılar)', () => {
  const { g, demand } = setupStubs();
  const sc = buildScenarios(g, demand.weights);
  assert.deepEqual(Object.keys(sc), ['S0', 'S1', 'S2']);
  const arrivals = Object.values(sc).map((s) => new Simulation(s.graph, demand.weights, { rate: 0.35, seed: SEEDS[0], warmup: 20, measure: 100 }).run().arrivals);
  assert.equal(new Set(arrivals).size, 1);
});

test('positions: Float32Array, araç başına 4 değer', () => {
  const { g, demand } = setup();
  const sim = new Simulation(g, demand.weights, { rate: 0.6, seed: SEEDS[0] });
  for (let i = 0; i < 600; i++) sim.step();
  const { count, data } = sim.positions();
  assert.ok(count > 0 && data instanceof Float32Array && data.length >= count * 4);
  for (let i = 0; i < count * 4; i++) assert.ok(Number.isFinite(data[i]));
});

test('istatistik yardımcısı: ortalama, sd ve %95 güven aralığı', () => {
  const s = stats([1, 2, 3, 4, 5]);
  assert.equal(s.mean, 3);
  assert.ok(Math.abs(s.sd - Math.sqrt(2.5)) < 1e-9);
  assert.ok(s.ci95[0] < 3 && s.ci95[1] > 3);
});

// ── Sınır kapıları ve dinamik rota ─────────────────────────────────────────────────────────

test('sınır kapısı: alan sınırında kesilen tek yönlü yol budanmaz, giriş/çıkış olarak işaretlenir', () => {
  // 3x3 ızgara + doğuya, alan sınırına (x = 400) kadar uzanan tek yönlü çıkış yolu
  const roads = [...gridRoads(3), road('exit', [[200, 100], [400, 100]], { oneway: 'yes' }, [12, 98])];
  const ring = [at(-50, -50), at(400, -50), at(400, 250), at(-50, 250), at(-50, -50)];
  const plain = buildRoadGraph(roads);
  assert.equal(plain.nodes.length, 9); // kapı yokken çıkmaz uç atılır (eski davranış)
  const g = buildRoadGraph(roads, { boundary: ring });
  assert.equal(g.nodes.length, 10);
  const gw = g.nodes.filter((n) => n.gateway);
  assert.equal(gw.length, 1);
  assert.deepEqual([gw[0].gateway.entry, gw[0].gateway.exit], [false, true]);
  assert.equal(g.report.exitGateways, 1);
  assert.equal(g.report.droppedEdges, 0);
});

test('sınır kapısı: sınırdan 25–60 m içeride kesilen ana yol girişi korunur, mahalle çıkmazı kapı olmaz', () => {
  // Sınır x = 400; her iki uç da sınıra 40 m
  const ring = [at(-50, -50), at(400, -50), at(400, 250), at(-50, 250), at(-50, -50)];
  const build = (highway, x = 360) => buildRoadGraph(
    [...gridRoads(3), road('entry', [[x, 100], [200, 100]], { oneway: 'yes', highway }, [98, 12])], graphOptions({ boundary: ring }));
  const art = build('primary').nodes.filter((n) => n.gateway);
  assert.deepEqual(art.map((n) => [n.gateway.entry, n.gateway.exit]), [[true, false]]);
  assert.equal(build('residential').nodes.filter((n) => n.gateway).length, 0);
  assert.equal(build('primary', 320).nodes.filter((n) => n.gateway).length, 0); // 80 m: içeride
});

test('talep: kapılar yalnız üretir/çeker, hedef daima ulaşılabilir ve kaynaktan farklı', () => {
  const roads = [...gridRoads(3), road('exit', [[200, 100], [400, 100]], { oneway: 'yes' }, [12, 98])];
  const ring = [at(-50, -50), at(400, -50), at(400, 250), at(-50, 250), at(-50, -50)];
  const g = buildRoadGraph(roads, { boundary: ring });
  const { weights } = nodeWeights(g, gridBuildings(3));
  const od = odWeights(g, weights, { externalShare: 0.4 });
  const exit = g.nodes.findIndex((n) => n.gateway);
  assert.equal(od.production[exit], 0);
  assert.ok(od.attraction[exit] > 0);
  const internalA = od.attraction.reduce((s, w, i) => s + (i === exit ? 0 : w), 0);
  assert.ok(Math.abs(od.attraction[exit] / (internalA + od.attraction[exit]) - 0.4) < 1e-9);
  const { sample } = makeOdSampler(g, weights, { externalShare: 0.4 });
  const rng = mulberry32(5);
  for (let i = 0; i < 300; i++) {
    const [o, d] = sample(rng(), rng());
    assert.notEqual(o, d); assert.notEqual(o, exit);
    assert.ok(shortestRoute(g, o, d));
  }
});

test('dinamik rota: aynı kaynak/hedef için farklı rotalar, statik modda tek rota', () => {
  const { g, demand } = setup();
  const diversity = (routing) => {
    const sim = new Simulation(g, demand.weights, { rate: 0.6, seed: SEEDS[0], warmup: 30, measure: 240, routing });
    const byOd = new Map(), orig = sim._complete.bind(sim);
    sim._complete = (veh, now) => { const k = `${veh.origin}>${veh.dest}`; if (!byOd.has(k)) byOd.set(k, new Set()); byOd.get(k).add(veh.route.join(',')); orig(veh, now); };
    const s = sim.run();
    return { s, multi: [...byOd.values()].filter((r) => r.size > 1).length };
  };
  const stat = diversity('static'), dyn = diversity('dynamic');
  assert.equal(stat.multi, 0);
  assert.equal(stat.s.reroutes, 0);
  assert.ok(dyn.multi > 0, 'dinamik modda en az bir OD çifti birden çok rota kullanmalı');
  assert.equal(dyn.s.overlapEvents, 0);
  assert.equal(dyn.s.arrivals, stat.s.arrivals); // rota modu talep dizisini değiştirmez
});

test('dinamik rota deterministik ve yeniden rotalama tamamlanan yolculuğu bozmaz', () => {
  const { g, demand } = setup();
  const run = () => new Simulation(g, demand.weights, { rate: 0.6, seed: SEEDS[4], warmup: 30, measure: 200, rerouteInterval: 5 }).run();
  const a = run();
  assert.deepEqual(a, run());
  assert.ok(a.reroutes > 0 && a.completedInWindow > 10);
  assert.ok(a.meanDelayRatio >= 0.8 && a.meanDelayRatio < 3, `gecikme oranı ${a.meanDelayRatio}`);
});

test('senaryolar talebi S0 ağından üretir; otomatik kapatma hiçbir kaynak/hedef çiftini koparmaz', async () => {
  const { reachabilityPreserved } = await import('../src/simulation/scenarios.js');
  const { g, demand } = setup();
  const sc = buildScenarios(g, demand.weights);
  for (const s of Object.values(sc)) assert.equal(s.demandGraph, g);
  assert.equal(sc.S1.closure.disconnects, false);
  assert.ok(reachabilityPreserved(g, sc.S1.graph));
  // Tüm yatay yollar kapanınca dikey hatlar birbirinden kopar: çiftler korunmaz
  assert.equal(reachabilityPreserved(g, closeEdges(g, (e) => String(e.wayId).startsWith('h'))), false);
  assert.equal(reachabilityPreserved(g, closeEdges(g, new Set(['v1']))), true);
});

// ── Çok şeritli yollar ─────────────────────────────────────────────────────────────────────

test('yön başına şerit: etiket, çift yönde bölme, forward/backward, sınıf varsayımı ve tek şerit modu', () => {
  assert.deepEqual(directionLanes({ highway: 'primary', lanes: '3' }, true, true), { lanes: 3, source: 'tag' });
  assert.equal(directionLanes({ highway: 'primary', lanes: '4' }, false, true).lanes, 2);
  assert.equal(directionLanes({ highway: 'primary', lanes: '3' }, false, true).lanes, 2); // tek fazla ileri yöne
  assert.equal(directionLanes({ highway: 'primary', lanes: '3' }, false, false).lanes, 1);
  assert.equal(directionLanes({ highway: 'primary', lanes: '4', 'lanes:backward': '1' }, false, false).lanes, 1);
  assert.deepEqual(directionLanes({ highway: 'trunk' }, true, true), { lanes: 2, source: 'default' });
  assert.equal(directionLanes({ highway: 'residential' }, false, true).lanes, 1);
  assert.equal(directionLanes({ highway: 'primary', lanes: '12' }, true, true).lanes, 5); // üst sınır
  assert.deepEqual(directionLanes({ highway: 'trunk', lanes: '3' }, true, true, 'single'), { lanes: 1, source: 'single' });
  const g = buildRoadGraph([road('p', [[0, 0], [100, 0]], { highway: 'primary', lanes: '4' })], { pruneToMainComponent: false });
  assert.deepEqual(g.edges.map((e) => e.lanes), [2, 2]);
  assert.equal(g.report.multiLaneEdges, 2);
});

// Sınırdan sınıra tek yönlü, iki parçalı (ara düğümlü) koridor; tüm talep transit
function corridor(extra) {
  const roads = [road('a', [[0, 0], [500, 0]], { highway: 'primary', oneway: 'yes', ...extra }, [1, 2]),
    road('b', [[500, 0], [1000, 0]], { highway: 'primary', oneway: 'yes', ...extra }, [2, 3])];
  const ring = [at(0, -50), at(1000, -50), at(1000, 50), at(0, 50), at(0, -50)];
  return (laneMode) => buildRoadGraph(roads, { boundary: ring, laneMode });
}

test('çok şerit kapasiteyi artırır: 2 şeritli koridor tek şeritten daha çok araç geçirir', () => {
  const build = corridor({ lanes: '2' });
  const run = (laneMode) => {
    const g = build(laneMode);
    assert.equal(g.nodes.length, 3);
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.2, seed: SEEDS[0], warmup: 60, measure: 240 });
    return { s: sim.run(), sim };
  };
  const one = run('single'), two = run('osm');
  assert.equal(one.s.arrivals, two.s.arrivals);
  assert.ok(two.s.entered > one.s.entered * 1.3, `giren ${one.s.entered} → ${two.s.entered}`);
  assert.ok(two.s.backlogAtEnd < one.s.backlogAtEnd, `bekleyen ${one.s.backlogAtEnd} → ${two.s.backlogAtEnd}`);
  assert.equal(two.s.overlapEvents, 0);
  // Çizim: tek yönlü 2 şeritli yolda şeritler orta çizgiye ortalanır (sağ +1,6 m, sol −1,6 m); konum orta çizgide
  const offs = new Set([...two.sim.lateralOffsets()].map((o) => Math.round(o * 10) / 10));
  assert.deepEqual([...offs].sort((a, b) => a - b), [-1.6, 1.6]);
  const { count, data } = two.sim.positions();
  for (let i = 0; i < count; i++) assert.ok(Math.abs(data[i * 4 + 1]) < 0.01, 'konum orta çizgide olmalı');
});

test('basit kavşak modeli: kapı şerit başına; ara düğümde kapı yok', () => {
  const g = buildRoadGraph([...gridRoads(3), road('wide', [[0, 0], [0, -200]], { highway: 'primary', lanes: '4' }, [0, 77])]);
  const sim = new Simulation(g, new Float64Array(g.nodes.length).fill(1), { seed: SEEDS[0], junctionControl: 'simple' });
  const idx = (id) => g.nodes.findIndex((n) => n.id === `n${id}`);
  assert.equal(sim.gates[idx(11)].length, 1);        // 4 komşulu iç kavşak, tek şeritli yollar
  assert.equal(sim.gates[idx(0)].length, 2);         // köşe + geniş yol: 3 komşu, en geniş geliş 2 şerit
  assert.equal(sim.gates[idx(1)].length, 1);
  assert.equal(sim.gates[idx(77)], null);            // çıkmaz uç: kapı yok
});

test('alt/üst geçit: çizim katmanı yoldan gelir; köprüdeki ve alttaki araç birbirini etkilemez', () => {
  assert.deepEqual([{}, { bridge: 'yes' }, { tunnel: 'yes' }, { bridge: 'yes', layer: '2' }, { layer: '-1' }, { bridge: 'no', layer: '0' }, { bridge: 'viaduct', layer: null }].map(roadLevel),
    [0, 1, -1, 2, -1, 0, 1]);
  const under = road('under', [[0, 0], [400, 0]], { oneway: 'yes' }), over = road('over', [[200, -200], [200, 200]], { bridge: 'yes', layer: '1', oneway: 'yes' });
  const run = (roads) => {
    const g = buildRoadGraph(roads, { pruneToMainComponent: false });
    const sim = new Simulation(g, new Float64Array(g.nodes.length).fill(1), { rate: 0.3, seed: SEEDS[0], externalShare: 0, routing: 'static' });
    return { g, sim };
  };
  const { g, sim } = run([under, over]);
  assert.equal(g.edges.length, 2); // kesişimde düğüm yok
  assert.deepEqual(g.edges.map((e) => e.level).sort(), [0, 1]);
  // Üstte duran araç, alttakinin kesişimden hız kesmeden geçmesini engellemez
  const [lo, hi] = [g.edges.findIndex((e) => e.level === 0), g.edges.findIndex((e) => e.level === 1)];
  const veh = (id, ei, pos, v) => ({ id, origin: 0, dest: 0, route: [ei], routeIdx: 0, lane: 0, pos, v, created: 0, entered: 0, freeFlow: 1, traveled: 0, distance: 0, waitSince: null, edge: ei, nextReroute: Infinity });
  sim.rate = 0; sim.nextArrival = Infinity;
  const a = veh(1, lo, 150, 13), b = veh(2, hi, 199, 0);
  sim.queues[lo][0].push(a); sim.queues[hi][0].push(b);
  assert.deepEqual([...sim.vehicleLevels()].sort(), [0, 1]);
  let vmin = Infinity;
  for (let i = 0; i < 80; i++) { b.v = 0; b.pos = 199; sim.step(); vmin = Math.min(vmin, a.v); }
  assert.ok(a.pos > 220, `konum ${a.pos}`);
  assert.ok(vmin > 12, `hız ${vmin}`);
});

test('çizim: her şeritteki araç çizilen asfaltın içinde kalır (tek/çift yön, 1–4 şerit, Mapbox dar genişlik)', async () => {
  const { laneOffset, roadWidth, LANE_WIDTH_M } = await import('../src/app/laneGeometry.js');
  const halfCar = 1.9 / 2;
  const cases = [
    { highway: 'primary', oneway: 'true', width: 5 },          // Avcılar: bölünmüş yolun bir kolu, Mapbox 5 m
    { highway: 'trunk', oneway: 'true', width: 5 },
    { highway: 'primary_link', oneway: 'true', width: 3 },
    { highway: 'service', oneway: 'false', width: 2 },
    { highway: 'residential', oneway: 'no' },
    { highway: 'primary', oneway: 'no', lanes: '4' },
    { highway: 'secondary', oneway: 'yes', lanes: '3' },
    { highway: 'primary', oneway: 'no', lanes: '5', 'lanes:forward': '3', 'lanes:backward': '2' },
  ];
  for (const props of cases) {
    const g = buildRoadGraph([road('r', [[0, 0], [100, 0]], props)], { pruneToMainComponent: false });
    const sim = new Simulation(g, new Float64Array(g.nodes.length).fill(1), { seed: SEEDS[0] });
    const half = roadWidth(props) / 2;
    g.edges.forEach((e, ei) => {
      for (let l = 0; l < e.lanes; l++) {
        const off = laneOffset(l, e.lanes, sim.twoWay[ei]);
        assert.ok(Math.abs(off) + halfCar <= half + 1e-9, `${JSON.stringify(props)} şerit ${l}: kayma ${off}, yarı genişlik ${half}`);
      }
      // Çift yönde iki yönün şeritleri üst üste binmez: en içteki şerit orta çizginin sağında
      if (sim.twoWay[ei]) assert.ok(laneOffset(e.lanes - 1, e.lanes, true) >= LANE_WIDTH_M / 2 - 1e-9);
    });
  }
});

test('kuyruk aralığı: baştan kesintisiz duranlar; arada hareketli araç kuyruğu böler', () => {
  const g = buildRoadGraph([road('a', [[0, 0], [200, 0]], { oneway: 'yes' })], { pruneToMainComponent: false });
  const sim = new Simulation(g, new Float64Array(g.nodes.length).fill(1), { rate: 0.1, seed: SEEDS[0] });
  const v = (pos, speed) => ({ id: pos, pos, v: speed, route: [0], routeIdx: 0, lane: 0 });
  sim.queues[0][0].push(v(190, 0), v(183, 0.5), v(176, 4), v(150, 0), v(100, 12));
  const [qs, qe, ss, se] = sim.queueExtents();
  // Çıkmaz uçlarda çizim payı 1,5 m (kavşak yok)
  const L = g.edges[0].length, a = 1.5, k = (L - 2 * a) / L, d = (p) => a + p * k;
  assert.ok(Math.abs(qe - d(190)) < 1e-4 && Math.abs(qs - d(183 - 4.5)) < 1e-4); // 2 araç; 4 m/sn'lik araç keser
  assert.ok(Math.abs(ss - d(150 - 4.5)) < 1e-4 && Math.abs(se - d(190)) < 1e-4); // yavaş bölge 4 araç
  sim.queues[0][0].length = 0;
  const [es, ee] = sim.queueExtents();
  assert.equal(es, ee);
});
