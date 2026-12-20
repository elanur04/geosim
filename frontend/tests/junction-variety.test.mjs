// Farklı kavşak tipleri: değişmezler, kilitlenme, ani durma ve (basit tiplerde) gövde çakışması.
// Kısa bağlantılı ağlarda (kaydırılmış çift T, ayrık yollar, ızgara) gövde çakışması ölçülür ama sınırlanmaz:
// iki şeritten aynı çıkış şeridine birleşme ve dolu kısa kenarlar hâlâ çizimde üst üste binme üretir (bilinen eksik).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation } from '../src/simulation/engine.js';
import { checkInvariants } from './helpers/invariants.mjs';

const LON0 = 32.34, LAT0 = 41.63;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, extra = {}) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'secondary', oneway: 'no', osm_id: id, ...extra } });
const RING = (r) => [at(-r, -r), at(r, -r), at(r, r), at(-r, r), at(-r, -r)];
const P = (highway, lanes, extra = {}) => ({ highway, lanes: String(lanes), ...extra });
const L = 4.4, W = 1.9;
function body(x, y, h, off) {
  const c = Math.cos(h), s = Math.sin(h), cx = x + s * off - c * L / 2, cy = y - c * off - s * L / 2;
  return [[L / 2, W / 2], [L / 2, -W / 2], [-L / 2, -W / 2], [-L / 2, W / 2]].map(([a, b]) => [cx + a * c - b * s, cy + a * s + b * c]);
}
function overlap(p, q) {
  for (const poly of [p, q]) for (let i = 0; i < 2; i++) {
    const ax = [poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]], n = Math.hypot(...ax);
    const proj = (Q) => Q.map((c) => (c[0] * ax[0] + c[1] * ax[1]) / n), a = proj(p), b = proj(q);
    if (Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b)) <= 0.05) return false;
  }
  return true;
}

const SIMPLE = {
  'T kavşağı (ana 2+2, tali 1)': () => [road('w', [[-200, 0], [0, 0]], P('primary', 4)), road('e', [[0, 0], [200, 0]], P('primary', 4)), road('s', [[0, -200], [0, 0]], P('secondary', 2))],
  'dörtlü, eşit sınıf 2+2': () => [road('w', [[-200, 0], [0, 0]], P('secondary', 4)), road('e', [[0, 0], [200, 0]], P('secondary', 4)), road('s', [[0, -200], [0, 0]], P('secondary', 4)), road('n', [[0, 0], [0, 200]], P('secondary', 4))],
  'dörtlü tek şeritli sokaklar': () => [road('w', [[-200, 0], [0, 0]], P('tertiary', 2)), road('e', [[0, 0], [200, 0]], P('tertiary', 2)), road('s', [[0, -200], [0, 0]], P('tertiary', 2)), road('n', [[0, 0], [0, 200]], P('tertiary', 2))],
  '5 kollu çarpık': () => [road('w', [[-200, 0], [0, 0]], P('primary', 4)), road('e', [[0, 0], [200, 0]], P('primary', 4)), road('s', [[0, -200], [0, 0]], P('secondary', 2)), road('n', [[0, 0], [0, 200]], P('secondary', 2)), road('d', [[0, 0], [140, 140]], P('secondary', 2))],
};
const SHORT_LINKS = {
  'kaydırılmış çift T (40 m)': () => [road('m1', [[-200, 0], [0, 0]], P('primary', 4)), road('m3', [[0, 0], [40, 0]], P('primary', 4)), road('m4', [[40, 0], [200, 0]], P('primary', 4)),
    road('s', [[0, -200], [0, 0]], P('secondary', 2)), road('n', [[40, 0], [40, 200]], P('secondary', 2))],
  'ayrık yollu (tek yönlü çiftler)': () => [road('ee', [[-200, 6], [200, 6]], P('primary', 2, { oneway: 'yes' })), road('ew', [[200, -6], [-200, -6]], P('primary', 2, { oneway: 'yes' })),
    road('ns', [[6, 200], [6, -200]], P('primary', 2, { oneway: 'yes' })), road('nn', [[-6, -200], [-6, 200]], P('primary', 2, { oneway: 'yes' }))],
  '3×3 ızgara (100 m blok)': () => { const r = []; for (let i = 0; i < 3; i++) { r.push(road('h' + i, [[-250, (i - 1) * 100], [250, (i - 1) * 100]], P('secondary', 2))); r.push(road('v' + i, [[(i - 1) * 100, -250], [(i - 1) * 100, 250]], P('secondary', 2))); } return r; },
};

function run(roads, ringM, { signalMode, protectedLeft = false }, steps = 3000) {
  const g = buildRoadGraph(roads, { boundary: RING(ringM) });
  const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.6, seed: 11, warmup: 0, measure: 600,
    signalPolicy: 'guess', tlsGuessThresholdKmh: 0, signalMode, protectedLeft });
  let bodyOverlaps = 0;
  for (let i = 0; i < steps; i++) {
    sim.step();
    if (i % 50 === 0) checkInvariants(sim, 'çeşitlilik');
    if (i % 5) continue;
    const { count, data } = sim.positions(), lat = sim.lateralOffsets();
    const polys = Array.from({ length: count }, (_, k) => body(data[4 * k], data[4 * k + 1], data[4 * k + 2], lat[k]));
    for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
      if (Math.hypot(data[4 * a] - data[4 * b], data[4 * a + 1] - data[4 * b + 1]) < 8 && overlap(polys[a], polys[b])) bodyOverlaps++;
    }
  }
  return { sim, bodyOverlaps, stats: sim.stats };
}

const MODES = [{ signalMode: 'fixed' }, { signalMode: 'actuated' }, { signalMode: 'actuated', protectedLeft: true }];

for (const [name, mk] of Object.entries(SIMPLE)) {
  test(`kavşak çeşitliliği (basit): ${name}`, () => {
    for (const mode of MODES) {
      const { bodyOverlaps, stats, sim } = run(mk(), 220, mode);
      const tag = `${mode.signalMode}${mode.protectedLeft ? '+korunmalı sol' : ''}`;
      assert.ok(sim.jx.controls.some((c) => c.type === 'signal'), `${tag}: ışıklı kavşak kurulmadı`);
      assert.equal(stats.overlaps, 0, `${tag}: kuyruk çakışması`);
      assert.equal(stats.gridlock, false, `${tag}: kilitlenme`);
      assert.ok(stats.hardStops <= 3, `${tag}: ani durma ${stats.hardStops}`);
      assert.ok(bodyOverlaps <= 3, `${tag}: ${bodyOverlaps} çakışan gövde örneği`);
    }
  });
}

for (const [name, mk] of Object.entries(SHORT_LINKS)) {
  test(`kavşak çeşitliliği (kısa bağlantı): ${name}`, () => {
    for (const mode of MODES.slice(0, 2)) {
      const { stats } = run(mk(), 260, mode, 2000);
      const tag = mode.signalMode;
      assert.equal(stats.overlaps, 0, `${tag}: kuyruk çakışması`);
      assert.equal(stats.gridlock, false, `${tag}: kilitlenme`);
      assert.ok(stats.hardStops <= 15, `${tag}: ani durma ${stats.hardStops}`);
    }
  });
}
