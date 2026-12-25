// Çizim yumuşatması, hız izleri ve canlı grafik örnekleri (simülasyona dokunmaz)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interpolateFrame, pushSample, stoppedShare, updateTrails, collectGhosts, applyFades, FADE_OUT_S, FADE_IN_S, GHOST_STOP_M, GHOST_PULL_M } from '../src/app/vehicleMotion.js';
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

const carsOf = (layers) => layers.filter(l => l.id.startsWith('veh-') && l.props.mesh).flatMap(l => l.props.data);

test('3B araç: gövde ağı tek katmanda, konum yarım boy geride ve sağ şeritte; izler katmana eklenir', () => {
  const f = frame(0, [[1, 0, 0, 0, 8]]), trails = updateTrails(updateTrails(new Map(), frame(0, [[1, -5, 0, 0, 8]]), 8), f, 8);
  const layers = vehicleLayers(f, 18, false, null, null, { trails }), cars = carsOf(layers);
  assert.equal(cars.length, 1);
  assert.ok(Math.abs(cars[0].x + 2.2) < 0.01 && cars[0].y < -1.5, `${cars[0].x}, ${cars[0].y}`);
  assert.ok(layers.some(l => l.id === 'veh-trail'));
  // Renk: hız sınıfı ya da araca özgü sabit boya
  const real = v => carsOf(vehicleLayers(frame(0, [[1, 0, 0, 0, v]]), 18, false, null, null, { colorMode: 'real' }))[0];
  assert.deepEqual(real(8).color, real(0).color);
  assert.notDeepEqual(cars[0].color, carsOf(vehicleLayers(frame(0, [[1, 0, 0, 0, 0]]), 18, false))[0].color);
  assert.equal(real(0).flags[0], 1); assert.equal(real(8).flags[0], 0); // duran araçta fren lambası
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
  const layers = vehicleLayers(f, 18, false, null, null, { trails });
  assert.ok(!layers.some(l => l.id === 'veh-ghost'), 'silüet katmanı kaldırıldı');
  for (const l of layers) assert.notEqual(l.props.parameters?.depthCompare, 'always', `${l.id} binaların üstüne boyanmamalı`);
});

// Kaybolan araç: varış noktasında birden yok olmaz, ilerleyerek solar; yeni araç yavaşça belirir
const fr = (ids, pts, extra = {}) => ({ t: 1, count: ids.length, ids: Int32Array.from(ids), origin: { lon0: 28.86, lat0: 40.98 },
  data: Float32Array.from(pts.flat()), offsets: Float32Array.from(ids.map(() => 1.75)), vehicleLevels: new Int8Array(ids.length), blinkers: new Uint8Array(ids.length), ...extra });

test('kaybolma: kaybolan araç hayalet olur, şeridinde ilerler, solar ve süre dolunca silinir', () => {
  const prev = fr([1, 2], [[0, 0, 0, 13], [50, 0, Math.PI / 2, 5]]), curr = fr([2], [[50, 1, Math.PI / 2, 5]]);
  const ghosts = collectGhosts(prev, curr, 10);
  assert.deepEqual(ghosts.map((g) => g.id), [1]);
  const born = new Map();
  let lastX = -1, lastA = 2, lastOff = 0;
  for (const dt of [0, 0.25, 0.5, 0.75, 0.99].map((u) => u * FADE_OUT_S)) {
    const out = applyFades(curr, ghosts, born, 10 + dt);
    assert.equal(out.count, 2);
    const x = out.data[4], a = out.alpha[1], off = out.offsets[1];
    assert.ok(x >= lastX && x <= GHOST_STOP_M + 1e-6, `ileri: ${x}`); // yalnız ileri, sınırlı
    assert.ok(a < lastA && a >= 0, `saydamlık: ${a}`);
    assert.ok(off >= lastOff && off <= 1.75 + GHOST_PULL_M + 1e-6, `sağa çekilme: ${off}`);
    assert.equal(out.ids[1], 1);
    assert.equal(out.alpha[0], 1); // gerçek araç etkilenmez
    lastX = x; lastA = a; lastOff = off;
  }
  const after = applyFades(curr, ghosts, born, 10 + FADE_OUT_S + 0.001);
  assert.equal(after, curr); // süre doldu: hayalet silindi, kare aynen döner
  assert.equal(ghosts.length, 0);
});

test('belirme: yeni araç FADE_IN_S içinde görünür olur; solan araç yoksa kare değişmez', () => {
  const curr = fr([7, 8], [[0, 0, 0, 5], [10, 0, 0, 5]]);
  const born = new Map([[8, 5]]);
  const a0 = applyFades(curr, [], born, 5 + 0.1).alpha, a1 = applyFades(curr, [], born, 5 + FADE_IN_S * 0.8).alpha;
  assert.equal(a0[0], 1);
  assert.ok(a0[1] < a1[1] && a1[1] < 1, `${a0[1]} → ${a1[1]}`);
  assert.equal(applyFades(curr, [], born, 5 + FADE_IN_S + 0.01), curr);
  // Saydamlık çizime geçer: solan aracın gövde rengi saydamlaşır
  const half = { ...curr, alpha: Float32Array.from([1, 0.5]) };
  const body = carsOf(vehicleLayers(half, 18, false));
  assert.equal(body.find((c) => c.vid === 7).color[3], 255);
  assert.ok(body.find((c) => c.vid === 8).color[3] <= 128);
});

test('dönüş sinyali katmanı: sol (+y) ve sağ (-y) sinyalleri aracın doğru köşelerinde parlar', () => {
  // Doğu yönünde (h = 0) iki araç: biri sola (1), biri sağa (2) sinyal veriyor
  const f = fr([1, 2], [[10, 0, 0, 5], [30, 0, 0, 5]], { blinkers: Uint8Array.from([1, 2]) });
  const onLayers = vehicleLayers(f, 18, false, null, null, { blinkOn: true });
  const lampLayer = onLayers.find((l) => l.id === 'veh-blink-lamp');
  assert.ok(lampLayer, 'veh-blink-lamp katmanı olmalı');
  assert.equal(lampLayer.props.data.length, 4, '2 araç × (ön + arka) = 4 sinyal lambası');
  const cars = carsOf(onLayers);
  const cLeft = cars.find((c) => c.vid === 1), cRight = cars.find((c) => c.vid === 2);
  const leftLamps = lampLayer.props.data.filter((d) => d.side === 1);
  const rightLamps = lampLayer.props.data.filter((d) => d.side === 2);
  assert.equal(leftLamps.length, 2);
  assert.equal(rightLamps.length, 2);
  // h = 0 (doğu): sol +y, sağ -y
  assert.ok(leftLamps.every((d) => d.pos[1] > cLeft.y + 0.5), 'sol sinyal gövdenin solunda (+y)');
  assert.ok(rightLamps.every((d) => d.pos[1] < cRight.y - 0.5), 'sağ sinyal gövdenin sağında (-y)');
  // Sönük fazda lamba katmanı üretilmez
  const offLayers = vehicleLayers(f, 18, false, null, null, { blinkOn: false });
  assert.equal(offLayers.some((l) => l.id === 'veh-blink-lamp'), false);
});
