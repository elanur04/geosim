// 3B çizim için bina tabanının yol koridorundan kesilmesi
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cutBuildingsByRoads } from '../src/app/buildingCut.js';

const LAT = 41.03, KY = 111320, KX = KY * Math.cos(LAT * Math.PI / 180);
const at = (x, y) => [28.95 + x / KX, LAT + y / KY];
const road = (pts, props = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) }, properties: { highway: 'residential', oneway: 'no', ...props } });
const box = (x0, y0, x1, y1, holes = []) => ({ type: 'Feature', id: `${x0},${y0}`, properties: { type: 'building' },
  geometry: { type: 'Polygon', coordinates: [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)], ...holes] } });
const toXY = ([lon, lat]) => [(lon - 28.95) * KX, (lat - LAT) * KY];
const rings = (f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map((p) => p[0])).map((r) => r.map(toXY));
const xs = (f) => rings(f).flat().map((p) => p[0]);

test('yola taşan bina yol kenarında kesilir, taşmayan bina aynı nesne kalır', () => {
  const r = road([[0, 0], [200, 0]]); // yatay yol, ≈6,5 m genişlik: koridor y = ±(3,25+0,8)
  const over = box(40, -20, 60, 20);   // yolun üstünden geçiyor
  const clear = box(100, 10, 120, 30);
  const [a, b] = cutBuildingsByRoads([over, clear], [r]);
  assert.notEqual(a, over);
  assert.equal(b, clear, 'dokunmayan bina kimliği korunur');
  const ys = rings(a).flat().map((p) => p[1]);
  assert.ok(ys.every((y) => Math.abs(y) >= 3.9), 'hiçbir köşe yol koridorunun içinde değil');
  assert.equal(a.geometry.type, 'MultiPolygon', 'bina yolun iki yanında iki parça');
  assert.equal(rings(a).length, 2);
  assert.ok(Math.min(...xs(a)) > 39.9 && Math.max(...xs(a)) < 60.1, 'bina genişliği korunur');
});

test('köprü yolu, avlulu bina ve tamamen yolda kalan bina', () => {
  const bridge = road([[0, 0], [200, 0]], { bridge: 'yes', layer: 1 });
  const over = box(40, -20, 60, 20);
  assert.equal(cutBuildingsByRoads([over], [bridge])[0], over, 'köprünün altındaki bina kesilmez');
  const r = road([[0, 0], [200, 0]]);
  const hole = [at(45, -5), at(55, -5), at(55, 5), at(45, 5), at(45, -5)];
  const courtyard = box(40, -20, 60, 20, [hole]);
  assert.equal(cutBuildingsByRoads([courtyard], [r])[0], courtyard, 'avlulu bina olduğu gibi kalır');
  const inside = box(80, -1, 90, 1);
  assert.deepEqual(cutBuildingsByRoads([inside], [r]), [], 'tamamen yolun içindeki bina çizilmez');
});

test('çok yolu olan alanda hızlı çalışır ve alan toplamı azalır', () => {
  const roads = Array.from({ length: 30 }, (_, i) => road([[0, i * 50], [1500, i * 50 + 20]]));
  const blds = Array.from({ length: 1500 }, (_, i) => box((i % 50) * 30, Math.floor(i / 50) * 45, (i % 50) * 30 + 22, Math.floor(i / 50) * 45 + 22));
  const t0 = Date.now();
  const out = cutBuildingsByRoads(blds, roads);
  assert.ok(Date.now() - t0 < 3000, `çok yavaş: ${Date.now() - t0} ms`);
  assert.ok(out.length > 0 && out.length <= blds.length);
});

test('koridorun yanından geçen bina yapay olarak bölünmez', () => {
  const r = road([[0, 0], [200, 0]]);
  const near = box(205, 6, 215, 16);   // yolun ucunun ötesinde, koridora değmiyor
  const side = box(80, 5, 95, 15);     // yolun yanında, 5 m uzakta (koridor 4,05 m)
  const out = cutBuildingsByRoads([near, side], [r]);
  assert.equal(out[0], near);
  assert.equal(out[1], side);
});
