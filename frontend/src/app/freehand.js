// Serbest (sürükleyerek) çizilen yolun sadeleştirilmesi: elin titremesinden gelen gereksiz noktalar atılır,
// yolun şekli korunur (Douglas–Peucker, metre cinsinden tolerans).
import { localProjector, pointInRing } from './geometry.js';

const R = 6371008.8;

function toXY(points) {
  const lat0 = points[0][1] * Math.PI / 180, k = R * Math.PI / 180;
  return points.map(([lon, lat]) => [lon * k * Math.cos(lat0), lat * k]);
}

function perpendicular([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// points: [lon, lat] dizisi; uçlar her zaman korunur
export function simplifyPath(points, toleranceM = 2) {
  return simplifyIndices(points, toleranceM).map((i) => points[i]);
}

// Korunan noktaların sıra numaraları
export function simplifyIndices(points, toleranceM = 2) {
  if (points.length < 3) return points.map((_, i) => i);
  const xy = toXY(points), keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, far = 0;
    for (let i = a + 1; i < b; i++) { const d = perpendicular(xy[i], xy[a], xy[b]); if (d > far) { far = d; best = i; } }
    if (best > 0 && far > toleranceM) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return points.map((_, i) => i).filter((i) => keep[i]);
}

// Geri al: son çizginin son düz parçası silinir (köşeden köşeye); tek parçalık çizgi tamamen gider
export function undoStroke(strokes, cornerM = 4) {
  if (!strokes.length) return strokes;
  const last = strokes[strokes.length - 1], idx = simplifyIndices(last, cornerM);
  if (idx.length <= 2) return strokes.slice(0, -1);
  return [...strokes.slice(0, -1), last.slice(0, idx[idx.length - 2] + 1)];
}

// Yeni çizgi parçası öncekinin ucundan devam eder; tek parça yol olarak birleştirilir
export function joinStrokes(strokes) {
  return strokes.flat();
}

// Çizilebilir bölge: bina ve yol bilgisinin olduğu yer. Seçili alan varsa onun sınırı (çevreden eklenen bağlantı
// yolları bina bilgisi taşımaz, bu yüzden dahil değil); yoksa analiz edilen haritanın kutusu.
export function drawZone(transfer, meta) {
  if (transfer?.ring?.length > 3) return transfer.ring;
  const b = meta?.bounds;
  if (!b || ![b.west, b.east, b.south, b.north].every(Number.isFinite)) return null;
  return [[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south], [b.west, b.north]];
}

// Her nokta için "alanın dışında mı"; sınırın birkaç metre dışı (sınırda kesilen yolun ucu) içeride sayılır
export function outsideFlags(points, ring, toleranceM = 6) {
  if (!ring || !points.length) return points.map(() => false);
  const project = localProjector(ring[0][1]), xy = ring.map(project);
  return points.map((p) => {
    if (pointInRing(p, ring)) return false;
    const [px, py] = project(p);
    let best = Infinity;
    for (let i = 1; i < xy.length; i++) best = Math.min(best, perpendicular([px, py], xy[i - 1], xy[i]));
    return best > toleranceM;
  });
}
