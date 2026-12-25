// 3B çevre: OSM'deki yaya geçitleri ve sokak lambaları gerçek yerlerinde; ağaçlar OSM'de tek tek işliyse gerçek
// yerinde, değilse yalnız OSM'nin park / ağaçlık dediği alanların içine TEMSİLÎ olarak dağıtılır (yer uydurulmaz,
// park olmayan yere ağaç konmaz). Yalnız çizimdir.
import { COORDINATE_SYSTEM } from '@deck.gl/core';
import { PathLayer, PolygonLayer } from '@deck.gl/layers';
import { PlainMeshLayer } from './meshLayers.js';
import { meshBuilder } from './meshBuilder.js';
import { cityProjector } from './cityMesh.js';
import { hashString } from './houses3d.js';
import { litColor } from './daylight.js';
import { roadWidth } from './laneGeometry.js';

const MAX_TREES = 1400, SPACING_M = 9;
const once = make => { let v; return () => (v ??= make()); };

// Ağaç: gövde + üç yumru taç (köşe normalleri küreden: yumuşak gölgeleme)
const treeMesh = once(() => {
  const b = meshBuilder(), trunk = [0.36, 0.27, 0.19];
  b.box(-0.11, 0.11, -0.11, 0.11, 0, 1.9, trunk);
  const blob = (cx, cy, cz, r, tone) => {
    const N = 8, M = 5, at = (i, j) => { const a = (i / N) * 2 * Math.PI, t = (j / M) * Math.PI, n = [Math.sin(t) * Math.cos(a), Math.sin(t) * Math.sin(a), Math.cos(t)]; const k = 1 + 0.10 * Math.sin(i * 2.7 + j * 1.9); return { p: [cx + n[0] * r * k, cy + n[1] * r * k, cz + n[2] * r * 0.9 * k], n }; };
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) {
      const q = [at(i, j + 1), at((i + 1) % N, j + 1), at((i + 1) % N, j), at(i, j)], shade = tone * (1 - 0.28 * (j / M));
      b.quad(...q.map(v => v.p), [shade, shade, shade], [0, 0], q.map(v => v.n));
    }
  };
  blob(0, 0, 3.3, 1.55, 1); blob(0.8, 0.45, 2.7, 1.05, 0.9); blob(-0.7, -0.55, 2.8, 1.1, 0.94);
  return b.mesh();
});
const lampMesh = once(() => {
  const b = meshBuilder(), c = [0.42, 0.45, 0.48];
  b.box(-0.05, 0.05, -0.05, 0.05, 0, 6.2, c); b.box(0, 1.1, -0.04, 0.04, 6.1, 6.2, c); b.box(0.7, 1.25, -0.11, 0.11, 6.0, 6.1, [1, 0.9, 0.66], [1, 0]);
  return b.mesh();
});

const inside = ([x, y], ring) => { let hit = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit; } return hit; };
const segDist = ([x, y], [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0; return Math.hypot(x - ax - t * dx, y - ay - t * dy); };

// Ağaçlar, geçit çizgileri ve lambalar (metre, origin'e göre). Aynı girdi hep aynı yerleşimi verir.
export function placeScenery(data, { roads, buildings, origin }) {
  const xy = cityProjector(origin);
  const lines = roads.map(f => ({ pts: f.geometry.coordinates.map(xy), w: roadWidth(f.properties) }));
  const houses = buildings.flatMap(f => (f.geometry?.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates.map(p => p[0]) : [])).map(r => {
    const pts = r.map(xy); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { pts, x0: x0 - 2, x1: x1 + 2, y0: y0 - 2, y1: y1 + 2 };
  });
  const free = p => !houses.some(h => p[0] > h.x0 && p[0] < h.x1 && p[1] > h.y0 && p[1] < h.y1 && (inside(p, h.pts) || h.pts.some((q, i) => i && segDist(p, h.pts[i - 1], q) < 2)))
    && !lines.some(l => l.pts.some((q, i) => i && segDist(p, l.pts[i - 1], q) < l.w / 2 + 2.6));
  const trees = [], add = (p, real) => { const h = hashString(`${p[0].toFixed(1)},${p[1].toFixed(1)}`); trees.push({ p, real, size: 0.8 + (h % 100) / 140, yaw: h % 360, tint: (h >>> 8) % 4 }); };
  for (const t of data.trees ?? []) add(xy(t), true);
  for (const row of data.tree_rows ?? []) {
    const pts = row.map(xy);
    for (let i = 1; i < pts.length; i++) { const L = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); for (let d = 0; d < L; d += 8) add([pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * d) / L, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * d) / L], true); }
  }
  for (const g of data.green ?? []) {
    if (!g.wooded) continue;
    const ring = g.ring.map(xy), xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    for (let x = Math.min(...xs); x < Math.max(...xs); x += SPACING_M) for (let y = Math.min(...ys); y < Math.max(...ys); y += SPACING_M) {
      if (trees.length >= MAX_TREES) break;
      const h = hashString(`${Math.round(x)}:${Math.round(y)}`); if (h % 10 < 3) continue; // seyrelt: düzenli ızgara görünmesin
      const p = [x + ((h >>> 4) % 100) / 100 * 7 - 3.5, y + ((h >>> 12) % 100) / 100 * 7 - 3.5];
      if (inside(p, ring) && free(p)) add(p, false);
    }
  }
  // Yaya geçidi: en yakın yolun doğrultusunda beyaz şeritler
  const zebra = [];
  for (const c of data.crossings ?? []) {
    const p = xy(c.p); let best = null;
    for (const l of lines) for (let i = 1; i < l.pts.length; i++) { const d = segDist(p, l.pts[i - 1], l.pts[i]); if (d < 3 && (!best || d < best.d)) best = { d, a: l.pts[i - 1], b: l.pts[i], w: l.w }; }
    if (!best) continue;
    const L = Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1]) || 1, u = [(best.b[0] - best.a[0]) / L, (best.b[1] - best.a[1]) / L];
    for (let o = -best.w / 2 + 0.6; o <= best.w / 2 - 0.5; o += 1) { const q = [p[0] - u[1] * o, p[1] + u[0] * o]; zebra.push([[q[0] - u[0] * 1.6, q[1] - u[1] * 1.6], [q[0] + u[0] * 1.6, q[1] + u[1] * 1.6]]); }
  }
  return { trees, zebra, lamps: (data.lamps ?? []).map((l, i) => ({ p: xy(l), yaw: (i * 97) % 360 })), green: data.green ?? [], water: data.water ?? [] };
}

const TINTS = [[72, 104, 54], [88, 118, 62], [62, 94, 58], [104, 118, 60]];
export function sceneryGround(placed, light, photo) {
  if (!placed || photo) return []; // uydu görüntüsünde yeşil alan ve su zaten görünür
  const flat = { getPolygon: d => d, filled: true, stroked: false, pickable: false, shadowEnabled: false, updateTriggers: { getFillColor: light.hour } };
  return [new PolygonLayer({ ...flat, id: 'scenery-green', data: placed.green.map(g => g.ring), getFillColor: litColor([96, 124, 74], light) }),
    new PolygonLayer({ ...flat, id: 'scenery-water', data: placed.water, getFillColor: litColor([74, 118, 142], light) })];
}
export function sceneryObjects(placed, origin, light) {
  if (!placed) return [];
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [...origin, 0], pickable: false };
  return [
    new PathLayer({ ...common, id: 'scenery-zebra', data: placed.zebra, getPath: d => d, getColor: litColor([238, 238, 232, 235], light), getWidth: 0.5, widthUnits: 'meters', capRounded: false, shadowEnabled: false, updateTriggers: { getColor: light.hour } }),
    new PlainMeshLayer({ ...common, id: 'scenery-trees', data: placed.trees, mesh: treeMesh(), getPosition: d => [...d.p, 0], getOrientation: d => [0, d.yaw, 0], getScale: d => [d.size, d.size, d.size * 1.1], getColor: d => TINTS[d.tint], material: { ambient: 0.6, diffuse: 0.6, shininess: 2, specularColor: [8, 8, 8] } }),
    new PlainMeshLayer({ ...common, id: 'scenery-lamps', data: placed.lamps, mesh: lampMesh(), getPosition: d => [...d.p, 0], getOrientation: d => [0, d.yaw, 0], getColor: [255, 255, 255], getFlags: [light.night, 0, 0, 0] }),
  ];
}
