// Trafik simülasyonu için 2B üstten görünüm katmanları: asfalt yollar, şerit çizgisi ve yönlü araç gövdeleri.
// Araç verisi Worker'dan [x, y, yön(rad), hız(m/sn)] dörtlüleri halinde, graf orijinine göre metre ofseti olarak gelir.
import { PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM } from '@deck.gl/core';
// Asfalt genişliği ve şerit kayması: laneGeometry.js (yol en az simülasyondaki şeritleri taşıyacak genişlikte)
import { LANE_WIDTH_M, roadWidth } from './laneGeometry';
import { roadLevel } from '../simulation/roadGraph';

// Hız eşikleri (m/sn): > 6 akıcı (≈ 22 km/sa), > 2 yavaş, altı kuyruk/duruş
export const SPEED_CLASSES = [
  { min: 6, label: 'Akıcı · > 22 km/sa', rgb: [92, 200, 173] },
  { min: 2, label: 'Yavaş · 7–22 km/sa', rgb: [235, 176, 84] },
  { min: -Infinity, label: 'Kuyruk · < 7 km/sa', rgb: [222, 98, 86] },
];
const speedRgb = v => SPEED_CLASSES.find(c => v > c.min).rgb;

// Yol yoğunluğu: kenardaki ortalama hız / serbest akış hızı (Worker'da yumuşatılmış)
export const CONGESTION_CLASSES = [
  { min: 0.6, label: 'Akıcı', rgb: [72, 196, 120] },
  { min: 0.3, label: 'Yavaşlayan araçlar (< 22 km/sa)', rgb: [240, 160, 60] },
  { min: -Infinity, label: 'Kuyruk (duran araçlar)', rgb: [226, 60, 52] },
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

function vehicleShapes(vehicles, scale) {
  const { count, data } = vehicles;
  // Boy büyütmesi sınırlı: kuyrukta araçlar 4,5 m + 2 m aralıkla durur; boy bunu aşarsa çizimde üst üste biner.
  // Genişlik ve şerit kaydırması uzak görünümde okunabilirlik için daha fazla büyüyebilir.
  const L = 4.4 * Math.min(scale, 1.3), W = bodyWidth(scale), lane = laneOffset(scale), spread = laneSpread(scale);
  const ids = vehicles.ids, offsets = vehicles.offsets;
  const bodies = new Array(count), glass = new Array(count), lights = [];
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
    glass[i] = { level, polygon: box(x + cos * L * 0.12, y + sin * L * 0.12, cos, sin, L * 0.16, L * 0.06, W * 0.4) };
    // Farlar (önde açık sarı) ve stop lambaları (durunca parlak kırmızı)
    const braking = v < 0.5;
    for (const side of [-1, 1]) {
      const sx = -sin * side * W * 0.3, sy = cos * side * W * 0.3;
      lights.push({ level, polygon: box(x + cos * L * 0.46 + sx, y + sin * L * 0.46 + sy, cos, sin, L * 0.04, L * 0.04, W * 0.12), color: [255, 244, 196, 230] });
      lights.push({ level, polygon: box(x - cos * L * 0.46 + sx, y - sin * L * 0.46 + sy, cos, sin, L * 0.04, L * 0.04, W * 0.13),
        color: braking ? [255, 60, 50, 255] : [150, 40, 36, 220] });
    }
  }
  return { bodies, glass, lights };
}

// Yol katmanları: kenar (bordür), asfalt, orta çizgi. Genişlikler metre, küçük ölçekte piksel alt sınırıyla.
// Köprü (katman > 0): altındaki yola düşen gölge ve açık renkli korkuluk; üst yol alttakinden ayrılır.
export function roadLevels(roads) { return [...new Set(roads.map(d => roadLevel(d.properties)))].sort((a, b) => a - b); }

export function roadLayers(allRoads, id = 'traffic', level = null) {
  const roads = level == null ? allRoads : allRoads.filter(d => roadLevel(d.properties) === level);
  const raised = level > 0, sunk = level < 0;
  return [
    ...(raised ? [new PathLayer({ id: `${id}-road-shadow`, data: roads, getPath: d => d.geometry.coordinates, getWidth: d => roadWidth(d.properties) + 6,
      widthUnits: 'meters', widthMinPixels: 9, getColor: [2, 6, 9, 150], capRounded: false, jointRounded: true, pickable: false })] : []),
    new PathLayer({ id: `${id}-road-edge`, data: roads, getPath: d => d.geometry.coordinates, getWidth: d => roadWidth(d.properties) + 1.6,
      widthUnits: 'meters', widthMinPixels: 5, getColor: raised ? [176, 194, 200, 255] : [74, 98, 106, 255], capRounded: !raised, jointRounded: true }),
    new PathLayer({ id: `${id}-road-asphalt`, data: roads, getPath: d => d.geometry.coordinates, getWidth: d => roadWidth(d.properties),
      widthUnits: 'meters', widthMinPixels: 3.5, getColor: raised ? [58, 72, 79, 255] : sunk ? [26, 35, 40, 255] : [40, 52, 58, 255], capRounded: true, jointRounded: true }),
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
    capRounded: true, jointRounded: true, updateTriggers: { getPath: [spread, frame.t], getColor: frame.t }, pickable: false,
  })];
}

// levels verilirse her katman için ayrı grup döner (Map: katman → deck katmanları); yoksa tek dizi.
export function vehicleLayers(vehicles, zoom, pickable = true, followId = null, levels = null) {
  if (!vehicles?.count) return levels ? new Map() : [];
  const shapes = vehicleShapes(vehicles, vehicleScale(zoom));
  if (!levels) return vehicleGroup(vehicles, shapes, pickable, followId, '');
  const on = (list, l) => list.filter(d => d.level === l);
  return new Map(levels.map(l => [l, vehicleGroup(vehicles, { bodies: on(shapes.bodies, l), glass: on(shapes.glass, l), lights: on(shapes.lights, l) },
    pickable, followId, `-${l}`)]));
}

function vehicleGroup(vehicles, { bodies, glass, lights }, pickable, followId, suffix) {
  const followed = followId == null ? null : bodies.find(b => b.vid === followId);
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [vehicles.origin.lon0, vehicles.origin.lat0, 0],
    getPolygon: d => d.polygon, stroked: false, updateTriggers: { getFillColor: vehicles.t } };
  return [
    // Gölge: gövdenin hafif kaydırılmış koyu kopyası, araçları asfalttan ayırır
    new PolygonLayer({ ...common, id: `veh-shadow${suffix}`, data: bodies, getFillColor: [0, 0, 0, 90],
      getPolygon: d => d.polygon.map(([x, y]) => [x + 0.35, y - 0.35]) }),
    new PolygonLayer({ ...common, id: `veh-body${suffix}`, data: bodies, getFillColor: d => d.color, stroked: true,
      getLineColor: [12, 22, 27, 255], lineWidthUnits: 'pixels', getLineWidth: 1, pickable,
      autoHighlight: pickable, highlightColor: [255, 255, 255, 120] }),
    new PolygonLayer({ ...common, id: `veh-glass${suffix}`, data: glass, getFillColor: [22, 36, 44, 215] }),
    new PolygonLayer({ ...common, id: `veh-lights${suffix}`, data: lights, getFillColor: d => d.color }),
    ...(followed ? [new ScatterplotLayer({ id: `veh-follow${suffix}`, data: [followed], coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
      coordinateOrigin: common.coordinateOrigin, getPosition: d => [d.x, d.y], getRadius: 16, radiusUnits: 'pixels',
      filled: false, stroked: true, getLineColor: [255, 255, 255, 240], lineWidthUnits: 'pixels', getLineWidth: 2.5 })] : []),
  ];
}

// Trafik ışıkları: her sinyalli yaklaşımın dur çizgisi yanında; renk anlık durumdan (0 kırmızı, 1 sarı, 2 yeşil)
export const SIGNAL_COLORS = [[232, 64, 52], [246, 196, 60], [76, 214, 120]];
export function signalLayers(network, frame, zoom, level = null) {
  const pts = network?.signals;
  if (!pts?.length || !frame?.signals || frame.network !== network.version) return [];
  const data = pts.map((p, i) => ({ p, s: frame.signals[i] ?? 0, level: network.signalLevels?.[i] ?? 0 })).filter(d => level == null || d.level === level);
  if (!data.length) return [];
  const suffix = level == null ? '' : `-${level}`;
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
    data, getPosition: d => d.p, radiusUnits: 'meters', pickable: false };
  // Yakın görünümde araçtan küçük (≈ 1,6 m çap), uzak görünümde piksel alt sınırıyla okunur
  const r = 0.8 * Math.min(2, vehicleScale(zoom));
  return [
    new ScatterplotLayer({ ...common, id: `signal-case${suffix}`, getRadius: r + 0.35, radiusMinPixels: 4, getFillColor: [16, 22, 26, 240] }),
    new ScatterplotLayer({ ...common, id: `signal-lamp${suffix}`, getRadius: r, radiusMinPixels: 3, getFillColor: d => SIGNAL_COLORS[d.s],
      updateTriggers: { getFillColor: frame.t } }),
  ];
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
