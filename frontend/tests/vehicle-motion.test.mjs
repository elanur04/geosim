// Çizim yumuşatması, hız izleri ve canlı grafik örnekleri (simülasyona dokunmaz)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interpolateFrame, pushSample, stoppedShare, updateTrails } from '../src/app/vehicleMotion.js';
import { buildingHeight, heightInfo, trailSegments, vehicleLayers } from '../src/app/trafficLayers.js';

const frame = (t, rows) => ({ t, count: rows.length, ids: Int32Array.from(rows.map(r => r[0])), data: Float32Array.from(rows.flatMap(r => r.slice(1))),
  offsets: Float32Array.from(rows.map(() => 1.6)), origin: { lon0: 29, lat0: 41 }, network: 1 });

test('yumuşatma: ortak araçlar arada kayar, yeni araç ve uzun sıçrama olduğu gibi kalır', () => {
  const a = frame(0, [[1, 0, 0, 0, 10], [2, 0, 0, 0, 0]]);
  const b = frame(0.1, [[1, 10, 0, 0, 12], [2, 100, 0, 0, 0], [3, 5, 5, 0, 1]]);
  const m = interpolateFrame(a, b, 0.5);
  assert.equal(m.data[0], 5);
  assert.equal(m.data[3], 11);
  assert.equal(m.data[4], 100); // 100 m sıçrama yumuşatılmaz
  assert.equal(m.data[8], 5);   // yeni araç
  assert.equal(interpolateFrame(a, b, 1), b);
  assert.equal(b.data[0], 10, 'gelen kare değişmez');
});

test('yumuşatma: yön en kısa yoldan döner', () => {
  const a = frame(0, [[1, 0, 0, 3.0, 5]]), b = frame(0.1, [[1, 1, 0, -3.0, 5]]);
  const h = interpolateFrame(a, b, 0.5).data[2];
  assert.ok(Math.abs(Math.abs(h) - Math.PI) < 0.01, `π civarı olmalı: ${h}`);
});

test('iz: son noktalar tutulur, ağdan çıkan araç silinir, iz solarak çizilir', () => {
  const trails = new Map();
  for (let k = 0; k < 12; k++) updateTrails(trails, frame(k / 10, [[1, k, 0, 0, 8], [2, 0, k, Math.PI / 2, 1]]), 8);
  assert.equal(trails.get(1).length, 8);
  const segs = trailSegments(frame(1.2, [[1, 11.5, 0, 0, 8], [2, 0, 11.5, Math.PI / 2, 1]]), trails, 1);
  assert.equal(segs.length, 14);
  const alphas = segs.slice(0, 7).map(s => s.color[3]);
  assert.deepEqual([...alphas].sort((x, y) => x - y), alphas, 'kuyruktan başa doğru koyulaşır');
  updateTrails(trails, frame(1.3, [[2, 0, 12, 0, 1]]), 8);
  assert.equal(trails.has(1), false);
});

test('3B: araç gövdesi yükseltilir, izler katmana eklenir', () => {
  const f = frame(0, [[1, 0, 0, 0, 8]]), trails = updateTrails(updateTrails(new Map(), frame(0, [[1, -5, 0, 0, 8]]), 8), f, 8);
  const flat = vehicleLayers(f, 18, false, null, null, {}), solid = vehicleLayers(f, 18, false, null, null, { solid: true, trails });
  assert.equal(flat.find(l => l.id === 'veh-body').props.extruded, false);
  assert.equal(solid.find(l => l.id === 'veh-body').props.extruded, true);
  assert.ok(solid.some(l => l.id === 'veh-trail'));
  assert.equal(solid.find(l => l.id === 'veh-glass').props.data[0].polygon[0].length, 3, 'cam gövdenin üstünde');
});

test('bina yüksekliği: height, yoksa kat, o da yoksa 3 kat', () => {
  assert.equal(buildingHeight({ height: '21' }), 21);
  assert.equal(buildingHeight({ floors: 5 }), 16);
  assert.ok(Math.abs(buildingHeight({}) - 9.6) < 1e-9);
});

test('grafik örnekleri: 2 sn aralık, sıfırlamada baştan; duran araç payı', () => {
  let s = [];
  for (const t of [0, 1, 2, 3, 4.5]) s = pushSample(s, { t });
  assert.deepEqual(s.map(x => x.t), [0, 2, 4.5]);
  assert.deepEqual(pushSample(s, { t: 0 }).map(x => x.t), [0]);
  assert.equal(stoppedShare(frame(0, [[1, 0, 0, 0, 0], [2, 0, 0, 0, 9]])), 0.5);
});

test('3B yükseklik: bilinen değer korunur, tahmin edilen 3 kat ve "bilinmiyor" sayılır', () => {
  assert.deepEqual(heightInfo({ source: 'osm', geometry_source: 'overpass', height: 18, height_source: 'osm' }), { h: 18, known: true });
  assert.equal(heightInfo({ height: 30, height_source: 'area_heuristic' }).known, false); // YZ binası
  assert.equal(heightInfo({ height: 9, height_source: 'display_default' }).known, false);
  // Eski Mapbox kaydı: yükseklik alan formülüyle aynıysa tahmindir; farklıysa Mapbox'ın verdiğidir
  const area = 400, formula = Math.round(Math.min(45, Math.max(9, 9 + Math.sqrt(area) * 0.45)) * 10) / 10;
  assert.equal(heightInfo({ source: 'osm', geometry_source: 'mapbox_vector', area_m2: area, height: formula }).known, false);
  assert.deepEqual(heightInfo({ source: 'osm', geometry_source: 'mapbox_vector', area_m2: area, height: 24 }), { h: 24, known: true });
  assert.equal(heightInfo({ floors: 6, floors_source: 'manual', height: 40, height_source: 'area_heuristic' }).h.toFixed(1), '19.2');
});

test('3B: araç, iz ve yoğunluk normal derinlikle çizilir; binanın arkasındaki araç silüeti yok', () => {
  const f = frame(0, [[1, 0, 0, 0, 8]]), trails = updateTrails(updateTrails(new Map(), frame(0, [[1, -5, 0, 0, 8]]), 8), f, 8);
  const layers = vehicleLayers(f, 18, false, null, null, { solid: true, trails });
  assert.ok(!layers.some(l => l.id === 'veh-ghost'), 'silüet katmanı kaldırıldı');
  for (const l of layers) assert.notEqual(l.props.parameters?.depthCompare, 'always', `${l.id} binaların üstüne boyanmamalı`);
});
