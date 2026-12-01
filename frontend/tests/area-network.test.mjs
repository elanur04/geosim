// Küçük alan seçilince kopan sokaklar: çevreden bağlantı yolu ekleme.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectedAreaRoads, connectedShare, expandRing } from '../src/app/areaNetwork.js';
import { clipCollectionToArea, rectangleRing, ringBounds } from '../src/app/geometry.js';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';

const LON0 = 28.95, LAT0 = 41.03, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, ids) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', ...(ids ? { osm_nodes: ids } : {}) } });
const box = (x0, y0, x1, y1) => rectangleRing(at(x0, y1), at(x1, y0));
// Üç paralel sokak; onları bağlayan enine yollar alanın 60 m dışında (y = -60 ve y = 260)
const ladder = (ids = true) => [
  ...[0, 100, 200].map((x, i) => road(`s${i}`, [[x, -60], [x, 260]], ids ? [i, 10 + i] : null)),
  road('alt', [[0, -60], [100, -60], [200, -60]], ids ? [0, 1, 2] : null), road('ust', [[0, 260], [100, 260], [200, 260]], ids ? [10, 11, 12] : null),
  road('uzak', [[5000, 0], [5100, 0]], ids ? [90, 91] : null),
];
const ring = box(-20, 0, 220, 200);

test('kopuk sokaklar çevreden eklenen yolla bağlanır; uzaktaki yol alınmaz', () => {
  for (const ids of [true, false]) {
    const roads = ladder(ids), cut = clipCollectionToArea(roads, ring).roads;
    assert.ok(Math.abs(connectedShare(cut, ring) - 1 / 3) < 0.01, 'kırpılınca üç ayrı sokak');
    const net = connectedAreaRoads(roads, ring);
    assert.equal(net.marginM, 75); // yeten en küçük pay
    assert.ok(net.share > 0.99);
    assert.ok(Math.abs(net.baseShare - 1 / 3) < 0.01);
    assert.ok(!net.roads.some(r => String(r.id).startsWith('uzak')));
    const g = buildRoadGraph(net.roads, graphOptions({ profile: 'research' }));
    assert.equal(g.report.largestLengthShare, 1);
    // Genişletilen sınır alanı kapsar
    const a = ringBounds(ring), b = ringBounds(net.simRing);
    assert.ok(b.west < a.west && b.east > a.east && b.north > a.north && b.south < a.south);
  }
});

test('zaten bağlı alan değişmez; context kapalıyken (bilimsel) sınır aynen kalır', () => {
  const whole = connectedAreaRoads(ladder(), box(-50, -100, 250, 300));
  assert.deepEqual([whole.marginM, whole.roads.length], [0, 5]);
  const off = connectedAreaRoads(ladder(), ring, { context: false });
  assert.equal(off.marginM, 0);
  assert.equal(off.simRing, ring);
  assert.equal(off.roads.length, 3);
});

test('çevrede veri yoksa uydurulmaz: alan olduğu gibi kalır, düşük pay bildirilir', () => {
  const cut = clipCollectionToArea(ladder(), ring).roads; // kırpılmış kayıt: dışarıda yol yok
  const net = connectedAreaRoads(cut, ring);
  assert.equal(net.marginM, 0);
  assert.ok(net.share < 0.4);
  assert.equal(net.roads.length, 3);
});

test('bağlanmayan çevre yolları ve sınır kırıntıları alınmaz', () => {
  const roads = [...ladder(), road('kirinti', [[212, 20], [300, 20]], [70, 71]), road('yalniz', [[230, 100], [260, 100]], [80, 81])];
  const net = connectedAreaRoads(roads, ring);
  assert.ok(!net.roads.some(r => /^(kirinti|yalniz)/.test(String(r.id))));
  assert.equal(net.roads.length, 5);
});

test('köprü üstten geçerken alttaki yola bağlanmış sayılmaz', () => {
  const roads = [road('a', [[0, 0], [200, 0]]), { ...road('k', [[100, -100], [100, 100]]), properties: { type: 'road', highway: 'primary', bridge: 'yes', layer: '1' } }];
  assert.ok(connectedShare(roads, box(-10, -110, 210, 110)) < 0.6);
});

test('expandRing: her yönde metre kadar büyür', () => {
  const a = ringBounds(ring), b = ringBounds(expandRing(ring, 100));
  assert.ok(Math.abs((b.north - a.north) / DY - 100) < 1e-6);
  assert.ok(Math.abs((b.east - a.east) / DX - 100) < 0.1);
});
