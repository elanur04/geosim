import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipCollectionToArea, clipLine, polygonIssues, rectangleRing, footprintArea } from '../src/app/geometry.js';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';

const ring = rectangleRing([0, 1], [1, 0]);

test('clipLine: sınırı geçen yol sınırda kesilir, OSM düğüm kimlikleri korunur', () => {
  const pieces = clipLine([[-1, 0.5], [0.5, 0.5], [2, 0.5]], ring, [10, 11, 12], 'c');
  assert.equal(pieces.length, 1);
  const [p] = pieces;
  assert.deepEqual(p.coords.map(c => c.map(v => Number(v.toFixed(6)))), [[0, 0.5], [0.5, 0.5], [1, 0.5]]);
  assert.deepEqual(p.ids, ['c_0', 11, 'c_1']);
});

test('clipLine: alandan çıkıp yeniden giren yol iki parçaya ayrılır', () => {
  const pieces = clipLine([[0.2, 0.2], [0.2, 2], [0.8, 2], [0.8, 0.2]], ring);
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].ids, null);
});

test('clipCollectionToArea: bina ağırlık merkeziyle seçilir, kırpılan yollar graf kurar', () => {
  const sq = (x, y) => ({ type: 'Feature', id: `b${x}${y}`, properties: { type: 'building' },
    geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 0.1, y], [x + 0.1, y + 0.1], [x, y + 0.1], [x, y]]] } });
  const road = (id, coords) => ({ type: 'Feature', id, properties: { type: 'road', highway: 'residential', oneway: 'no' }, geometry: { type: 'LineString', coordinates: coords } });
  const scale = c => c.map(([x, y]) => [28.9 + x * 0.002, 41 + y * 0.002]);
  const r = rectangleRing([28.9, 41.002], [28.902, 41]);
  const features = [
    { ...sq(0.4, 0.4), geometry: { type: 'Polygon', coordinates: [scale([[0.4, 0.4], [0.5, 0.4], [0.5, 0.5], [0.4, 0.5], [0.4, 0.4]])] } },
    { ...sq(2, 2), id: 'out', geometry: { type: 'Polygon', coordinates: [scale([[2, 2], [2.1, 2], [2.1, 2.1], [2, 2.1], [2, 2]])] } },
    road('h', scale([[-0.5, 0.5], [0.5, 0.5], [1.5, 0.5]])),
    road('v', scale([[0.5, -0.5], [0.5, 0.5], [0.5, 1.5]])),
  ];
  const out = clipCollectionToArea(features, r);
  assert.equal(out.buildings.length, 1);
  assert.equal(out.roads.length, 2);
  assert.equal(out.clippedRoads, 2);
  const graph = buildRoadGraph(out.roads);
  assert.equal(graph.report.components, 1);
  assert.ok(graph.nodes.length >= 5); // dört sınır ucu + kesişim
});

test('clipLine: iki ucu dışarıda olan geçiş segmenti içerideki parçayı korur (QA-06)', () => {
  const pieces = clipLine([[-1, 0.5], [2, 0.5]], ring, [100, 200], 'x');
  assert.equal(pieces.length, 1);
  assert.deepEqual(pieces[0].coords.map(c => c.map(v => Number(v.toFixed(6)))), [[0, 0.5], [1, 0.5]]);
  assert.deepEqual(pieces[0].ids, ['x_0', 'x_1']);
});

test('polygonIssues ve footprintArea', () => {
  assert.deepEqual(polygonIssues({ type: 'Polygon', coordinates: [ring] }), []);
  const bow = [[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]];
  assert.ok(polygonIssues({ type: 'Polygon', coordinates: [bow] }).includes('kendini kesen kenar'));
  assert.ok(polygonIssues({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }).includes('halka kapalı değil'));
  assert.ok(polygonIssues({ type: 'Polygon', coordinates: [[[0, 0], [1, 1], [2, 2], [0, 0]]] }).includes('alan sıfır'));
  const a = footprintArea({ type: 'Polygon', coordinates: [rectangleRing([29, 41.0001], [29.0001, 41])] });
  assert.ok(a > 80 && a < 95, `beklenen ~93 m², bulunan ${a}`);
});
