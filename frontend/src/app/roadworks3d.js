// 3B'de senaryonun değiştirdiği yol: kapatılan sokak ve eklenen yol zeminde kendi renginde boyanır (yazı yok, adı yan paneldeki listede);
// kapatılan sokakta ayrıca bariyer ve dubalar durur. Yalnız çizimdir; kapatma ve yeni yol motora ScenarioGeometry üzerinden gider.
import { COORDINATE_SYSTEM } from '@deck.gl/core';
import { PathLayer } from '@deck.gl/layers';
import { PlainMeshLayer } from './meshLayers.js';
import { meshBuilder } from './meshBuilder.js';
import { roadLayers } from './trafficLayers.js';
import { roadWidth } from './laneGeometry.js';
import { litColor } from './daylight.js';
import { PALETTE } from './palette.js';

const R = 6371008.8 * Math.PI / 180;
const RED = [0.86, 0.12, 0.10], WHITE = [0.95, 0.95, 0.93], ORANGE = [0.95, 0.38, 0.08], DARK = [0.16, 0.17, 0.19];
const once = make => { let v; return () => (v ??= make()); };

// Bariyer: y boyunca 1 m genişlikte birim parça (yol genişliğine ölçeklenir), kırmızı-beyaz iki tahta ve ayaklar
const barrierMesh = once(() => {
  const b = meshBuilder(), n = 8;
  for (const [z0, z1] of [[0.55, 0.80], [0.95, 1.20]]) for (let i = 0; i < n; i++)
    b.box(-0.04, 0.04, -0.5 + i / n, -0.5 + (i + 1) / n, z0, z1, (i + (z0 > 0.9 ? 1 : 0)) % 2 ? WHITE : RED, [0, 0]);
  for (const y of [-0.42, 0, 0.42]) { b.box(-0.05, 0.05, y - 0.012, y + 0.012, 0, 1.2, DARK); b.box(-0.4, 0.4, y - 0.015, y + 0.015, 0, 0.08, DARK); }
  for (const y of [-0.42, 0.42]) b.box(-0.09, 0.09, y - 0.022, y + 0.022, 1.2, 1.4, [1, 0.68, 0.12], [1, 0]); // ikaz lambası (kendi ışığı)
  return b.mesh();
});

const coneMesh = once(() => {
  const b = meshBuilder(), n = 12, ring = [[0, 0.19, ORANGE], [0.24, 0.135, WHITE], [0.36, 0.105, ORANGE], [0.50, 0.075, WHITE], [0.58, 0.055, ORANGE], [0.72, 0.03, ORANGE]];
  b.box(-0.24, 0.24, -0.24, 0.24, 0, 0.04, DARK);
  for (let k = 0; k < ring.length - 1; k++) {
    const [z0, r0, c] = ring[k], [z1, r1] = ring[k + 1];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI, e = ((i + 1) / n) * 2 * Math.PI, p = (r, t, z) => [r * Math.cos(t), r * Math.sin(t), z + 0.04];
      b.quad(p(r0, a, z0), p(r0, e, z0), p(r1, e, z1), p(r1, a, z1), c, [0, 0], [[Math.cos(a), Math.sin(a), 0.2], [Math.cos(e), Math.sin(e), 0.2], [Math.cos(e), Math.sin(e), 0.2], [Math.cos(a), Math.sin(a), 0.2]]);
    }
  }
  return b.mesh();
});

const keyOf = c => `${c[0].toFixed(6)},${c[1].toFixed(6)}`;
const cache = new WeakMap();

// Kapatılan yol parçaları → bariyer ve duba konumları (metre, ilk noktaya göre)
export function closurePieces(features) {
  if (cache.has(features)) return cache.get(features);
  const origin = features[0].geometry.coordinates[0], kx = R * Math.cos(origin[1] * Math.PI / 180), ends = new Map();
  for (const f of features) { const c = f.geometry.coordinates; for (const p of [c[0], c.at(-1)]) ends.set(keyOf(p), (ends.get(keyOf(p)) ?? 0) + 1); }
  const out = { origin, barriers: [], cones: [] };
  for (const f of features) {
    const c = f.geometry.coordinates, pts = c.map(([x, y]) => [(x - origin[0]) * kx, (y - origin[1]) * R]), w = roadWidth(f.properties), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = cum.at(-1);
    if (L < 1) continue;
    const at = (d, off = 0) => {
      let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
      const len = cum[i] - cum[i - 1] || 1, dx = (pts[i][0] - pts[i - 1][0]) / len, dy = (pts[i][1] - pts[i - 1][1]) / len, t = d - cum[i - 1];
      return { p: [pts[i - 1][0] + dx * t + dy * off, pts[i - 1][1] + dy * t - dx * off], yaw: Math.atan2(dy, dx) * 180 / Math.PI };
    };
    // Bariyer yalnız kapalı bölümün gerçek uçlarında (komşu kapalı parçaya bağlanan uçta yok); kavşaktan 7 m içeride
    const inset = Math.min(7, L * 0.25);
    if (ends.get(keyOf(c[0])) === 1) out.barriers.push({ ...at(inset), w });
    if (ends.get(keyOf(c.at(-1))) === 1) out.barriers.push({ ...at(L - inset), w });
    for (let d = inset + 5; d < L - inset - 3; d += 12) for (const side of [-1, 1]) out.cones.push(at(d, side * (w / 2 - 0.5)));
  }
  cache.set(features, out);
  return out;
}

// Zemin boyası: kapatılan sokağın bütün genişliği kapatma renginde (araçların altında çizilir)
export const closurePaint3d = (features, light, id = 'closed-paint') => new PathLayer({ id, data: features, getPath: d => d.geometry.coordinates, getColor: litColor(PALETTE.closure, light),
  getWidth: d => roadWidth(d.properties), widthUnits: 'meters', widthMinPixels: 4.5, capRounded: false, jointRounded: true, pickable: false, shadowEnabled: false, updateTriggers: { getColor: light.hour } });

export function closureObjects3d(features, light) {
  const { origin, barriers, cones } = closurePieces(features);
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [...origin, 0], pickable: false };
  const mesh = { ...common, getPosition: d => [...d.p, 0], getOrientation: d => [0, d.yaw, 0], getColor: [255, 255, 255], getFlags: [1, 0.35 * light.night, 0, 0] };
  return [
    new PlainMeshLayer({ ...mesh, id: 'closed-barriers', data: barriers, mesh: barrierMesh(), getScale: d => [1.3, d.w, 1.3] }),
    new PlainMeshLayer({ ...mesh, id: 'closed-cones', data: cones, mesh: coneMesh(), getScale: [1.4, 1.4, 1.4] }),
  ];
}

// Senaryoya eklenen yol: motorun kurduğu gibi iki yönlü, yön başına bir şeritli sokak (scenario.addConnector)
const newRoad = new WeakMap();
export function newRoadFeatures(path) {
  if (!newRoad.has(path)) newRoad.set(path, [{ type: 'Feature', geometry: { type: 'LineString', coordinates: path }, properties: { highway: 'residential', lanes: 2 } }]);
  return newRoad.get(path);
}

// 3B: zemine yatan, bütünü yeni yol renginde sokaklar; yükselen parçası yoktur
export function newRoadLayers3d(paths, light) {
  const road = paths.flatMap(newRoadFeatures), width = roadWidth(road[0].properties);
  const strip = (name, color, w, min) => new PathLayer({ id: `new-road-${name}`, data: paths, getPath: d => d, getColor: litColor(color, light), getWidth: w, widthUnits: 'meters', widthMinPixels: min,
    capRounded: false, jointRounded: true, pickable: false, shadowEnabled: false, updateTriggers: { getColor: light.hour } });
  return [strip('edge', [240, 236, 250], width + 0.9, 6), strip('surface', PALETTE.newRoad, width, 4.5), ...roadLayers(road, 'new', null, true, light).filter(l => /marks/.test(l.id))];
}
