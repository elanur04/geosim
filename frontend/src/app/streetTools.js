// Haritada sokak seçimi ve yeni yolun mevcut yollarla çakışma denetimi (saf geometri)
import { distancePointToSegment } from '../simulation/geo.js';
import { isDrivable } from '../simulation/roadGraph.js';

const R = 6371008.8 * Math.PI / 180;
export const OVERLAP_M = 12, OVERLAP_SHARE = 0.6; // yeni yolun bu payı mevcut yola bu kadar yakınsa "üstüne çizilmiş" sayılır

const local = ([lon0, lat0]) => { const kx = R * Math.cos(lat0 * Math.PI / 180); return ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * R]; };

export function nearestLine(roads, lonLat, limit = Infinity) {
  const xy = local(lonLat); let best = null, d = limit;
  for (const f of roads) {
    const c = f.geometry?.coordinates ?? [];
    for (let i = 1; i < c.length; i++) {
      const [ax, ay] = xy(c[i - 1]), [bx, by] = xy(c[i]), dist = distancePointToSegment(0, 0, ax, ay, bx, by).distance;
      if (dist < d) { d = dist; best = f; }
    }
  }
  return best && { road: best, distanceM: d };
}

// 3B görünümde tıklanan yer noktasına en yakın araç yolu (limit metre içinde)
export const nearestRoad = (roads, lonLat, limit = 14) => nearestLine(roads.filter(f => isDrivable(f.properties ?? {})), lonLat, limit)?.road ?? null;

// Haritaya eklenen eksik yolun iki ucu, limit metre içindeki sokağın tam üstüne taşınır; yoksa ağ bağlantıyı görmez.
// joined: kaç ucun bir sokağa bağlandığı (0–2)
export function snapEnds(path, roads, limit = 14) {
  const drivable = roads.filter(f => isDrivable(f.properties ?? {}));
  let joined = 0;
  const snap = p => {
    const hit = nearestLine(drivable, p, limit);
    if (!hit) return p;
    const xy = local(p), kx = R * Math.cos(p[1] * Math.PI / 180), c = hit.road.geometry.coordinates;
    let best = null;
    for (let i = 1; i < c.length; i++) {
      const [ax, ay] = xy(c[i - 1]), [bx, by] = xy(c[i]), dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
      const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0, x = ax + dx * t, y = ay + dy * t, d = Math.hypot(x, y);
      if (!best || d < best.d) best = { d, x, y };
    }
    joined++;
    return [p[0] + best.x / kx, p[1] + best.y / R];
  };
  const out = path.map((p, i) => (i === 0 || i === path.length - 1 ? snap(p) : p));
  return { path: out, joined };
}

// Yeni yolun mevcut yollara OVERLAP_M'den yakın giden payı (0–1). Uçlar zaten bir sokağa bağlandığından ilk ve son
// OVERLAP_M sayılmaz; yol boyunca 4 m'de bir örnek alınır.
export function overlapShare(path, roads) {
  if (!path || path.length < 2) return 0;
  const xy = local(path[0]), pts = path.map(xy), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum.at(-1); let n = 0, near = 0;
  if (L <= 2 * OVERLAP_M + 4) return 0;
  const drivable = roads.filter(f => isDrivable(f.properties ?? {}));
  for (let d = OVERLAP_M; d <= L - OVERLAP_M; d += 4) {
    let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
    const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1), p = [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
    n++; if (nearestLine(drivable, p, OVERLAP_M)) near++;
  }
  return n ? near / n : 0;
}
