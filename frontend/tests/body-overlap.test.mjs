// Çizilen araç gövdeleri (ön tampon + yanal kayma + gövde yönü) kavşakta birbirine girmemeli:
// kırmızıda / yol vermek için bekleyen araç, kavşaktan dönerek geçen araçla çakışmaz; düz geçen yan yana iki araç şerit değiştirip yolunu kesmez.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation } from '../src/simulation/engine.js';

const LON0 = 32.34, LAT0 = 41.63;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, extra, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes, ...extra } });
const RING = (r) => [at(-r, -r), at(r, -r), at(r, r), at(-r, r), at(-r, -r)];
const L = 4.4, W = 1.9;

// Gövde: ön tampon noktasından yarım boy geride, yanal kayma yön dikmesi boyunca (trafficLayers.vehicleShapes ile aynı)
function body(x, y, h, off) {
  const c = Math.cos(h), s = Math.sin(h), cx = x + s * off - c * L / 2, cy = y - c * off - s * L / 2;
  return [[L / 2, W / 2], [L / 2, -W / 2], [-L / 2, -W / 2], [-L / 2, W / 2]].map(([a, b]) => [cx + a * c - b * s, cy + a * s + b * c]);
}
function overlap(p, q) {
  for (const poly of [p, q]) for (let i = 0; i < 2; i++) {
    const ax = [poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]], n = Math.hypot(...ax);
    const proj = (P) => P.map((c) => (c[0] * ax[0] + c[1] * ax[1]) / n), a = proj(p), b = proj(q);
    if (Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b)) <= 0.05) return false;
  }
  return true;
}

test('kavşakta gövdeler üst üste binmez (sabit ve uyarlamalı sinyal)', () => {
  const A = { highway: 'primary', lanes: '4' }, B = { highway: 'secondary', lanes: '2' };
  const g = buildRoadGraph([road('w', [[-200, 0], [0, 0]], A, [1, 0]), road('e', [[0, 0], [200, 0]], A, [0, 2]),
    road('s', [[0, -200], [0, 0]], B, [3, 0]), road('n', [[0, 0], [0, 200]], B, [0, 4])], { boundary: RING(200) });
  for (const [signalMode, rate, seed] of [['fixed', 1.6, 3], ['actuated', 1.6, 3], ['actuated', 2.2, 7]]) {
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate, seed, warmup: 0, measure: 900, signalPolicy: 'guess', signalMode });
    let bad = 0;
    for (let i = 0; i < 4000; i++) {
      sim.step();
      if (i % 5) continue;
      const { count, data } = sim.positions(), lat = sim.lateralOffsets();
      const polys = Array.from({ length: count }, (_, k) => body(data[4 * k], data[4 * k + 1], data[4 * k + 2], lat[k]));
      for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
        if (Math.hypot(data[4 * a] - data[4 * b], data[4 * a + 1] - data[4 * b + 1]) < 8 && overlap(polys[a], polys[b])) bad++;
      }
    }
    assert.equal(bad, 0, `${signalMode} ${rate}: ${bad} çakışan gövde örneği`);
  }
});
