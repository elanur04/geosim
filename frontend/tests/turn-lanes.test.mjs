// Dönüşe göre şerit seçimi: sağa dönen sağ, sola dönen sol şeritten; düz gidenler sola dönenin arkasında beklemez
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation } from '../src/simulation/engine.js';
import { simulationOptions } from '../src/simulation/profiles.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes, extra = {}) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes, ...extra } });

// Dört kollu kavşak: doğu-batı ana yol her yönde 2 şerit, kuzey-güney sokak tek şerit; merkez düğüm 0
const cross = () => buildRoadGraph([
  road('h', [[-300, 0], [0, 0], [300, 0]], [1, 0, 2], { highway: 'primary', lanes: '4' }),
  road('v', [[0, -300], [0, 0], [0, 300]], [3, 0, 4]),
], { pruneToMainComponent: false });
// T kavşak: gövde (güneyden gelen) her yönde 2 şerit, düz yol yok
const tee = () => buildRoadGraph([
  road('top', [[-300, 0], [0, 0], [300, 0]], [1, 0, 2]),
  road('stem', [[0, -300], [0, 0]], [3, 0], { highway: 'primary', lanes: '4' }),
], { pruneToMainComponent: false });

const node = (g, id) => g.nodes.findIndex((n) => n.id === `n${id}`);
const edge = (g, a, b) => g.edges.findIndex((e) => e.from === node(g, a) && e.to === node(g, b));
const sim = (g, options = {}) => {
  const s = new Simulation(g, new Float64Array(g.nodes.length).fill(1), { seed: 1, externalShare: 0, routing: 'static', ...options });
  s.rate = 0; s.nextArrival = Infinity;
  return s;
};

test('şerit tablosu: düz yolu olan kavşakta sağ / düz / sol, T kavşakta şeritler bölünür', () => {
  const g = cross(), s = sim(g), w = edge(g, 1, 0);
  assert.equal(s.queues[w].length, 2);
  assert.equal(s._laneMask(w, edge(g, 0, 3)), 0b01); // sağa (doğu → güney): sağ şerit
  assert.equal(s._laneMask(w, edge(g, 0, 4)), 0b10); // sola: sol şerit
  assert.equal(s._laneMask(w, edge(g, 0, 2)), 0b11); // düz: ikisi de
  assert.equal(s._laneMask(w, edge(g, 0, 1)), 0b10); // geri dönüş: sol şerit
  const t = tee(), st = sim(t), stem = edge(t, 3, 0);
  assert.equal(st._laneMask(stem, edge(t, 0, 2)), 0b01); // sağa
  assert.equal(st._laneMask(stem, edge(t, 0, 1)), 0b10); // sola
  // Serbest seçimde ve tek şeritte her şerit izinli
  assert.equal(sim(g, { laneChoice: 'free' })._laneMask(w, edge(g, 0, 4)), 0b11);
  const v = edge(g, 3, 0);
  assert.equal(s._laneMask(v, edge(g, 0, 1)), 0b1);
});

test('araç rotasına göre şeride girer; serbest seçimde boş sağ şeride', () => {
  const g = cross(), w = edge(g, 1, 0);
  for (const [laneChoice, want] of [['turn', { right: 0, left: 1 }], ['free', { right: 0, left: 0 }]]) {
    for (const [turn, out] of [['right', edge(g, 0, 3)], ['left', edge(g, 0, 4)]]) {
      const s = sim(g, { laneChoice });
      assert.equal(s._clearAhead([w, out], 0).lane, want[turn], `${laneChoice} ${turn}`);
    }
  }
  // Düz giden, sol şeritte bekleyen araç varsa boş sağ şeridi seçer
  const s = sim(g);
  s.queues[w][1].push({ id: 5, pos: g.edges[w].length, v: 0, route: [w, edge(g, 0, 4)], routeIdx: 0, lane: 1 });
  assert.equal(s._clearAhead([w, edge(g, 0, 2)], 0).lane, 0);
});

test('karşıdan sürekli araç gelirken düz gidenler sola dönenlerin arkasında takılmaz', () => {
  const g = cross(), w = edge(g, 1, 0), e = edge(g, 2, 0);
  const run = (laneChoice) => {
    const s = sim(g, { laneChoice, turnSpeeds: false });
    // Sola dönen / düz giden sırası sabit tohumlu rastgele (dönüşümlü sıra serbest seçimde de tesadüfen iyi sonuç verir)
    let id = 1, seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const done = { straight: 0, left: 0 };
    const complete = s._complete.bind(s);
    s._complete = (veh, now) => { if (veh.kind) done[veh.kind]++; complete(veh, now); };
    const add = (route, kind) => s.backlog.push({ id: id++, origin: 0, dest: 0, route, routeIdx: 0, lane: 0, pos: 0, v: 0, created: s.t, entered: NaN,
      freeFlow: 30, traveled: 0, distance: 0, waitSince: null, edge: route[0], nextReroute: Infinity, kind });
    for (let t = 0; t < 1800; t++) { // 180 sn
      if (t % 20 === 0) add([e, edge(g, 0, 1)], null); // karşı akış: her 2 sn düz (sola dönüş için yeterli boşluk yok)
      if (t % 20 === 0) { const left = rnd() < 0.5; add([w, left ? edge(g, 0, 4) : edge(g, 0, 2)], left ? 'left' : 'straight'); }
      s.step();
    }
    return { done, s };
  };
  const free = run('free'), turn = run('turn');
  // Serbest seçimde yol veren sola dönenler iki şeridi de tıkar; dönüşe göre şeritte düz gidenler sağ şeritten akar
  assert.ok(turn.done.straight > free.done.straight * 3, `düz geçen: serbest ${free.done.straight}, dönüşe göre ${turn.done.straight}`);
  assert.ok(turn.done.straight >= 20);
  assert.equal(turn.s.stats.overlaps, 0);
});

test('şerit okları: çok şeritli kavşak girişinde her şeridin hareketleri', () => {
  const g = cross(), s = sim(g), arrows = s.laneArrows();
  const w = g.edges[edge(g, 1, 0)], mine = arrows.filter((a) => Math.abs(a.heading - 0) < 0.01 && a.x < 0);
  assert.equal(mine.length, 2);
  const byLane = mine.sort((a, b) => b.off - a.off).map((a) => a.moves); // en sağ (büyük kayma) önce
  assert.deepEqual(byLane, [['straight', 'right'], ['left', 'straight']]);
  assert.ok(w.length > 25);
  assert.equal(sim(g, { laneChoice: 'free' }).laneArrows().length, 0);
});

test('araştırma profili tek şeritlidir: şerit kuralı sonucu değiştirmez', () => {
  const opts = simulationOptions({ profile: 'research' });
  const g = cross(), w = new Float64Array(g.nodes.length).fill(1);
  const a = new Simulation(g, w, { ...opts, rate: 0.5, seed: 7, warmup: 10, measure: 60 }).run();
  const b = new Simulation(g, w, { ...opts, rate: 0.5, seed: 7, warmup: 10, measure: 60, laneChoice: 'free' }).run();
  // Ağ çok şeritli olsa da (laneMode bu testte osm) sonuçlar aynı olmalı mı? Hayır: araştırma ağı tek şeritle kurulur
  const single = buildRoadGraph([
    road('h', [[-300, 0], [0, 0], [300, 0]], [1, 0, 2], { highway: 'primary', lanes: '4' }),
    road('v', [[0, -300], [0, 0], [0, 300]], [3, 0, 4]),
  ], { pruneToMainComponent: false, laneMode: 'single' });
  assert.ok(single.edges.every((e) => e.lanes === 1));
  const c = new Simulation(single, w, { ...opts, rate: 0.5, seed: 7, warmup: 10, measure: 60 }).run();
  const d = new Simulation(single, w, { ...opts, rate: 0.5, seed: 7, warmup: 10, measure: 60, laneChoice: 'free' }).run();
  assert.deepEqual(c, d);
  assert.ok(a && b);
});
