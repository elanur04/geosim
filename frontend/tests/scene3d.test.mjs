// 3B sahne ve etki yardımcıları (yalnız çizim / gösterim): araç ağı, güneş, şerit çizgisi, kapalı yol nesneleri,
// yeni yol çakışması, ağaç yerleşimi, fark etiketleri ve İBB saatlik satırları
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CAR_LENGTH_M, CAR_STYLES, CAR_WIDTH_M, carLook, carMesh } from '../src/app/carMesh.js';
import { sceneLight, sunPosition } from '../src/app/daylight.js';
import { laneMarkings, markingOffsets } from '../src/app/roadMarkings.js';
import { closurePaint3d, closurePieces, newRoadLayers3d } from '../src/app/roadworks3d.js';
import { nearestRoad, overlapShare } from '../src/app/streetTools.js';
import { flowPaint, labelled } from '../src/app/impact3d.js';
import { placeScenery } from '../src/app/scenery3d.js';

const LON = 28.95, LAT = 41.03, KY = 6371008.8 * Math.PI / 180, KX = KY * Math.cos(LAT * Math.PI / 180);
const ll = ([x, y]) => [LON + x / KX, LAT + y / KY];
const road = (id, pts, props = {}) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(ll) }, properties: { type: 'road', highway: 'residential', ...props } });

test('araç ağı: her biçim gerçek otomobil ölçüsünde, geçersiz sayı yok, görünüm kimliğe göre sabit', () => {
  for (const s of CAR_STYLES) {
    const p = carMesh(s).attributes.positions.value; let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const uv = carMesh(s).attributes.texCoords.value;
    for (let i = 0; i < p.length / 3; i++) { const mat = Math.round(uv[i * 2]); if (mat === 6 || mat === 7) continue; for (let k = 0; k < 3; k++) { assert.ok(Number.isFinite(p[i * 3 + k])); lo[k] = Math.min(lo[k], p[i * 3 + k]); hi[k] = Math.max(hi[k], p[i * 3 + k]); } }
    assert.ok(Math.abs(hi[0] - lo[0] - CAR_LENGTH_M) < 0.25, `${s} boy ${hi[0] - lo[0]}`);
    assert.ok(hi[1] - lo[1] >= CAR_WIDTH_M - 0.1 && hi[1] - lo[1] < CAR_WIDTH_M + 0.35, `${s} en ${hi[1] - lo[1]}`);
    assert.ok(hi[2] > 1.3 && hi[2] < 1.9, `${s} yükseklik ${hi[2]}`);
  }
  assert.deepEqual(carLook(17), carLook(17));
});

test('güneş: öğlen en yüksekte ve güneyde, gece ufkun altında; ışık buna uyar', () => {
  const noon = sunPosition(12.9), deg = 180 / Math.PI;
  assert.ok(noon.elevation * deg > 28 && noon.elevation * deg < 33); // 15 Kasım, 41° K: 90 − 41 − 18,4
  assert.ok(Math.abs(noon.azimuth * deg - 180) < 5);
  assert.ok(sunPosition(22).elevation < 0);
  assert.equal(sceneLight('day').night, 0); assert.equal(sceneLight('night').night, 1);
  assert.ok(sceneLight('auto', 12).direction[2] < 0); // ışık aşağı doğru
});

test('şerit çizgisi: çift yönde orta çizgi, tek şeritli tek yönde çizgi yok, kavşak yakını boş', () => {
  assert.deepEqual(markingOffsets({ highway: 'residential' }), [0]);
  assert.deepEqual(markingOffsets({ highway: 'residential', oneway: 'yes', lanes: '1' }), []);
  assert.equal(markingOffsets({ highway: 'primary', oneway: 'yes', lanes: '3' }).length, 2);
  const roads = [road('a', [[-50, 0], [0, 0]]), road('b', [[0, 0], [50, 0]]), road('c', [[0, 0], [0, 50]])], marks = laneMarkings(roads);
  assert.ok(marks.length > 8);
  for (const m of marks) for (const [x, y] of m.path) assert.ok(Math.hypot((x - LON) * KX, (y - LAT) * KY) > 7);
});

test('kapalı yol: birbirine bağlı iki parçada yalnız iki uçta bariyer', () => {
  const p = closurePieces([road('a', [[0, 0], [40, 0]], { name: 'Deneme Sokağı' }), road('b', [[40, 0], [80, 0]])]);
  assert.equal(p.barriers.length, 2); assert.ok(p.cones.length > 4);
});

test('yeni yol çakışması: mevcut yolun üstündeki çizim yakalanır, iki sokağı bağlayan yol yakalanmaz', () => {
  const roads = [road('a', [[0, 0], [100, 0]]), road('b', [[0, 100], [100, 100]])];
  assert.ok(overlapShare([[0, 3], [100, 4]].map(ll), roads) > 0.95);
  assert.ok(overlapShare([[50, 0], [50, 100]].map(ll), roads) < 0.1);
  assert.equal(overlapShare(null, roads), 0);
  assert.equal(nearestRoad(roads, ll([50, 6]))?.id, 'a'); assert.equal(nearestRoad(roads, ll([50, 50])), null);
});

test('fark etiketleri: yakın etiketlerden büyüğü kalır, seçilen sokak hep etiketli', () => {
  const f = (key, x, diff) => ({ key, diff, path: [[x, 0], [x + 10, 0]].map(ll) });
  const flows = [f('a', 0, 100), f('b', 20, -60), f('c', 200, 50), f('d', 400, 5)];
  assert.deepEqual(labelled(flows, 100).map((x) => x.key), ['a', 'c']);
  assert.deepEqual(labelled(flows, 100, 'd').map((x) => x.key), ['d', 'a', 'c']);
});

test('ağaçlar yalnız park içinde, bina ve yol dışında; ağaçlıksız alanda ağaç yok; yaya geçidi yola dizilir', () => {
  const ring = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]].map(ll);
  const house = { type: 'Feature', id: 'h', geometry: { type: 'Polygon', coordinates: [[[40, 40], [60, 40], [60, 60], [40, 60], [40, 40]].map(ll)] }, properties: {} };
  const opts = { roads: [road('a', [[0, 20], [100, 20]])], buildings: [house], origin: [LON, LAT] };
  const p = placeScenery({ green: [{ ring, wooded: true }], crossings: [{ p: ll([50, 20]) }] }, opts);
  assert.ok(p.trees.length > 30 && p.trees.every((t) => !t.real)); assert.ok(p.zebra.length >= 5);
  for (const { p: [x, y] } of p.trees) { assert.ok(x > -0.1 && x < 100.1 && y > -0.1 && y < 100.1); assert.ok(!(x > 40 && x < 60 && y > 40 && y < 60)); assert.ok(Math.abs(y - 20) > 5); }
  assert.equal(placeScenery({ green: [{ ring, wooded: false }] }, opts).trees.length, 0);
  assert.deepEqual(p.trees, placeScenery({ green: [{ ring, wooded: true }] }, opts).trees); // aynı girdi, aynı yerleşim
});

test('İBB saatlik karşılaştırma verisi: 24 saat, ayarın yapıldığı ve doğrulanan saatler ayrı, hata satırlarla tutarlı', () => {
  const c = JSON.parse(readFileSync(new URL('../src/simulation/data/calibration-check-t2-atakoy.json', import.meta.url), 'utf8'));
  assert.deepEqual(c.rows.map((r) => r.hour), Array.from({ length: 24 }, (_, h) => h));
  const v = c.rows.filter((r) => r.use === 'validation'); assert.equal(v.length, 12);
  assert.ok(Math.abs(Math.sqrt(v.reduce((s, r) => s + (r.model - r.observed) ** 2, 0) / 12) - c.validation.rmseKmh) < 1e-9);
});

test('yeni yol, kapalı yol ve akış farkı zemine yatar: yükselen katman yok, yeni yolun üstüne fark çizilmez', () => {
  const path = [[0, 0], [60, 0]].map(ll), other = [[0, 40], [60, 40]].map(ll);
  assert.ok(newRoadLayers3d([path], sceneLight('day')).every(l => !l.props.extruded && l.constructor.layerName === 'PathLayer'));
  assert.equal(closurePaint3d([road('k', [[0, 0], [60, 0]])], sceneLight('day')).constructor.layerName, 'PathLayer');
  const paint = flowPaint([{ key: 'n', name: 'Yeni yol', path, diff: 101 }, { key: 'o', name: null, path: other, diff: -79 }]);
  assert.equal(paint[0].constructor.layerName, 'PathLayer'); assert.ok(!paint[0].props.extruded);
  assert.deepEqual([...new Set(paint[0].props.data.map(d => d.key))], ['o']);
  assert.deepEqual(paint[1].props.data.map(d => d.key), ['o']);
});
