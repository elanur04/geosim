// Motorun her adımda koruması gereken değişmezler (çok şerit, dinamik rota, kavşak kuralları).
// Farklı ağ biçimleri, yoğunluklar ve tohumlarla adım adım denetlenir.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
import { checkInvariants } from './helpers/invariants.mjs';

const LON0 = 32.34, LAT0 = 41.63;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (xm, ym) => [LON0 + xm * DX, LAT0 + ym * DY];
const road = (id, pts, extra = {}, nodes = null) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, ...(nodes ? { osm_nodes: nodes } : {}), ...extra } });
const square = (x, y, s = 12) => ({ type: 'Feature', id: `b${x}_${y}`, properties: { type: 'building', source: 'osm', geometry_source: 'overpass', floors: 4 },
  geometry: { type: 'Polygon', coordinates: [[at(x - s, y - s), at(x + s, y - s), at(x + s, y + s), at(x - s, y + s), at(x - s, y - s)]] } });

// 4x4 ızgara: 1. satır ve 2. sütun ana arter (çift yön 4 şerit), diğerleri tek şerit; dışa açılan kollar sınır kapısı
function mixedGrid() {
  const n = 4, step = 120, roads = [];
  for (let r = 0; r < n; r++) roads.push(road(`h${r}`, Array.from({ length: n }, (_, c) => [c * step, r * step]),
    r === 1 ? { highway: 'primary', lanes: '4' } : {}, Array.from({ length: n }, (_, c) => r * 10 + c)));
  for (let c = 0; c < n; c++) roads.push(road(`v${c}`, Array.from({ length: n }, (_, r) => [c * step, r * step]),
    c === 2 ? { highway: 'secondary', lanes: '2' } : {}, Array.from({ length: n }, (_, r) => r * 10 + c)));
  // Sınıra uzanan kollar: arter iki yönde, bir tek yönlü giriş ve bir tek yönlü çıkış
  roads.push(road('wIn', [[-150, step], [0, step]], { highway: 'primary', lanes: '4' }, [900, 10]));
  roads.push(road('eOut', [[3 * step, step], [3 * step + 150, step]], { highway: 'primary', lanes: '4' }, [13, 901]));
  roads.push(road('sIn', [[2 * step, -150], [2 * step, 0]], { highway: 'secondary', oneway: 'yes' }, [902, 2]));
  roads.push(road('nOut', [[step, 3 * step], [step, 3 * step + 150]], { oneway: 'yes' }, [31, 903]));
  const ring = [at(-150, -150), at(3 * step + 150, -150), at(3 * step + 150, 3 * step + 150), at(-150, 3 * step + 150), at(-150, -150)];
  const buildings = Array.from({ length: 9 }, (_, i) => square((i % 3) * step + 60, Math.floor(i / 3) * step + 60));
  return { roads, ring, buildings };
}

// Şerit düşümü: 3 şerit → 1 şerit → 2 şerit, sınırdan sınıra tek yön
function laneDrop() {
  const roads = [road('a', [[0, 0], [300, 0]], { highway: 'primary', oneway: 'yes', lanes: '3' }, [1, 2]),
    road('b', [[300, 0], [400, 0]], { highway: 'primary', oneway: 'yes', lanes: '1' }, [2, 3]),
    road('c', [[400, 0], [800, 0]], { highway: 'primary', oneway: 'yes', lanes: '2' }, [3, 4])];
  return { roads, ring: [at(0, -50), at(800, -50), at(800, 50), at(0, 50), at(0, -50)], buildings: [] };
}

function runChecked(net, opts, label, every = 5) {
  const graph = buildRoadGraph(net.roads, { boundary: net.ring, laneMode: opts.laneMode ?? 'osm' });
  const { weights } = nodeWeights(graph, net.buildings);
  const sim = new Simulation(graph, weights, { warmup: 30, measure: 150, ...opts });
  while (!sim.finished) { sim.step(); if (sim.tick % every === 0) checkInvariants(sim, label); }
  return sim.summary();
}

test('değişmezler: karışık şeritli ızgara, tüm yoğunluk / rota / şerit modları', () => {
  const net = mixedGrid();
  for (const rate of [0.3, 1.5, 4.0]) for (const routing of ['static', 'dynamic']) for (const laneMode of ['osm', 'single']) {
    for (const seed of SEEDS.slice(0, 2)) {
      const s = runChecked(net, { rate, seed, routing, laneMode, rerouteInterval: 10 }, `ızgara λ=${rate} ${routing} ${laneMode} ${seed}`);
      assert.equal(s.overlapEvents, 0);
      assert.ok(s.completedTotal > 0);
    }
  }
});

test('değişmezler: şerit düşümü (3→1→2) aşırı yükte bile kilitlenmeden boşalır', () => {
  const net = laneDrop();
  for (const rate of [0.5, 2.5]) for (const seed of SEEDS.slice(0, 3)) {
    const s = runChecked(net, { rate, seed }, `şerit düşümü λ=${rate} ${seed}`, 1);
    assert.equal(s.overlapEvents, 0);
    assert.equal(s.gridlock, false);
  }
});

test('şerit düşümü: darboğaz tek şerit kapasitesini aşmaz, fermuar birleşmede ani durma olmaz', () => {
  const drop = laneDrop();
  const plain = { ...drop, roads: [road('a', [[0, 0], [800, 0]], { highway: 'primary', oneway: 'yes', lanes: '1' }, [1, 4])] };
  const run = (net) => {
    const graph = buildRoadGraph(net.roads, { boundary: net.ring });
    return new Simulation(graph, new Float64Array(graph.nodes.length), { rate: 3, seed: SEEDS[0], warmup: 60, measure: 300 }).run();
  };
  const single = run(plain), merged = run(drop);
  // 3 şeritten 1 şeride inen yol, baştan sona tek şeritli yoldan fazla araç geçiremez;
  // birleşmedeki kapasite düşüşü makul sınırda kalmalı (literatür ~%5–30)
  assert.ok(merged.completedTotal <= single.completedTotal, `${merged.completedTotal} > ${single.completedTotal}`);
  assert.ok(merged.completedTotal >= 0.65 * single.completedTotal, `${merged.completedTotal} / ${single.completedTotal}`);
  assert.equal(merged.hardStops, 0);
  assert.equal(merged.overlapEvents, 0);
});
