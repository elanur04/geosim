// S1 (cadde kapatma) ve S2 (yeni bağlantı) seçim kuralları
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { buildScenarios, proposeClosure, proposeConnector, reachabilityPreserved, streetBlocks } from '../src/simulation/scenarios.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes, extra = {}) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes, ...extra } });
const box = (id, x, y, s = 12) => ({ type: 'Feature', id, properties: { type: 'building', source: 'osm', floors: 3 },
  geometry: { type: 'Polygon', coordinates: [[at(x - s, y - s), at(x + s, y - s), at(x + s, y + s), at(x - s, y + s), at(x - s, y - s)]] } });

// 4×4 ızgara (100 m): alttaki yatay yol ana arter (primary), diğerleri mahalle sokağı.
// Üstte uçları 100 m, yol üzerinden 340 m olan iki çıkmaz sokak (S2 için tek kısayol yeri).
function city({ extra = [] } = {}) {
  const roads = [];
  for (let r = 0; r < 4; r++) roads.push(road(`h${r}`, [0, 1, 2, 3].map((c) => [c * 100, r * 100]), [0, 1, 2, 3].map((c) => r * 10 + c), r === 0 ? { highway: 'primary' } : {}));
  for (let c = 0; c < 4; c++) roads.push(road(`v${c}`, [0, 1, 2, 3].map((r) => [c * 100, r * 100]), [0, 1, 2, 3].map((r) => r * 10 + c)));
  roads.push(road('c1', [[100, 300], [100, 420]], [31, 91]), road('c2', [[200, 300], [200, 420]], [32, 92]), ...extra);
  const buildings = [];
  for (let i = 0; i < 9; i++) buildings.push(box(`b${i}`, (i % 3) * 100 + 50, Math.floor(i / 3) * 100 + 50, 20));
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  return { g, buildings, weights: nodeWeights(g, buildings).weights };
}

test('sokak blokları: iki kavşak arası, iki yönüyle; ana arter ve kısa parçalar kapatılmaz', () => {
  const { g, weights } = city();
  const blocks = streetBlocks(g);
  // Her yönlü kenar tam bir blokta
  const all = blocks.flatMap((b) => b.edges);
  assert.equal(all.length, g.edges.length);
  assert.equal(new Set(all).size, g.edges.length);
  const c = proposeClosure(g, weights, { externalShare: 0 });
  assert.ok(c, 'aday bulunmalı');
  assert.ok(c.candidates.length >= 1 && c.candidates.length <= 3);
  for (const cand of [c, ...c.candidates]) {
    assert.ok(!cand.highway.includes('primary'), `ana arter kapatılmamalı: ${cand.highway}`);
    assert.ok(cand.lengthM >= 60 && cand.lengthM <= 400);
    assert.ok(cand.routeShare > 0 && cand.routeShare <= 1, `pay ${cand.routeShare}`); // yolculuk başına bir kez sayılır
  }
  // İki yön birlikte kapanır ve ağ bölünmez
  const ids = new Set(c.edgeIds), closed = g.edges.filter((e) => ids.has(e.id));
  assert.ok(closed.some((e) => closed.some((f) => f.from === e.to && f.to === e.from)));
  const sc = buildScenarios(g, weights, { externalShare: 0 });
  assert.ok(reachabilityPreserved(g, sc.S1.graph));
  assert.equal(sc.S1.graph.edges.length, g.edges.length - c.edgeIds.length);
  assert.ok(c.paths.length >= 1 && c.paths[0][0].length === 2); // haritada vurgulamak için [boylam, enlem]
});

test('aday seçimi: closureRank / connectorRank ikinci ve üçüncü adayı kurar', () => {
  const { g, weights, buildings } = city();
  const first = buildScenarios(g, weights, { externalShare: 0, buildings });
  const list = first.S1.closure.candidates;
  if (list.length > 1) {
    const second = buildScenarios(g, weights, { externalShare: 0, buildings, closureRank: 1 });
    assert.equal(second.S1.closure.id, list[1].id);
    assert.notEqual(second.S1.closure.id, first.S1.closure.id);
  }
  // Aynı girdiyle aynı seçim (belirlenimci)
  assert.equal(buildScenarios(g, weights, { externalShare: 0, buildings }).S1.closure.id, first.S1.closure.id);
  assert.deepEqual(buildScenarios(g, weights, { externalShare: 0, buildings }).S2.connector.candidates, first.S2.connector.candidates);
});

test('yeni bağlantı: çıkmaz sokakları birleştiren kısayol bulunur; ızgarada kısayol yeri yoktur', () => {
  const { g, weights, buildings } = city();
  const k = proposeConnector(g, weights, { buildings });
  assert.ok(k, 'kısayol bulunmalı');
  assert.ok(k.detour >= 3 && k.euclidM >= 60 && k.euclidM <= 300);
  const ends = [k.from, k.to].map((i) => g.nodes[i].id).sort();
  assert.deepEqual(ends, ['n91', 'n92']);
  assert.equal(k.buildingCheck, true);
  // Uçları farklı adaylar
  const used = k.candidates.flatMap((c) => [c.from, c.to]);
  assert.equal(new Set(used).size, used.length);
});

test('yeni bağlantı binanın içinden geçemez ve mevcut yolu kavşaksız kesemez', () => {
  // Çıkmaz uçların arasına bina konursa o kısayol elenir
  const blocked = city();
  const house = box('ev', 150, 420, 10);
  assert.equal(proposeConnector(blocked.g, blocked.weights, { buildings: [...blocked.buildings, house] }), null);
  // Uçların arasından (onlara bağlanmadan) geçen bir yol varsa kısayol yolu keser: elenir
  const crossed = city({ extra: [road('kesen', [[150, 360], [150, 480]], [70, 71])] });
  const k = proposeConnector(crossed.g, crossed.weights, { buildings: crossed.buildings });
  assert.ok(!k || ![k.from, k.to].every((i) => ['n91', 'n92'].includes(crossed.g.nodes[i].id)));
  assert.ok(proposeConnector(crossed.g, crossed.weights, { buildings: crossed.buildings }) === null || k.rejected.roads >= 1);
});

test('uygun kapatma yoksa S1 kurulmaz (ağaç biçimli ağ: her kapatma ağı böler)', () => {
  const roads = [road('a', [[0, 0], [150, 0]], [1, 2]), road('b', [[150, 0], [300, 0]], [2, 3]), road('c', [[150, 0], [150, 150]], [2, 4])];
  const g = buildRoadGraph(roads, { pruneToMainComponent: false });
  const w = new Float64Array(g.nodes.length).fill(1);
  assert.equal(proposeClosure(g, w, { externalShare: 0 }), null);
  assert.equal(buildScenarios(g, w, { externalShare: 0 }).S1, undefined);
});
