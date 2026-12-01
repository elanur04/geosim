// Kavşak çizimi (dönüş eğrisi, dur çizgisi) ve dönüş hızı
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation, TURN_SPEEDS } from '../src/simulation/engine.js';
import { simulationOptions } from '../src/simulation/profiles.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes, extra = {}) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes, ...extra } });

// Dört kollu kavşak: doğu-batı ana yol (primary), kuzey-güney sokak; merkez düğüm 0
const cross = () => buildRoadGraph([
  road('h', [[-200, 0], [0, 0], [200, 0]], [1, 0, 2], { highway: 'primary' }),
  road('v', [[0, -200], [0, 0], [0, 200]], [3, 0, 4]),
], { pruneToMainComponent: false });

const node = (g, id) => g.nodes.findIndex((n) => n.id === `n${id}`);
const edge = (g, a, b) => g.edges.findIndex((e) => e.from === node(g, a) && e.to === node(g, b));

function drive(g, route, options = {}, steps = 400) {
  const sim = new Simulation(g, new Float64Array(g.nodes.length).fill(1), { seed: 1, externalShare: 0, routing: 'static', ...options });
  sim.rate = 0; sim.nextArrival = Infinity;
  const veh = { id: 1, origin: 0, dest: 0, route, routeIdx: 0, lane: 0, pos: 0, v: 13, created: 0, entered: 0, freeFlow: 1,
    traveled: 0, distance: 0, waitSince: null, edge: route[0], nextReroute: Infinity };
  sim.queues[route[0]][0].push(veh);
  const track = [];
  for (let i = 0; i < steps && sim.vehicleCount; i++) {
    sim.step();
    if (!sim.vehicleCount) break;
    const { data } = sim.positions(), off = sim.lateralOffsets()[0], h = data[2];
    // Ekranda görünen nokta: orta çizgi + şerit kayması (çizim katmanıyla aynı formül)
    track.push({ x: data[0] + Math.sin(h) * off, y: data[1] - Math.cos(h) * off, h, v: veh.v, idx: veh.routeIdx });
  }
  return { sim, veh, track };
}

const angle = (a, b) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };

test('dönüş eğrisi: araç kavşakta sıçramadan, yönünü yavaşça değiştirerek döner', () => {
  const g = cross();
  for (const [name, route] of [['sağa', [edge(g, 1, 0), edge(g, 0, 3)]], ['sola', [edge(g, 1, 0), edge(g, 0, 4)]], ['düz', [edge(g, 1, 0), edge(g, 0, 2)]]]) {
    const { track } = drive(g, route);
    assert.ok(track.some((p) => p.idx === 1), `${name}: kavşağı geçmeli`);
    for (let i = 1; i < track.length; i++) {
      const a = track[i - 1], b = track[i];
      for (const k of ['x', 'y', 'h']) assert.ok(Number.isFinite(b[k]), `${name}: ${k}`);
      assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < 2.2, `${name}: adım ${i} sıçrama ${Math.hypot(b.x - a.x, b.y - a.y).toFixed(2)} m`);
      assert.ok(angle(a.h, b.h) < 0.35, `${name}: adım ${i} yön ${angle(a.h, b.h).toFixed(2)} rad`);
    }
    // Dönüş tamamlanır: sondaki yön çıkış yolunun yönü
    const want = { sağa: -Math.PI / 2, sola: Math.PI / 2, düz: 0 }[name];
    assert.ok(angle(track.at(-1).h, want) < 0.05, `${name}: son yön`);
  }
});

test('dönüş eğrisi kavşağın içinden geçer: köşeyi kesmez, merkeze de sürülmez', () => {
  const g = cross();
  const { track } = drive(g, [edge(g, 1, 0), edge(g, 0, 3)]);
  // Sağa dönüşte (doğu → güney) araç merkezin güneybatı çeyreğinde, merkeze birkaç metreden fazla yaklaşmadan döner
  const inside = track.filter((p) => Math.abs(p.x) < 8 && Math.abs(p.y) < 8);
  assert.ok(inside.length >= 3, 'kavşak içinde birkaç kare görünmeli');
  for (const p of inside) assert.ok(p.x <= 0.5 && p.y <= 0.5 && Math.hypot(p.x, p.y) > 1.5, `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`);
});

test('dönüş hızı: dönen araç yavaşlar, düz giden yavaşlamaz; araştırma profilinde kapalı', () => {
  const g = cross();
  const crossing = (route, options) => drive(g, route, options).track.find((p) => p.idx === 1).v;
  const right = [edge(g, 1, 0), edge(g, 0, 3)], left = [edge(g, 1, 0), edge(g, 0, 4)], straight = [edge(g, 1, 0), edge(g, 0, 2)];
  const opts = { junctionControl: 'simple' };
  assert.ok(crossing(right, opts) < TURN_SPEEDS.right + 0.6, `sağa ${crossing(right, opts)}`);
  assert.ok(crossing(left, opts) < TURN_SPEEDS.left + 0.6, `sola ${crossing(left, opts)}`);
  assert.ok(crossing(left, opts) > crossing(right, opts));
  assert.ok(crossing(straight, opts) > 11, `düz ${crossing(straight, opts)}`);
  const research = simulationOptions({ profile: 'research' });
  assert.equal(research.turnSpeeds, false);
  assert.ok(crossing(right, research) > 11, 'araştırma profilinde dönüş hızı yok');
});

test('geri dönüş: çıkmaz uçta araç karşı şeride yay çizerek döner', () => {
  const g = buildRoadGraph([road('a', [[0, 0], [200, 0]], [1, 2])], { pruneToMainComponent: false });
  const { track, veh } = drive(g, [edge(g, 1, 2), edge(g, 2, 1)], { junctionControl: 'simple' }, 900);
  assert.ok(track.some((p) => p.idx === 1));
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1], b = track[i];
    assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < 2.2, `adım ${i}`);
    assert.ok(angle(a.h, b.h) < 0.45, `adım ${i} yön ${angle(a.h, b.h).toFixed(2)}`);
  }
  // Gidişte yolun sağında (güney), dönüşte yine kendi sağında (kuzey)
  assert.ok(track[5].y < -1 && track.at(-1).y > 1);
  assert.ok(Math.min(...track.filter((p) => p.idx === 1).slice(0, 5).map((p) => p.v)) < TURN_SPEEDS.uturn + 0.6);
  assert.equal(veh.routeIdx, 1);
});

test('dur çizgisi: kurallı modelde yalnız yol veren sokakta, basit modelde her kavşak girişinde', () => {
  const g = cross();
  const w = new Float64Array(g.nodes.length).fill(1);
  const rules = new Simulation(g, w, { seed: 1 }).stopLines(), simple = new Simulation(g, w, { seed: 1, junctionControl: 'simple' }).stopLines();
  assert.equal(rules.length, 2);  // ana yol (primary) öncelikli: çizgisiz; iki sokak kolu çizgili
  assert.equal(simple.length, 4);
  // Kavşak payı: en geniş yolun (ana yol, 2+2 şerit → 13,4 m) yarısı + 0,5 m
  const sim = new Simulation(g, w, { seed: 1 }), ei = edge(g, 3, 0), r = sim._drawGeom().aE[ei];
  assert.ok(Math.abs(r - 7.2) < 1e-9, `pay ${r}`);
  for (const l of rules) {
    assert.ok(Math.abs(l.x) < 1e-6 || Math.abs(l.y) < 1e-6);
    // Çizgi ana yolun kenarının hemen dışında, sokağın kendi şeridini keser
    assert.ok(Math.abs(Math.hypot(l.x, l.y) - (r - 0.6)) < 0.05, `${Math.hypot(l.x, l.y)}`);
    assert.ok(l.o2 - l.o1 > 3);
  }
  // Bekleyen araç dur çizgisinin hemen gerisinde çizilir
  sim.queues[ei][0].push({ id: 9, route: [ei, edge(g, 0, 4)], routeIdx: 0, lane: 0, pos: g.edges[ei].length, v: 0 });
  const { data } = sim.positions();
  assert.ok(Math.abs(Math.hypot(data[0], data[1]) - r) < 0.05);
});
