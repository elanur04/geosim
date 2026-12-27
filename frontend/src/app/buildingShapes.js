// Bina çizimi: ekrana düz kutu, döndürme / köşe ekleme-silme geometrisi (saf JS; test edilebilir)
import { rectangleRing, ringCentroid } from './geometry.js';

const M = 6371008.8 * Math.PI / 180;
const lonM = lat => M * Math.cos(lat * Math.PI / 180);

// Sürüklenen kutu, harita döndürülmüşse de ekrana göre düzdür. bearing: haritanın dönüşü (derece)
function boxFrame(a, b, bearing = 0) {
  const kx = lonM(a[1]), t = bearing * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t);
  const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * M, r = dx * cos - dy * sin, u = dx * sin + dy * cos;
  const at = (x, y) => { const p = Math.min(0, r) + x * Math.abs(r), q = Math.min(0, u) + y * Math.abs(u); return [a[0] + (p * cos + q * sin) / kx, a[1] + (-p * sin + q * cos) / M]; };
  return { width: Math.abs(r), height: Math.abs(u), at };
}
export const boxSize = (a, b, bearing) => { const f = boxFrame(a, b, bearing); return [f.width, f.height]; };
export function boxRing(a, b, bearing = 0) {
  if (!bearing) return rectangleRing(a, b);
  const { at } = boxFrame(a, b, bearing), ring = [at(0, 1), at(1, 1), at(1, 0), at(0, 0)];
  return [...ring, ring[0]];
}

// Köşe köşe çizimde yeni kenar öncekine neredeyse dik ya da paralelse tam dik / paralel yapılır
export function squareUp(points, c, toleranceDeg = 7) {
  if (points.length < 2) return c;
  const [p, q] = points.slice(-2), kx = lonM(q[1]);
  const base = Math.atan2((q[1] - p[1]) * M, (q[0] - p[0]) * kx), x = (c[0] - q[0]) * kx, y = (c[1] - q[1]) * M;
  const turn = Math.atan2(y, x) - base, step = Math.PI / 2, near = Math.round(turn / step) * step;
  if (Math.abs(turn - near) > toleranceDeg * Math.PI / 180) return c;
  const len = Math.hypot(x, y) * Math.cos(turn - near);
  return [q[0] + len * Math.cos(base + near) / kx, q[1] + len * Math.sin(base + near) / M];
}

const mapCoords = (c, fn) => (typeof c[0] === 'number' ? fn(c) : c.map(x => mapCoords(x, fn)));
export const outerRing = geometry => (geometry.type === 'MultiPolygon' ? geometry.coordinates[0][0] : geometry.coordinates[0]);
// Ağırlık merkezi ilk köşeye göre hesaplanır: ham enlem/boylamla küçük binada yuvarlama hatası merkezi metrelerce kaydırıyor
export const pivotOf = geometry => {
  const ring = outerRing(geometry), [x0, y0] = ring[0], k = 1e5;
  const [x, y] = ringCentroid(ring.map(p => [(p[0] - x0) * k, (p[1] - y0) * k]));
  return [x0 + x / k, y0 + y / k];
};
export const angleAt = (pivot, c) => Math.atan2((c[1] - pivot[1]) * M, (c[0] - pivot[0]) * lonM(pivot[1]));
// Biçim ve ölçü korunarak döndürülür (radyan, saat yönünün tersi)
export function rotateGeometry(geometry, pivot, rad) {
  const kx = lonM(pivot[1]), cos = Math.cos(rad), sin = Math.sin(rad);
  return { ...geometry, coordinates: mapCoords(geometry.coordinates, p => {
    const x = (p[0] - pivot[0]) * kx, y = (p[1] - pivot[1]) * M;
    return [pivot[0] + (x * cos - y * sin) / kx, pivot[1] + (x * sin + y * cos) / M];
  }) };
}
// Döndürme tutamacının yeri: binanın ekrandaki üst kenarının gapM metre üstü (bağlantı çizgisi top → handle)
export function rotateHandle(geometry, bearing, gapM) {
  const pivot = pivotOf(geometry), kx = lonM(pivot[1]), t = bearing * Math.PI / 180, sin = Math.sin(t), cos = Math.cos(t);
  const top = Math.max(...outerRing(geometry).map(p => (p[0] - pivot[0]) * kx * sin + (p[1] - pivot[1]) * M * cos));
  const at = d => [pivot[0] + d * sin / kx, pivot[1] + d * cos / M];
  return { top: at(top), handle: at(top + gapM) };
}

const lineAt = (coords, path) => path.slice(0, -1).reduce((c, i) => c[i], coords);
// path'in gösterdiği sıraya yeni köşe koyar
export function insertVertex(geometry, path, c) {
  const next = structuredClone(geometry);
  lineAt(next.coordinates, path).splice(path.at(-1), 0, c);
  return next;
}
// Köşeyi siler; geriye geçerli bir biçim kalmıyorsa null
export function removeVertex(geometry, path) {
  const next = structuredClone(geometry), line = lineAt(next.coordinates, path), i = path.at(-1), closed = geometry.type.endsWith('Polygon');
  if (line.length <= (closed ? 4 : 2)) return null;
  line.splice(i, 1);
  if (closed && i === 0) line[line.length - 1] = line[0];
  return next;
}
