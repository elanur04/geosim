// Canlı izleme eki: süre 30 dk, park manevrası yalnız çizimde (motorun sonuçları aynı kalır)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation } from '../src/simulation/engine.js';
import { installLiveSim, CORNER_CLEAR_M, LIVE_MEASURE_S, PARK_SHIFT_M } from '../src/app/liveSim.js';
import { applyFades, collectGhosts, releaseParked, PARK_FADE_S, PARK_HOLD_S } from '../src/app/vehicleMotion.js';

const DX = 1 / (111320 * Math.cos(41 * Math.PI / 180)), DY = 1 / 111320, at = (x, y) => [29 + x * DX, 41 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(p => at(...p)) }, properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const roads = [0, 1, 2].flatMap(i => [road(`h${i}`, [0, 1, 2].map(c => [c * 100, i * 100]), [0, 1, 2].map(c => i * 10 + c)), road(`v${i}`, [0, 1, 2].map(r => [i * 100, r * 100]), [0, 1, 2].map(r => r * 10 + i))]);
const g = buildRoadGraph(roads, {}), w = g.nodes.map(() => 1), opts = { rate: 0.5, seed: 202601 };

test('canlı ek: süre uzar, araç kaldırıma sıçramadan yanaşır, araştırma profilinin ölçümleri değişmez', () => {
  const study = { ...opts, turnSpeeds: false, turnRules: false, junctionControl: 'simple', routing: 'static' };
  const drive = () => { const s = new Simulation(g, w, study); while (s.t < 300) s.step(); return s; };
  const before = drive();
  assert.equal(before.measure, 300);
  installLiveSim(Simulation);
  const s = new Simulation(g, w, opts), last = new Map(); let arrived = 0, parked = 0, jump = 0;
  assert.equal(s.measure, LIVE_MEASURE_S);
  assert.equal(new Simulation(g, w, { ...opts, measure: 1e9 }).measure, 1e9);
  while (s.t < 300) {
    s.step();
    const ids = s.vehicleIds(), off = s.lateralOffsets(), blink = s.turnSignals(), { data } = s.positions(), now = new Set(ids);
    for (const [id, p] of last) if (!now.has(id)) { arrived++; if (p.blink === 2 && p.v < 1.5) parked++; last.delete(id); }
    ids.forEach((id, i) => { const p = last.get(id); if (p) jump = Math.max(jump, Math.abs(off[i] - p.off)); last.set(id, { off: off[i], blink: blink[i], v: data[i * 4 + 3] }); });
  }
  assert.deepEqual({ ...drive().stats }, { ...before.stats });
  assert.ok(arrived > 20 && parked / arrived > 0.95, `${parked}/${arrived} araç park ederek bitirmeli`);
  assert.ok(jump < PARK_SHIFT_M / 3, `yana sıçrama: ${jump}`);
});

test('park etmiş araç yerinde bekler, sonra solar; yeni araç yanaşınca beklemez', () => {
  const f = (ids, rows, blink) => ({ t: 1, count: ids.length, ids: Int32Array.from(ids), data: Float32Array.from(rows.flat()), offsets: Float32Array.from(ids.map(() => 3.8)), blinkers: Uint8Array.from(blink) });
  const empty = f([], [], []), make = () => collectGhosts(f([1], [[5, 0, 0, 0.8]], [2]), empty, 10);
  const alpha = (gs, t) => applyFades(empty, gs, new Map(), t).alpha?.[0];
  const a = make();
  assert.equal(alpha(a, 10 + PARK_HOLD_S - 0.1), 1);
  assert.ok(Math.abs(alpha(a, 10 + PARK_HOLD_S + PARK_FADE_S / 2) - 0.5) < 0.01);
  assert.equal(applyFades(empty, a, new Map(), 10 + PARK_HOLD_S + PARK_FADE_S + 0.01), empty);
  const b = make();
  releaseParked(b, f([2], [[-4, 0, 0, 3]], [2]), 11);
  assert.ok(alpha(b, 11 + PARK_FADE_S / 2) < 0.6);
  assert.equal(alpha(make(), 11), 1);
});

test('kavşak köşesinde park edilmez: araç köşeden önce durur, yanaşırken geri gitmez, motor konumu bozulmaz', () => {
  installLiveSim(Simulation);
  const s = new Simulation(g, w, opts), last = new Map(); let parked = 0, back = 0;
  while (s.t < 300) {
    s.step();
    const raw = s.queues.flat(2).map(v => v.pos), ids = s.vehicleIds(), { data } = s.positions(), blink = s.turnSignals(), off = s.lateralOffsets(), now = new Set(ids);
    assert.deepEqual(s.queues.flat(2).map(v => v.pos), raw);
    for (const [id, p] of last) if (!now.has(id)) {
      last.delete(id);
      if (p.blink !== 2) continue;
      parked++;
      const corner = Math.min(...g.nodes.map(n => Math.hypot(n.x - p.x, n.y - p.y)));
      assert.ok(corner >= CORNER_CLEAR_M - 0.5, `köşeye ${corner.toFixed(1)} m kala park`);
    }
    ids.forEach((id, i) => {
      const p = last.get(id), x = data[i * 4], y = data[i * 4 + 1], h = data[i * 4 + 2];
      if (p && blink[i] === 2 && off[i] > 2 && (x - p.x) * Math.cos(h) + (y - p.y) * Math.sin(h) < -0.05) back++;
      last.set(id, { x, y, blink: blink[i] });
    });
  }
  assert.ok(parked > 20);
  assert.equal(back, 0);
});

// Sınırı olan alan: dört ucu kesilen yol + iç sokaklar
const RING = r => [at(-r, -r), at(200 + r, -r), at(200 + r, 200 + r), at(-r, 200 + r), at(-r, -r)];
const outer = [0, 1, 2].flatMap(i => [road(`ow${i}`, [[-100, i * 100], [0, i * 100]], [100 + i, i * 10]), road(`oe${i}`, [[200, i * 100], [300, i * 100]], [i * 10 + 2, 110 + i])]);
const area = buildRoadGraph([...roads, ...outer], { boundary: RING(100) });

test('araç yolun ortasında kaybolmaz: her yolculuk seçilen alanın çıkış yolunda biter', () => {
  installLiveSim(Simulation);
  assert.equal(area.nodes.filter(n => n.gateway?.exit).length, 6);
  const s = new Simulation(area, area.nodes.map(() => 5), opts), complete = s._complete.bind(s); let done = 0;
  s._complete = (veh, now) => { done++; assert.ok(area.nodes[area.edges[veh.route.at(-1)].to].gateway?.exit, 'içeride bitti'); complete(veh, now); };
  while (s.t < 400) s.step();
  assert.ok(done > 80, `${done} yolculuk`);
  assert.equal(s.stats.gridlock, false);
});

test('gövdeler: canlı koşuda çakışma çok nadir ve kısa; kilitlenme yok', () => {
  installLiveSim(Simulation);
  const s = new Simulation(area, area.nodes.map(() => 5), { rate: 0.8, seed: 202601 }), L = 4.4, W = 1.9; let bad = 0, n = 0;
  while (s.t < 400) {
    s.step();
    const { count, data } = s.positions(), off = s.lateralOffsets(); n += count;
    const b = Array.from({ length: count }, (_, i) => { const c = Math.cos(data[i * 4 + 2]), q = Math.sin(data[i * 4 + 2]); return { x: data[i * 4] + q * off[i] - c * L / 2, y: data[i * 4 + 1] - c * off[i] - q * L / 2, c, q }; });
    for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
      const A = b[i], B = b[j], dx = B.x - A.x, dy = B.y - A.y;
      if (Math.hypot(dx, dy) > 6) continue;
      const C = Math.abs(A.c * B.c + A.q * B.q), S = Math.abs(A.c * B.q - A.q * B.c);
      if ([A, B].every(o => Math.abs(dx * o.c + dy * o.q) < (L + L * C + W * S) / 2 - 0.25 && Math.abs(dy * o.c - dx * o.q) < (W + W * C + L * S) / 2 - 0.25)) bad++;
    }
  }
  assert.ok(bad / n < 0.001, `${bad} çakışma / ${n} araç örneği`);
  assert.equal(s.stats.gridlock, false);
});

// Araçların doğduğu ve bittiği düğümler; her adımda ağa yeni giren / ağdan çıkan araçtan okunur
const ends = (graph, until, each) => {
  installLiveSim(Simulation);
  const s = new Simulation(graph, graph.nodes.map(() => 5), opts); let last = new Map(); const born = [], gone = [];
  while (s.t < until) {
    s.step(); each?.(s);
    const now = new Map(s.queues.flat(2).map(v => [v.id, v]));
    for (const [id, v] of now) if (!last.has(id)) born.push(graph.nodes[graph.edges[v.route[0]].from]);
    for (const [id, v] of last) if (!now.has(id)) gone.push(graph.nodes[graph.edges[v.route.at(-1)].to]);
    last = now;
  }
  return { born, gone, s };
};

test('araç yolun ortasında belirmez: yalnız sınırdaki yol ucundan girer, iç sokaklar yine kullanılır', () => {
  const { born, gone, s } = ends(area, 400);
  assert.ok(born.length > 80 && gone.length > 60, `${born.length} giren, ${gone.length} çıkan`);
  assert.ok(born.every(n => n.gateway?.entry) && gone.every(n => n.gateway?.exit));
  assert.ok(s.stats.arrivals >= s.stats.entered);
});

test('tek girişli alan: araç girdiği yoldan geri çıkar', () => {
  const { born, gone } = ends(buildRoadGraph([...roads, outer[0]], { boundary: RING(100) }), 400);
  assert.ok(born.length > 20 && gone.length > 10, `${born.length} giren, ${gone.length} çıkan`);
  assert.ok(born.every(n => n.gateway?.entry) && gone.every(n => n.gateway?.exit));
});

test('kullanıcının yönlendirdiği araç da son noktadan sonra sınırdan çıkar', () => {
  const inner = area.nodes.findIndex(n => !n.gateway); let vid = null;
  const { gone } = ends(area, 300, s => { if (vid == null && s.t > 60) for (const v of s.queues.flat(2)) if (s.guideVehicle(v.id, [inner]).ok) { vid = v.id; break; } });
  assert.ok(vid != null && gone.every(n => n.gateway?.exit));
});

test('kısa kıvrımlı bağlantı: araç kavşağın ortasında kalmaz, gövdeler iç içe geçmez, akış durmaz', () => {
  installLiveSim(Simulation);
  // İki kavşak arası ~17 m; ana yol ve paralel sokak sınıra uzanır (Avcılar, Mimar Sinan Cad. × Şehit Şenol Ergun Sok. ölçüleri)
  const r = (id, pts, nodes, extra = {}) => { const f = road(id, pts, nodes); Object.assign(f.properties, extra); return f; };
  const main = { highway: 'tertiary' }, graph = buildRoadGraph([
    r('m1', [[70, 206], [-26, 72], [-40, 51]], [1, 2, 3], main), r('m2', [[-40, 51], [-45, 40], [-51, 28], [-140, -110]], [3, 4, 5, 6], main),
    r('link', [[-40, 51], [-45, 52], [-48, 51], [-52, 44]], [3, 7, 8, 9]),
    r('p', [[-52, 44], [-116, -14], [-200, -90]], [9, 10, 11]), r('one', [[-185, 170], [-119, 112], [-52, 44]], [12, 13, 9], { oneway: 'yes' }),
    r('t', [[-20, 210], [-119, 112], [-210, 15]], [14, 13, 15]),
  ], { boundary: [at(-205, -115), at(75, -115), at(75, 215), at(-205, 215), at(-205, -115)] });
  const pairs = new Set(), L = 4.4, W = 1.9; let done = 0;
  for (const seed of [1, 2, 3]) {
    const s = new Simulation(graph, graph.nodes.map(() => 5), { rate: 0.6, seed });
    while (s.t < 900) {
      s.step();
      if (s.tick % 5) continue;
      const { count, data } = s.positions(), off = s.lateralOffsets(), ids = s.vehicleIds();
      const b = Array.from({ length: count }, (_, i) => { const c = Math.cos(data[i * 4 + 2]), q = Math.sin(data[i * 4 + 2]); return { x: data[i * 4] + q * off[i] - c * L / 2, y: data[i * 4 + 1] - c * off[i] - q * L / 2, c, q }; });
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
        const A = b[i], B = b[j], dx = B.x - A.x, dy = B.y - A.y, C = Math.abs(A.c * B.c + A.q * B.q), S = Math.abs(A.c * B.q - A.q * B.c);
        if ([A, B].every(o => Math.abs(dx * o.c + dy * o.q) < (L + L * C + W * S) / 2 - 0.3 && Math.abs(dy * o.c - dx * o.q) < (W + W * C + L * S) / 2 - 0.3)) pairs.add(`${seed}:${ids[i]}-${ids[j]}`);
      }
    }
    assert.equal(s.stats.gridlock, false); done += s.stats.completedAll;
  }
  assert.ok(pairs.size <= 3, `${pairs.size} çakışan çift`);
  assert.ok(done > 500, `${done} yolculuk bitti`);
});
