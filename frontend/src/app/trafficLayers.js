// Trafik simülasyonu için 2B üstten görünüm katmanları: asfalt yollar, şerit çizgisi ve yönlü araç gövdeleri.
// Araç verisi Worker'dan [x, y, yön(rad), hız(m/sn)] dörtlüleri halinde, graf orijinine göre metre ofseti olarak gelir.
import { PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM } from '@deck.gl/core';
// Asfalt genişliği ve şerit kayması: laneGeometry.js (yol en az simülasyondaki şeritleri taşıyacak genişlikte)
import { LANE_WIDTH_M, roadWidth } from './laneGeometry.js';
import { roadLevel } from '../simulation/roadGraph.js';
import { PALETTE } from './palette.js';

// 3B görünümde bina yüksekliği (m) ve bilinip bilinmediği. Bilinen: OSM height / kat sayısı, Mapbox yüksekliği, elle
// girilen kat. Tahmin (YZ binası, alan formülü, varsayılan): gerçek değer bilinmiyor; 3 kat (9,6 m) çizilir.
// Eski kayıtlarda height_source yoksa Mapbox binasının yüksekliği alan formülüyle karşılaştırılarak anlaşılır.
const areaFormula = (a) => Math.round(Math.min(45, Math.max(9, 9 + Math.sqrt(a) * 0.45)) * 10) / 10;
export const UNKNOWN_HEIGHT_M = 9.6;
export function heightInfo(p = {}) {
  const h = Number(p.height), floors = Number(p.floors), src = p.height_source;
  if (p.floors_source === 'manual' && floors > 0) return { h: Math.min(floors * 3.2, 200), known: true };
  const guessed = src === 'area_heuristic' || src === 'display_default'
    || (src == null && p.source === 'osm' && p.geometry_source !== 'overpass' && Number(p.area_m2) > 0 && Math.abs(h - areaFormula(Number(p.area_m2))) < 0.2);
  if (!guessed && Number.isFinite(h) && h > 0) return { h: Math.min(h, 200), known: true };
  if (!guessed && Number.isFinite(floors) && floors > 0) return { h: Math.min(floors * 3.2, 200), known: true };
  return { h: UNKNOWN_HEIGHT_M, known: false };
}
export const buildingHeight = (p) => heightInfo(p).h;

// Hız eşikleri (m/sn): > 6 akıcı (≈ 22 km/sa), > 2 yavaş, altı kuyruk/duruş
export const SPEED_CLASSES = [
  { min: 6, label: 'Akıcı · > 22 km/sa', rgb: PALETTE.good },
  { min: 2, label: 'Yavaş · 7–22 km/sa', rgb: PALETTE.warn },
  { min: -Infinity, label: 'Kuyruk · < 7 km/sa', rgb: PALETTE.bad },
];
const speedRgb = v => SPEED_CLASSES.find(c => v > c.min).rgb;

// Yol yoğunluğu: kenardaki ortalama hız / serbest akış hızı (Worker'da yumuşatılmış)
export const CONGESTION_CLASSES = [
  { min: 0.6, label: 'Akıcı', rgb: PALETTE.good },
  { min: 0.3, label: 'Yavaşlayan araçlar (< 22 km/sa)', rgb: PALETTE.warn },
  { min: -Infinity, label: 'Kuyruk (duran araçlar)', rgb: PALETTE.bad },
];
const congestionRgb = r => CONGESTION_CLASSES.find(c => r > c.min).rgb;

const isOneWay = p => ['yes', '-1', 'true', '1'].includes(String(p?.oneway ?? 'no'));

// Düşük yakınlaştırmada 4,5 m'lik araç birkaç piksele düşer; okunabilirlik için büyütülür (ölçek göstergede yazılır)
export const vehicleScale = zoom => Math.min(4, Math.max(1, 2 ** (17.6 - zoom)));
// Araç gövdesi ve şerit kaydırması (m); yoğunluk şeridi de araçlarla aynı çizgide çizilsin diye ortak
const bodyWidth = scale => 1.9 * Math.min(scale, 2);
const laneOffset = scale => Math.max(1.7, bodyWidth(scale) * 0.5 + 0.8);
// Gerçek şerit kaymalarının çizim çarpanı: yakın görünümde 1 (metre metre), uzakta büyütülen araçlar ayrışsın diye açılır
const laneSpread = scale => Math.max(1, laneOffset(scale) / (LANE_WIDTH_M / 2));

// Yönlü dikdörtgen: merkez (cx, cy), uzunluk ekseni yön h boyunca; [ön, arka] mesafeleri ve yarı genişlik
function box(cx, cy, cos, sin, front, back, half) {
  const corner = (along, side) => [cx + cos * along - sin * side, cy + sin * along + cos * side];
  return [corner(front, half), corner(front, -half), corner(-back, -half), corner(-back, half)];
}

// 3B görünümde araç gövdesi yüksekliği (m); cam ve lambalar gövdenin üstüne oturur
const bodyHeight = scale => 1.5 * Math.min(scale, 2);

const BLINK_ON = () => Math.floor(Date.now() / 330) % 2 === 0;

function vehicleShapes(vehicles, scale, solid = false) {
  const { count, data } = vehicles;
  // Boy büyütmesi sınırlı: kuyrukta araçlar 4,5 m + 2 m aralıkla durur; boy bunu aşarsa çizimde üst üste biner.
  // Genişlik ve şerit kaydırması uzak görünümde okunabilirlik için daha fazla büyüyebilir.
  const L = 4.4 * Math.min(scale, 1.3), W = bodyWidth(scale), lane = laneOffset(scale), spread = laneSpread(scale);
  const ids = vehicles.ids, offsets = vehicles.offsets;
  const bodies = new Array(count), glass = new Array(count), lights = [];
  const top = solid ? bodyHeight(scale) + 0.02 : 0;
  const lift = (poly, z) => (z ? poly.map(([px, py]) => [px, py, z]) : poly);
  for (let i = 0; i < count; i++) {
    const h = data[i * 4 + 2], v = data[i * 4 + 3];
    const cos = Math.cos(h), sin = Math.sin(h);
    // Gelen nokta ön tampondur (yol orta çizgisinde); gövde merkezi yarım boy geride. Yanal kayma motorun verdiği
    // şerit konumudur (tek yönlüde ortalı, çift yönlüde sağ yarı); eski karelerde sabit sağ kaydırma
    const side = offsets ? offsets[i] * spread : lane;
    const x = data[i * 4] - cos * L / 2 + sin * side, y = data[i * 4 + 1] - sin * L / 2 - cos * side;
    const rgb = speedRgb(v);
    const level = vehicles.vehicleLevels?.[i] ?? 0;
    bodies[i] = { level, polygon: box(x, y, cos, sin, L / 2, L / 2, W / 2), color: rgb, v, vid: ids?.[i] ?? null, x, y };
    // Ön cam: gövdenin önüne yakın koyu şerit
    glass[i] = { level, polygon: lift(box(x + cos * L * 0.12, y + sin * L * 0.12, cos, sin, L * 0.16, L * 0.06, W * 0.4), top) };
    // Farlar (önde açık sarı) ve stop lambaları (durunca parlak kırmızı)
    const braking = v < 0.5, blink = vehicles.blinkers?.[i] ?? 0;
    // Dönüş sinyali: sol (+1) / sağ (-1) taraftaki ön ve arka lambalar saniyede ~1,5 kez yanıp söner
    if (blink && BLINK_ON()) {
      const sd = blink === 1 ? 1 : -1, sx = -sin * sd * W * 0.42, sy = cos * sd * W * 0.42;
      for (const end of [0.5, -0.5]) lights.push({ level, polygon: lift(box(x + cos * L * end + sx, y + sin * L * end + sy, cos, sin, L * 0.07, L * 0.07, W * 0.16), top), color: [255, 170, 20, 255] });
    }
    for (const side of [-1, 1]) {
      const sx = -sin * side * W * 0.3, sy = cos * side * W * 0.3;
      lights.push({ level, polygon: lift(box(x + cos * L * 0.46 + sx, y + sin * L * 0.46 + sy, cos, sin, L * 0.04, L * 0.04, W * 0.12), top), color: [255, 244, 196, 230] });
      lights.push({ level, polygon: lift(box(x - cos * L * 0.46 + sx, y - sin * L * 0.46 + sy, cos, sin, L * 0.04, L * 0.04, W * 0.13), top),
        color: braking ? [255, 60, 50, 255] : [150, 40, 36, 220] });
    }
  }
  return { bodies, glass, lights };
}

// Yol katmanları: kenar (bordür), asfalt, orta çizgi. Genişlikler metre, küçük ölçekte piksel alt sınırıyla.
// Köprü (katman > 0): altındaki yola düşen gölge ve açık renkli korkuluk; üst yol alttakinden ayrılır.
export function roadLevels(roads) { return [...new Set(roads.map(d => roadLevel(d.properties)))].sort((a, b) => a - b); }

// bright: 3B görünüm — binaların arasında kaybolmasın diye açık asfalt ve parlak kenar, piksel alt sınırı geniş
export function roadLayers(allRoads, id = 'traffic', level = null, bright = false) {
  const roads = level == null ? allRoads : allRoads.filter(d => roadLevel(d.properties) === level);
  const raised = level > 0, sunk = level < 0;
  return [
    ...(raised ? [new PathLayer({ id: `${id}-road-shadow`, data: roads, getPath: d => d.geometry.coordinates, getWidth: d => roadWidth(d.properties) + 6,
      widthUnits: 'meters', widthMinPixels: 9, getColor: [2, 6, 9, 150], capRounded: false, jointRounded: true, pickable: false })] : []),
    new PathLayer({ id: `${id}-road-edge`, data: roads, getPath: d => d.geometry.coordinates, getWidth: d => roadWidth(d.properties) + 1.6,
      widthUnits: 'meters', widthMinPixels: bright ? 7 : 5, getColor: raised || bright ? [176, 204, 210, 255] : [74, 98, 106, 255], capRounded: !raised, jointRounded: true }),
    new PathLayer({ id: `${id}-road-asphalt`, data: roads, getPath: d => d.geometry.coordinates, getWidth: d => roadWidth(d.properties),
      widthUnits: 'meters', widthMinPixels: bright ? 4.5 : 3.5, getColor: raised ? [58, 72, 79, 255] : sunk ? [26, 35, 40, 255] : bright ? [72, 88, 96, 255] : [40, 52, 58, 255], capRounded: true, jointRounded: true }),
    // Çift yönlü yollarda orta çizgi; tek yönlülerde çizilmez
    new PathLayer({ id: `${id}-road-centre`, data: roads.filter(d => !isOneWay(d.properties)), getPath: d => d.geometry.coordinates,
      getWidth: 0.25, widthUnits: 'meters', widthMinPixels: 0.6, widthMaxPixels: 1.6, getColor: [214, 196, 128, 170] }),
  ];
}

// Ağ kenarlarının her köşesi için sağ yön normali; şerit kaydırması kare başına yeniden hesaplanmasın diye bir kez kurulur
export function prepareNetwork(network) {
  if (!network?.edges) return null;
  const edges = network.edges.map(pts => {
    const n = pts.length, normals = new Array(n);
    for (let k = 0; k < n; k++) {
      let nx = 0, ny = 0;
      for (const [a, b] of [[k - 1, k], [k, k + 1]]) {
        if (a < 0 || b >= n) continue;
        const dx = pts[b][0] - pts[a][0], dy = pts[b][1] - pts[a][1], len = Math.hypot(dx, dy) || 1;
        nx += dy / len; ny += -dx / len;
      }
      const len = Math.hypot(nx, ny) || 1;
      normals[k] = [nx / len, ny / len];
    }
    return { pts, normals };
  });
  for (const e of edges) { const cum = [0]; for (let k = 1; k < e.pts.length; k++) cum.push(cum[k - 1] + Math.hypot(e.pts[k][0] - e.pts[k - 1][0], e.pts[k][1] - e.pts[k - 1][1])); e.cum = cum; }
  return { version: network.version, origin: network.origin, edges, offsets: network.offsets ?? null, lanes: network.lanes ?? null, levels: network.levels ?? null };
}

// Kenarın [s, e] metre aralığındaki parçası (çizgi boyunca, uçlar ara değerle)
export function subPath(pts, cum, s, e) {
  const total = cum[cum.length - 1], a = Math.max(0, Math.min(s, total)), b = Math.max(0, Math.min(e, total));
  if (b - a < 0.05) return null;
  const at = d => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  };
  const out = [at(a)];
  for (let k = 0; k < pts.length; k++) if (cum[k] > a && cum[k] < b) out.push(pts[k]);
  out.push(at(b));
  return out;
}

// Yol yoğunluğu şeridi: her yönlü kenar kendi (sağ) şeridinde boyanır; karşılıklı akışlar ayrı görünür.
// Yalnız kuyruğun gerçekten olduğu kısım boyanır: dur çizgisinden geriye duran araçlar kırmızı, yavaşlayanlar
// turuncu, yolun geri kalanı (araç varsa) yeşil. Eski karelerde (queues yok) kenarın tamamı hız oranıyla boyanır.
export function congestionLayer(prepared, frame, zoom, level = null) {
  if (!prepared || !frame?.level || frame.network !== prepared.version) return [];
  const fallback = laneOffset(vehicleScale(zoom)), spread = laneSpread(vehicleScale(zoom)), offs = prepared.offsets;
  const data = [], q = frame.queues, [green, orange, red] = CONGESTION_CLASSES.map(c => c.rgb);
  for (let i = 0; i < prepared.edges.length; i++) {
    if (level != null && (prepared.levels?.[i] ?? 0) !== level) continue;
    const e = prepared.edges[i], offset = offs ? offs[i] * spread : fallback;
    const path = (s, t) => { const p = subPath(e.pts, e.cum, s, t); return p && p.map(([x, y], k, all) => {
      // Parçanın köşe normali: en yakın kenar köşesininki (kısa parçada yeterli)
      let best = 0;
      for (let m = 1; m < e.pts.length; m++) if (Math.hypot(e.pts[m][0] - x, e.pts[m][1] - y) < Math.hypot(e.pts[best][0] - x, e.pts[best][1] - y)) best = m;
      const n = e.normals[k === 0 || k === all.length - 1 ? best : best];
      return [x + n[0] * offset, y + n[1] * offset];
    }); };
    if (!q) {
      const r = frame.level[i];
      if (!frame.occupied[i] && r > 0.6) continue;
      data.push({ i, path: path(0, e.cum.at(-1)), color: [...congestionRgb(r), frame.occupied[i] ? 135 : 85] });
      continue;
    }
    if (frame.occupied[i]) data.push({ i, path: path(0, e.cum.at(-1)), color: [...green, 70] });
    const [qs, qe, ss, se] = [q[i * 4], q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3]];
    if (se > ss) data.push({ i, path: path(ss, se), color: [...orange, 165] });
    if (qe > qs) data.push({ i, path: path(qs, qe), color: [...red, frame.occupied[i] ? 200 : 110] });
  }
  return [new PathLayer({
    id: level == null ? 'road-congestion' : `road-congestion-${level}`, data: data.filter(d => d.path), coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
    coordinateOrigin: [prepared.origin.lon0, prepared.origin.lat0, 0],
    getPath: d => d.path,
    // Araç gövdelerini örtmeyecek incelikte yoğunluk şeridi
    getColor: d => d.color, getWidth: d => 1.8 * (prepared.lanes?.[d.i] ?? 1) * Math.min(1.6, vehicleScale(zoom)), widthUnits: 'meters', widthMinPixels: 2,
    // Düz uç: yuvarlak uç bandı dur çizgisinin ötesine ve araçların altına şişirip kırmızı/turuncu leke gibi gösteriyordu
    capRounded: false, jointRounded: true, updateTriggers: { getPath: [spread, frame.t], getColor: frame.t }, pickable: false,
  })];
}

// levels verilirse her katman için ayrı grup döner (Map: katman → deck katmanları); yoksa tek dizi.
// opts.solid: 3B gövde; opts.trails: araç kimliği → son noktalar (vehicleMotion.updateTrails)
export function vehicleLayers(vehicles, zoom, pickable = true, followId = null, levels = null, opts = {}) {
  if (!vehicles?.count) return levels ? new Map() : [];
  const scale = vehicleScale(zoom), solid = !!opts.solid;
  const shapes = vehicleShapes(vehicles, scale, solid);
  const trails = opts.trails ? trailSegments(vehicles, opts.trails, scale) : [];
  const group = (s, suffix) => [...trailLayer(vehicles, s.trails, scale, suffix), ...vehicleGroup(vehicles, s, pickable, followId, suffix, solid, scale)];
  if (!levels) return group({ ...shapes, trails }, '');
  const on = (list, l) => list.filter(d => d.level === l);
  return new Map(levels.map(l => [l, group({ bodies: on(shapes.bodies, l), glass: on(shapes.glass, l), lights: on(shapes.lights, l), trails: on(trails, l) }, `-${l}`)]));
}

// İz: aracın geçtiği son noktalar, kendi şeridinde; kuyruğa doğru solan, o anki hız renginde kısa parçalar.
// Son kayıtlı nokta yerine aracın ekrandaki (yumuşatılmış) konumu kullanılır; iz araçtan önde başlamaz.
const TRAIL_MIN_SPEED = 0.5;      // m/sn; altında araç duruyor sayılır (arka lamba da v < 0.5'te yanar)
const TRAIL_MIN_SEGMENT_M = 0.25; // bundan kısa parça çizilmez (yuvarlak uçlar daire gibi görünür)
export function trailSegments(vehicles, trails, scale) {
  const { count, data, ids } = vehicles, spread = laneSpread(scale), lane = laneOffset(scale), out = [];
  for (let i = 0; i < count; i++) {
    const list = trails.get(ids?.[i]);
    if (!list || list.length < 2) continue;
    const head = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], vehicles.offsets?.[i] ?? null, data[i * 4 + 3]];
    const pts = [...list.slice(0, -1), head].map(([x, y, h, off, v]) => {
      const side = off != null ? off * spread : lane;
      return [x + Math.sin(h) * side, y - Math.cos(h) * side, v];
    });
    const level = vehicles.vehicleLevels?.[i] ?? 0, n = pts.length - 1;
    // Duran araç iz bırakmaz: parçalar sıfıra yakın uzunlukta olur, yuvarlak uçlar üst üste binip opak kırmızı bir leke
    // (ve zemin katmanlarıyla taramalı titreşim) oluşturur; kırmızıda/kuyrukta bekleyen araçta "patlama" gibi görünürdü.
    if (data[i * 4 + 3] < TRAIL_MIN_SPEED) continue;
    for (let k = 0; k < n; k++) {
      const [x0, y0] = pts[k], [x1, y1, v] = pts[k + 1];
      if (Math.hypot(x1 - x0, y1 - y0) < TRAIL_MIN_SEGMENT_M) continue;
      out.push({ level, path: [[x0, y0], [x1, y1]], color: [...speedRgb(v), Math.round(20 + 150 * ((k + 1) / n) ** 1.5)] });
    }
  }
  return out;
}

function trailLayer(vehicles, segments, scale, suffix) {
  if (!segments?.length) return [];
  return [new PathLayer({ id: `veh-trail${suffix}`, data: segments, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
    coordinateOrigin: [vehicles.origin.lon0, vehicles.origin.lat0, 0], getPath: d => d.path, getColor: d => d.color,
    getWidth: bodyWidth(scale) * 0.55, widthUnits: 'meters', widthMinPixels: 1.5, capRounded: true, pickable: false,
    updateTriggers: { getColor: vehicles.t } })];
}

function vehicleGroup(vehicles, { bodies, glass, lights }, pickable, followId, suffix, solid = false, scale = 1) {
  const followed = followId == null ? null : bodies.find(b => b.vid === followId);
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [vehicles.origin.lon0, vehicles.origin.lat0, 0],
    getPolygon: d => d.polygon, stroked: false, updateTriggers: { getFillColor: vehicles.t } };
  return [
    // Gölge: gövdenin hafif kaydırılmış koyu kopyası, araçları asfalttan ayırır
    new PolygonLayer({ ...common, id: `veh-shadow${suffix}`, data: bodies, getFillColor: [0, 0, 0, solid ? 120 : 90],
      getPolygon: d => d.polygon.map(([x, y]) => [x + (solid ? 0.8 : 0.35), y - (solid ? 0.8 : 0.35)]) }),
    new PolygonLayer({ ...common, id: `veh-body${suffix}`, data: bodies, getFillColor: d => d.color, stroked: !solid,
      extruded: solid, getElevation: bodyHeight(scale),
      getLineColor: [12, 22, 27, 255], lineWidthUnits: 'pixels', getLineWidth: 1, pickable,
      autoHighlight: pickable, highlightColor: [255, 255, 255, 120] }),
    new PolygonLayer({ ...common, id: `veh-glass${suffix}`, data: glass, getFillColor: [22, 36, 44, 215] }),
    new PolygonLayer({ ...common, id: `veh-lights${suffix}`, data: lights, getFillColor: d => d.color }),
    ...(followed ? [new ScatterplotLayer({ id: `veh-follow${suffix}`, data: [followed], coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
      coordinateOrigin: common.coordinateOrigin, getPosition: d => [d.x, d.y], getRadius: 16, radiusUnits: 'pixels',
      filled: false, stroked: true, getLineColor: [255, 255, 255, 240], lineWidthUnits: 'pixels', getLineWidth: 2.5 })] : []),
  ];
}

// 3B trafik ışığı: yol kenarında direk, tepesinde 3 lambalı kasa. Kasa yaklaşım yönüne (heading) dik durur ve lambalar
// yaklaşan araçlara doğru, yani gidiş yönünün tersine bakar. Lambalar kameraya dönük (billboard) disklerdir.
function signalLayers3d(network, frame, data, sc, suffix, selected) {
  const k = Math.min(1.6, Math.max(1, sc)), poleH = 4.2 * k, caseH = 1.9 * k, caseW = 0.72 * k, caseD = 0.55 * k, base = poleH - 0.3 * k;
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0] };
  // d.s ışık durumudur (0 kırmızı, 1 sarı, 2 yeşil); yön bileşenleri onu ezmesin diye dirX / dirY adıyla eklenir
  const parts = data.map(d => {
    const c = Math.cos(d.heading), s = Math.sin(d.heading), [x, y] = d.p;
    return { ...d, dirX: c, dirY: s, pole: box(x, y, c, s, 0.07 * k, 0.07 * k, 0.07 * k), housing: box(x, y, c, s, caseD / 2, caseD / 2, caseW / 2).map(([px, py]) => [px, py, base]) };
  });
  // Lambalar kasanın iki yüzünde de durur (her bakış açısından aktif lamba yanık görünür)
  const lamps = parts.flatMap(d => [1, -1].flatMap(side => [0, 1, 2].map(lamp => ({ ...d, lamp, active: d.s === lamp,
    pos: [d.p[0] - side * d.dirX * (caseD / 2 + 0.14 * k), d.p[1] - side * d.dirY * (caseD / 2 + 0.14 * k), base + caseH * (0.8 - lamp * 0.3)] }))));
  const active = lamps.filter(l => l.active);
  return [
    ...(selected.length ? [new ScatterplotLayer({ ...common, id: `signal-selected${suffix}`, data: selected,
      getPosition: d => d.p, getRadius: 2.6 * k, radiusUnits: 'meters', radiusMinPixels: 9, filled: false, stroked: true,
      getLineColor: [110, 231, 255, 240], lineWidthUnits: 'pixels', getLineWidth: 2, pickable: false })] : []),
    new PolygonLayer({ ...common, id: `signal-pole${suffix}`, data: parts, getPolygon: d => d.pole, extruded: true, getElevation: poleH,
      filled: true, stroked: false, getFillColor: [78, 88, 96, 255], material: { ambient: 0.5, diffuse: 0.6, shininess: 8 }, pickable: false }),
    new PolygonLayer({ ...common, id: `signal-case${suffix}`, data: parts, getPolygon: d => d.housing, extruded: true, getElevation: caseH,
      filled: true, stroked: false, getFillColor: [18, 22, 28, 255], material: { ambient: 0.5, diffuse: 0.7, shininess: 20 },
      pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 90] }),
    new ScatterplotLayer({ ...common, id: `signal-glow${suffix}`, data: active, billboard: true, getPosition: d => d.pos, getRadius: 0.95 * k, radiusUnits: 'meters',
      radiusMinPixels: 11, getFillColor: d => [...SIGNAL_COLORS[d.lamp], 70], pickable: false,
      updateTriggers: { getFillColor: frame.t, getPosition: frame.t } }),
    new ScatterplotLayer({ ...common, id: `signal-lamp${suffix}`, data: lamps, billboard: true, getPosition: d => d.pos,
      getRadius: d => (d.active ? 0.34 * k : 0.22 * k), radiusUnits: 'meters', radiusMinPixels: 4,
      getFillColor: d => (d.active ? SIGNAL_COLORS[d.lamp] : SIGNAL_DIM[d.lamp]), pickable: true,
      updateTriggers: { getFillColor: frame.t, getRadius: frame.t } }),
  ];
}

// Trafik ışıkları: her sinyalli yaklaşımın dur çizgisi yanında 3 lambalı gövde; aktif lamba parlak yanar
export const SIGNAL_COLORS = [[232, 64, 52], [246, 196, 60], [76, 214, 120]];
const SIGNAL_DIM = [[68, 22, 20, 210], [72, 56, 18, 210], [22, 62, 34, 210]];
export function signalLayers(network, frame, zoom, level = null, opts = {}) {
  const pts = network?.signals;
  if (!pts?.length || !frame?.signals || frame.network !== network.version) return [];
  const meta = network.signalHeadsMeta;
  const data = pts.map((p, i) => ({
    p, s: frame.signals[i] ?? 0, level: network.signalLevels?.[i] ?? 0,
    control: meta?.[i]?.control ?? null, key: meta?.[i]?.key ?? null,
    source: meta?.[i]?.source ?? null, mode: meta?.[i]?.mode ?? null,
    approach: meta?.[i]?.approach ?? i, heading: meta?.[i]?.h ?? 0, isSignalHead: true,
  })).filter(d => level == null || d.level === level);
  if (!data.length) return [];
  const suffix = level == null ? '' : `-${level}`;
  const sc = Math.min(2, vehicleScale(zoom));
  const selected = opts.selectedJunctionKey ? data.filter(d => d.key === opts.selectedJunctionKey) : [];

  // 3B görünüm: direk, kasa ve kameraya dönük lambalar (yaklaşan trafiğe bakan yüzde)
  if (opts.solid && zoom >= 15.8) return signalLayers3d(network, frame, data, sc, suffix, selected);

  // Yakın görünümde 3 lambalı gerçekçi trafik ışığı kutusu; uzakta tek parlak nokta
  if (zoom >= 15.8) {
    const br = 0.55 * sc, sp = 1.25 * sc, hw = 0.95 * sc, hh = 2.05 * sc;
    const cases = data.map(d => ({
      ...d,
      polygon: [
        [d.p[0] - hw, d.p[1] - hh], [d.p[0] + hw, d.p[1] - hh],
        [d.p[0] + hw, d.p[1] + hh], [d.p[0] - hw, d.p[1] + hh],
      ],
    }));
    // Üst: kırmızı (0), orta: sarı (1), alt: yeşil (2)
    const bulbs = data.flatMap(d => [0, 1, 2].map(lamp => ({
      ...d,
      lamp,
      pos: [d.p[0], d.p[1] + (1 - lamp) * sp],
      active: d.s === lamp,
    })));
    const activePts = bulbs.filter(b => b.active);
    return [
      ...(selected.length ? [new ScatterplotLayer({
        id: `signal-selected${suffix}`, data: selected,
        coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
        getPosition: d => d.p, getRadius: hh + 1.1 * sc, radiusUnits: 'meters', radiusMinPixels: 9,
        filled: false, stroked: true, getLineColor: [110, 231, 255, 240], lineWidthUnits: 'pixels', getLineWidth: 2, pickable: false,
      })] : []),
      new ScatterplotLayer({
        id: `signal-glow${suffix}`, data: activePts,
        coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
        getPosition: d => d.pos, getRadius: br * 2.6, radiusUnits: 'meters', radiusMinPixels: 5,
        getFillColor: d => [...SIGNAL_COLORS[d.lamp], 80], pickable: false,
        updateTriggers: { getFillColor: frame.t, getPosition: frame.t },
      }),
      new PolygonLayer({
        id: `signal-case${suffix}`, data: cases,
        coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
        getPolygon: d => d.polygon, filled: true, stroked: true,
        getFillColor: [16, 20, 26, 245],
        getLineColor: d => (d.source === 'manual' ? [110, 231, 255, 240] : d.mode === 'actuated' ? [120, 239, 197, 210] : d.mode === 'greenWave' ? [90, 167, 214, 210] : [180, 198, 208, 170]),
        lineWidthUnits: 'pixels', getLineWidth: 1.2, pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 110],
      }),
      new ScatterplotLayer({
        id: `signal-lamp${suffix}`, data: bulbs,
        coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
        getPosition: d => d.pos, getRadius: d => (d.active ? br * 1.1 : br * 0.85), radiusUnits: 'meters', radiusMinPixels: 2.2,
        getFillColor: d => (d.active ? SIGNAL_COLORS[d.lamp] : SIGNAL_DIM[d.lamp]),
        pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 160],
        updateTriggers: { getFillColor: frame.t, getRadius: frame.t },
      }),
    ];
  }

  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
    data, getPosition: d => d.p, radiusUnits: 'meters' };
  const r = 1.0 * sc;
  return [
    ...(selected.length ? [new ScatterplotLayer({
      ...common, id: `signal-selected${suffix}`, data: selected, getRadius: r + 1.2, radiusMinPixels: 8,
      filled: false, stroked: true, getLineColor: [110, 231, 255, 240], lineWidthUnits: 'pixels', getLineWidth: 2, pickable: false,
    })] : []),
    new ScatterplotLayer({
      ...common, id: `signal-case${suffix}`, getRadius: r + 0.45, radiusMinPixels: 5,
      getFillColor: [16, 22, 26, 240], stroked: true,
      getLineColor: d => (d.source === 'manual' ? [110, 231, 255, 220] : d.mode === 'actuated' ? [120, 239, 197, 170] : d.mode === 'greenWave' ? [90, 167, 214, 190] : [180, 198, 208, 150]),
      lineWidthUnits: 'pixels', getLineWidth: 1.2, pickable: false,
    }),
    new ScatterplotLayer({
      ...common, id: `signal-lamp${suffix}`, getRadius: r, radiusMinPixels: 4,
      getFillColor: d => SIGNAL_COLORS[d.s], pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 160],
      updateTriggers: { getFillColor: frame.t },
    }),
  ];
}

// Dur çizgileri: sinyalli kavşaklarda belirgin beyaz, yol-ver yaklaşımlarında ince soluk çizgi
export function stopLineLayers(network, zoom, level = null) {
  const lines = network?.stopLines;
  if (!lines?.length || zoom < 15.8) return [];
  const filtered = lines.filter(d => level == null || (d.level ?? 0) === level);
  if (!filtered.length) return [];
  const toSeg = d => ({ path: [[d.x + d.nx * d.o1, d.y + d.ny * d.o1], [d.x + d.nx * d.o2, d.y + d.ny * d.o2]] });
  const sigData = filtered.filter(d => d.kind !== 'yield').map(toSeg);
  const yieldData = filtered.filter(d => d.kind === 'yield').map(toSeg);
  const suffix = level == null ? '' : `-${level}`;
  const out = [];
  if (yieldData.length) {
    out.push(new PathLayer({
      id: `stop-lines-yield${suffix}`, data: yieldData, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
      coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
      getPath: d => d.path, getColor: [185, 202, 212, 95], getWidth: 0.25, widthUnits: 'meters', widthMinPixels: 1,
      capRounded: false, pickable: false,
    }));
  }
  if (sigData.length) {
    out.push(new PathLayer({
      id: `stop-lines${suffix}`, data: sigData, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
      coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
      getPath: d => d.path, getColor: [242, 248, 252, 235], getWidth: 0.55, widthUnits: 'meters', widthMinPixels: 2,
      capRounded: false, pickable: false,
    }));
  }
  return out;
}

// Şerit yön okları: çok şeritli yaklaşımlarda izinli dönüşleri asfaltta gösterir
export function laneArrowLayers(network, zoom, level = null) {
  const arrows = network?.laneArrows;
  if (!arrows?.length || zoom < 16.5) return [];
  const paths = [];
  for (const a of arrows) {
    if (level != null && (a.level ?? 0) !== level) continue;
    const cx = a.x + Math.sin(a.heading) * a.off, cy = a.y - Math.cos(a.heading) * a.off;
    const cos = Math.cos(a.heading), sin = Math.sin(a.heading);
    const pt = (along, side) => [cx + cos * along - sin * side, cy + sin * along + cos * side];
    // Gövde
    paths.push([pt(-1.1, 0), pt(0.7, 0)]);
    for (const m of a.moves) {
      if (m === 'straight') {
        paths.push([pt(0.7, 0), pt(1.3, 0)], [pt(0.95, 0.32), pt(1.3, 0)], [pt(0.95, -0.32), pt(1.3, 0)]);
      } else if (m === 'left') {
        paths.push([pt(0.4, 0), pt(0.9, 0.6)], [pt(0.55, 0.65), pt(0.9, 0.6)], [pt(0.92, 0.25), pt(0.9, 0.6)]);
      } else if (m === 'right') {
        paths.push([pt(0.4, 0), pt(0.9, -0.6)], [pt(0.55, -0.65), pt(0.9, -0.6)], [pt(0.92, -0.25), pt(0.9, -0.6)]);
      }
    }
  }
  if (!paths.length) return [];
  const suffix = level == null ? '' : `-${level}`;
  return [new PathLayer({
    id: `lane-arrows${suffix}`, data: paths, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
    coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
    getPath: d => d, getColor: [224, 236, 242, 135], getWidth: 0.22, widthUnits: 'meters', widthMinPixels: 1,
    capRounded: true, jointRounded: true, pickable: false,
  })];
}

// Kavşak seçim / düzenleme işaretleri (tüm kavşakları tıklanabilir yapar)
export function junctionMarkerLayers(network, zoom, opts = {}) {
  const jxs = network?.junctions;
  if (!jxs?.length || (!opts.editingJunctions && !opts.selectedJunctionKey)) return [];
  const data = (opts.editingJunctions ? jxs : jxs.filter(j => (j.clusterKey ?? j.key) === opts.selectedJunctionKey))
    .map(j => ({ p: [j.x, j.y], junction: j, isJunctionMarker: true, selected: (j.clusterKey ?? j.key) === opts.selectedJunctionKey }));
  if (!data.length) return [];
  const r = 3.8 * Math.min(1.8, vehicleScale(zoom));
  return [new ScatterplotLayer({
    id: 'junction-markers', data, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
    coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
    getPosition: d => d.p, getRadius: d => (d.selected ? r * 1.25 : r), radiusUnits: 'meters', radiusMinPixels: 6,
    filled: true, stroked: true,
    getFillColor: d => (d.junction.type === 'signal' ? [0, 229, 176, d.selected ? 75 : 35] : [245, 180, 75, d.selected ? 75 : 30]),
    getLineColor: d => (d.selected ? [255, 255, 255, 255] : d.junction.type === 'signal' ? [0, 229, 176, 220] : [245, 180, 75, 200]),
    lineWidthUnits: 'pixels', getLineWidth: d => (d.selected ? 2.5 : 1.5),
    pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 140],
    updateTriggers: { getRadius: opts.selectedJunctionKey, getFillColor: opts.selectedJunctionKey, getLineColor: opts.selectedJunctionKey },
  })];
}

// Takip edilen aracın coğrafi konumu ve durumu (araç ağdan çıktıysa null)
export function vehicleState(vehicles, id) {
  if (!vehicles?.ids || id == null) return null;
  const i = vehicles.ids.indexOf(id);
  if (i < 0) return null;
  const { lon0, lat0 } = vehicles.origin;
  const kx = 6371008.8 * Math.PI / 180 * Math.cos(lat0 * Math.PI / 180), ky = 6371008.8 * Math.PI / 180;
  const d = vehicles.data;
  return { id, lon: lon0 + d[i * 4] / kx, lat: lat0 + d[i * 4 + 1] / ky, heading: d[i * 4 + 2], v: d[i * 4 + 3] };
}
