// Yalnız 3B çizim için: bina tabanının yol koridoruna taşan kısmı kesilir, bina yolda biter.
// Veri ve simülasyon değişmez; bina ile yol çizgisi gerçekte kesişse bile (OSM / Mapbox hizalama farkı) yol açık kalır.
import { roadWidth } from './laneGeometry.js';
import { roadLevel } from '../simulation/roadGraph.js';

const R = 6371008.8, CELL = 40, MIN_PIECE_M2 = 1.5, MAX_PIECES = 16;

// Yarım düzlem (a·x + b·y + c >= 0 içeride) ile çokgen kesme (Sutherland–Hodgman); dışbükey olmayan çokgende de çalışır
function clipHalf(poly, a, b, c) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const P = poly[i], Q = poly[(i + 1) % n];
    const fp = a * P[0] + b * P[1] + c, fq = a * Q[0] + b * Q[1] + c;
    if (fp >= 0) out.push(P);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}
const area = (poly) => { let s = 0; for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length]; s += x1 * y2 - x2 * y1; } return Math.abs(s) / 2; };
const bbox = (pts) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
const overlap = (p, q) => p[0] <= q[2] && p[2] >= q[0] && p[1] <= q[3] && p[3] >= q[1];

// Dikdörtgen koridor: A→B, yarı genişlik half, uçlarda ext kadar uzatma (kavşak köşeleri dolsun)
function corridor(A, B, half, ext) {
  const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
  if (L < 0.05) return null;
  const u = [dx / L, dy / L], v = [-u[1], u[0]];
  const planes = [
    [u[0], u[1], -(u[0] * A[0] + u[1] * A[1]) + ext],              // başlangıçtan geriye ext
    [-u[0], -u[1], (u[0] * A[0] + u[1] * A[1]) + L + ext],          // bitişten ileriye ext
    [v[0], v[1], -(v[0] * A[0] + v[1] * A[1]) + half],              // sol kenar
    [-v[0], -v[1], (v[0] * A[0] + v[1] * A[1]) + half],             // sağ kenar
  ];
  const corners = [[-ext, -half], [L + ext, -half], [L + ext, half], [-ext, half]].map(([s, t]) => [A[0] + u[0] * s + v[0] * t, A[1] + u[1] * s + v[1] * t]);
  return { planes, box: bbox(corners) };
}

// P \ Q: Q'nun her yarım düzleminin dışında kalan parçalar (Q'nun içindeki son parça atılır)
function subtract(poly, q) {
  const pieces = [];
  let rest = poly;
  for (const [a, b, c] of q.planes) {
    const outside = clipHalf(rest, -a, -b, -c);
    if (outside.length >= 3 && area(outside) >= MIN_PIECE_M2) pieces.push(outside);
    rest = clipHalf(rest, a, b, c);
    if (rest.length < 3) break;
  }
  return pieces;
}

// buildings / roads: GeoJSON Feature dizileri. Kesilmeyen bina aynı nesne olarak döner (kimlik korunur).
export function cutBuildingsByRoads(buildings, roads, { marginM = 0.8 } = {}) {
  const first = roads.find((r) => r.geometry?.type === 'LineString')?.geometry.coordinates[0];
  if (!first || !buildings.length) return buildings;
  const ky = R * Math.PI / 180, kx = ky * Math.cos(first[1] * Math.PI / 180);
  const toXY = ([lon, lat]) => [lon * kx, lat * ky], toLL = ([x, y]) => [x / kx, y / ky];
  const grid = new Map(), cells = (box, fn) => { for (let cx = Math.floor(box[0] / CELL); cx <= Math.floor(box[2] / CELL); cx++) for (let cy = Math.floor(box[1] / CELL); cy <= Math.floor(box[3] / CELL); cy++) fn(`${cx},${cy}`); };
  for (const r of roads) {
    if (r.geometry?.type !== 'LineString' || roadLevel(r.properties) !== 0) continue; // köprü ve tünelin altındaki/üstündeki binaya dokunulmaz
    const half = roadWidth(r.properties) / 2 + marginM, pts = r.geometry.coordinates.map(toXY);
    for (let k = 1; k < pts.length; k++) {
      const q = corridor(pts[k - 1], pts[k], half, half);
      if (!q) continue;
      cells(q.box, (key) => { (grid.get(key) ?? grid.set(key, []).get(key)).push(q); });
    }
  }
  return buildings.flatMap((f) => {
    const g = f.geometry;
    const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
    if (!polys) return [f];
    let touched = false, total = 0;
    const result = [];
    for (const rings of polys) {
      if (rings.length > 1) { result.push(rings); total += 1; continue; } // avlulu bina kesilmez
      const poly = rings[0].slice(0, -1).map(toXY);
      if (poly.length < 3) continue;
      const box = bbox(poly), seen = new Set(), qs = [];
      cells(box, (key) => { for (const q of grid.get(key) ?? []) if (!seen.has(q) && overlap(box, q.box)) { seen.add(q); qs.push(q); } });
      let pieces = [poly], cut = false, aborted = false;
      for (const q of qs) {
        const next = [];
        for (const piece of pieces) {
          if (!overlap(bbox(piece), q.box)) { next.push(piece); continue; }
          const sub = subtract(piece, q);
          // Parçaların toplam alanı kayıpsızsa koridora değmiyor: yapay bölme olmasın, bina olduğu gibi kalır
          if (area(piece) - sub.reduce((s, x) => s + area(x), 0) < 0.05) next.push(piece);
          else { next.push(...sub); cut = true; }
        }
        if (next.length > MAX_PIECES) { aborted = true; break; } // aşırı bölünme: bina kesilmeden bırakılır
        pieces = next;
      }
      if (!cut || aborted) { result.push(rings); total += 1; continue; }
      touched = true;
      for (const piece of pieces) { const ll = piece.map(toLL); result.push([[...ll, ll[0]]]); total += 1; }
    }
    if (!touched) return [f];
    if (!total) return []; // tamamı yolun içinde kalan bina çizilmez
    return [{ ...f, geometry: total === 1 ? { type: 'Polygon', coordinates: result[0] } : { type: 'MultiPolygon', coordinates: result } }];
  });
}
