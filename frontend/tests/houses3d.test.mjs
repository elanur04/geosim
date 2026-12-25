// 3B ev görünümü (yalnız çizim): cephe rengi, pencere kodları, kırma / düz çatı geometrisi, karolar
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { facadeColor, hipRoofFaces, minRotatedRect, FLOOR_M } from '../src/app/houses3d.js';
import { LOW_M, cityParts, cityTileMesh, cityTiles } from '../src/app/cityMesh.js';

const LON0 = 28.86, LAT0 = 40.98, KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KY = 111320;
const rectFeature = (id, w, d, angle = 0, x0 = 0, floors = null) => {
  const c = Math.cos(angle), s = Math.sin(angle);
  const pts = [[0, 0], [w, 0], [w, d], [0, d], [0, 0]].map(([x, y]) => [LON0 + (x0 + x * c - y * s) / KX, LAT0 + (x * s + y * c) / KY]);
  return { type: 'Feature', id, geometry: { type: 'Polygon', coordinates: [pts] }, properties: { type: 'building', floors } };
};

test('en küçük döndürülmüş dikdörtgen: döndürülmüş 12 × 6 m kutu', () => {
  const a = 0.6, pts = [[0, 0], [12, 0], [12, 6], [0, 6]].map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
  const r = minRotatedRect(pts);
  assert.ok(Math.abs(r.a - 12) < 1e-6 && Math.abs(r.b - 6) < 1e-6, JSON.stringify(r));
  assert.ok(Math.abs(Math.abs(r.ux * Math.cos(a) + r.uy * Math.sin(a)) - 1) < 1e-6); // uzun eksen dönük kenara paralel
});

test('kırma çatı: iki yamuk + iki üçgen, mahya saçaktan yüksek; kare tabanda piramit', () => {
  const faces = hipRoofFaces({ cx: 0, cy: 0, ux: 1, uy: 0, a: 12, b: 6, area: 72 }, 9.6);
  assert.deepEqual(faces.map((f) => f.length), [4, 4, 3, 3]);
  const zs = faces.flat().map((p) => p[2]);
  assert.equal(Math.min(...zs), 9.6);
  assert.ok(Math.max(...zs) > 9.6 + 1.5 && Math.max(...zs) <= 9.6 + 3.4);
  const pyramid = hipRoofFaces({ cx: 0, cy: 0, ux: 1, uy: 0, a: 8, b: 8, area: 64 }, 6);
  assert.ok(pyramid.every((f) => f.length === 3));
});

// uv.u kodları: ≥ 0 cephe, −1 düz duvar, −3 düz çatı, ≤ −10 kiremit
const count = (part, test) => { let n = 0; for (let i = 0; i < part.texCoords.length; i += 2) if (test(part.texCoords[i], part.texCoords[i + 1])) n++; return n; };
const maxZ = (part) => { let z = -Infinity; for (let i = 2; i < part.positions.length; i += 3) z = Math.max(z, part.positions[i]); return z; };

test('bina ağı: alçak dikdörtgen kiremit çatılı, yüksek ya da büyük bina düz çatılı; pencere katı kata uyar', () => {
  const low = rectFeature('a', 12, 8), tall = rectFeature('b', 20, 15, 0, 40), odd = rectFeature('c', 30, 30, 0.3, 100);
  const h = { a: 3 * FLOOR_M, b: 8 * FLOOR_M, c: 2 * FLOOR_M };
  const [a, b, c] = cityParts([low, tall, odd], [LON0, LAT0], (f) => h[f.id]).map((p) => p.full);
  assert.ok(count(a, (u) => u <= -10) > 0 && count(a, (u) => u === -3) === 0);
  for (const flat of [b, c]) assert.ok(count(flat, (u) => u === -3) > 0 && count(flat, (u) => u <= -10) === 0);
  assert.ok(maxZ(a) > h.a + 1.5);                               // mahya saçaktan yüksek
  assert.ok(count(b, (u, v) => u >= 0 && Math.abs(v - 8) < 1e-5) > 0); // 8 kat → cephe v = 8'de biter
  for (const p of [a, b, c]) assert.ok([...p.positions, ...p.normals, ...p.colors, ...p.texCoords].every(Number.isFinite));
  assert.deepEqual(facadeColor('x', 2), facadeColor('x', 2));    // renk kimliğe göre sabit
});

test('bina ağı: yükseklik ölçeği kat sayısını değiştirmez, geçersiz geometri atlanır', () => {
  const f = rectFeature('a', 12, 8), top = (scale) => { const p = cityParts([f], [LON0, LAT0], () => 3 * FLOOR_M * scale, scale)[0].full; let v = 0; for (let i = 0; i < p.texCoords.length; i += 2) if (p.texCoords[i] >= 0) v = Math.max(v, p.texCoords[i + 1]); return v; };
  assert.ok(Math.abs(top(1) - 3) < 1e-5 && Math.abs(top(0.6) - 3) < 1e-5);
  assert.equal(cityParts([{ type: 'Feature', id: 'z', geometry: null, properties: {} }], [LON0, LAT0], () => 9).length, 0);
});

test('şehir karoları: odaktaki bina alçalır, uzaktaki karo yeniden kurulmaz', () => {
  const near = rectFeature('a', 12, 8), far = rectFeature('b', 12, 8, 0, 600);
  const tiles = cityTiles(cityParts([near, far], [LON0, LAT0], () => 3 * FLOOR_M));
  assert.equal(tiles.length, 2);
  const before = tiles.map((t) => cityTileMesh(t)), after = tiles.map((t) => cityTileMesh(t, [6, 4]));
  assert.notEqual(after[0], before[0]); assert.equal(after[1], before[1]);
  assert.ok(maxZ({ positions: after[0].attributes.positions.value }) <= LOW_M + 0.01); // eğimli çatı da kalkar, araç örtülmez
});

test('simülasyon binaları: yapay zekâ tespitleri çıkar, OSM / Mapbox eki / elle çizilen kalır', async () => {
  const { withoutAiBuildings } = await import('../src/app/buildingSource.js');
  const b = (id, props) => ({ id, properties: { type: 'building', ...props } });
  const list = [b('osm', { source: 'osm' }), b('mapbox', { source: 'osm', geometry_source: 'mapbox_vector' }), b('el', { source: 'manual' }),
    b('rf', { source: 'roboflow' }), b('dino', { source: 'dinov3' }), b('etiketli', { source: 'osm', _source: 'ai' })];
  assert.deepEqual(withoutAiBuildings(list).map((x) => x.id), ['osm', 'mapbox', 'el']);
  assert.deepEqual(withoutAiBuildings(null), []);
});
