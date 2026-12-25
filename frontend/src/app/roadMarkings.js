// Şerit çizgileri (yalnız 3B çizim): kesikli orta çizgi ve aynı yöndeki şeritleri ayıran çizgiler. Kavşak yakınında çizilmez.
import { directionLanes, onewayDirection } from '../simulation/roadGraph.js';
import { LANE_WIDTH_M } from './laneGeometry.js';

const R = 6371008.8 * Math.PI / 180, DASH_M = 3, GAP_M = 4.5, JUNCTION_GAP_M = 8;
const keyOf = c => `${c[0].toFixed(6)},${c[1].toFixed(6)}`;

// Çizgilerin yanal konumları (m, gidiş yönünün sağı +): çift yönde orta çizgi + yön içi ayrımlar, tek yönde yalnız ayrımlar
export function markingOffsets(p) {
  const dir = onewayDirection(p ?? {});
  if (dir !== 0) {
    const n = directionLanes(p ?? {}, true, dir > 0).lanes;
    return Array.from({ length: Math.max(0, n - 1) }, (_, i) => (i + 1 - n / 2) * LANE_WIDTH_M);
  }
  const f = directionLanes(p ?? {}, false, true).lanes, b = directionLanes(p ?? {}, false, false).lanes, out = [0];
  for (let i = 1; i < f; i++) out.push(i * LANE_WIDTH_M);
  for (let i = 1; i < b; i++) out.push(-i * LANE_WIDTH_M);
  return out;
}

const cache = new WeakMap();
export function laneMarkings(roads) {
  if (cache.has(roads)) return cache.get(roads);
  // Kavşak: üç ya da daha çok yol kolunun buluştuğu nokta
  const arms = new Map();
  for (const f of roads) { const c = f.geometry.coordinates; c.forEach((p, i) => { const k = keyOf(p); arms.set(k, (arms.get(k) ?? 0) + (i === 0 || i === c.length - 1 ? 1 : 2)); }); }
  const out = [];
  for (const f of roads) {
    const offs = markingOffsets(f.properties), c = f.geometry.coordinates;
    if (!offs.length || c.length < 2 || ['service', 'track'].includes(f.properties?.highway)) continue;
    const kx = R * Math.cos(c[0][1] * Math.PI / 180), pts = c.map(([x, y]) => [(x - c[0][0]) * kx, (y - c[0][1]) * R]);
    const cum = [0], stops = [];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    c.forEach((p, i) => { if (arms.get(keyOf(p)) >= 3) stops.push(cum[i]); });
    const at = (d, off) => {
      let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
      const len = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / len, dx = (pts[i][0] - pts[i - 1][0]) / len, dy = (pts[i][1] - pts[i - 1][1]) / len;
      const x = pts[i - 1][0] + dx * len * t + dy * off, y = pts[i - 1][1] + dy * len * t - dx * off;
      return [c[0][0] + x / kx, c[0][1] + y / R];
    };
    for (let d = GAP_M / 2; d + DASH_M < cum.at(-1); d += DASH_M + GAP_M) {
      if (stops.some(s => s > d - JUNCTION_GAP_M && s < d + DASH_M + JUNCTION_GAP_M)) continue;
      for (const o of offs) out.push({ path: [at(d, o), at(d + DASH_M, o)] });
    }
  }
  cache.set(roads, out);
  return out;
}
