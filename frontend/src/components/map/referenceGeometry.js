// Sürükleyerek çizim ve düzenleme için saf geometri (görüntü pikseli; y aşağı doğru artar).

// a: sürüklemenin başı, b: sonu, angle: kutunun açısı (radyan). Dört köşe döner.
export function rotatedBox(a, b, angle = 0) {
  const ux = [Math.cos(angle), Math.sin(angle)], uy = [-ux[1], ux[0]];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const w = dx * ux[0] + dy * ux[1], h = dx * uy[0] + dy * uy[1];
  return [a, [a[0] + ux[0] * w, a[1] + ux[1] * w], b, [a[0] + uy[0] * h, a[1] + uy[1] * h]];
}

export const boxSize = box => [Math.hypot(box[1][0] - box[0][0], box[1][1] - box[0][1]),
  Math.hypot(box[3][0] - box[0][0], box[3][1] - box[0][1])];

// Halkanın sınır kutusu merkezi (döndürme ekseni)
export function ringCenter(ring) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export const translateRings = (rings, dx, dy) => rings.map(r => r.map(p => [p[0] + dx, p[1] + dy]));

export function rotateRings(rings, center, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return rings.map(r => r.map(([x, y]) => [center[0] + (x - center[0]) * c - (y - center[1]) * s,
    center[1] + (x - center[0]) * s + (y - center[1]) * c]));
}

export const moveVertex = (rings, i, point) => rings.map((r, k) => (k ? r : r.map((p, j) => (j === i ? point : p))));

// Kenarı kendisine dik yönde kaydırır: dikdörtgenin eni/boyu bozulmadan ayarlanır.
export function slideEdge(rings, i, dx, dy) {
  const ring = rings[0], j = (i + 1) % ring.length, a = ring[i], b = ring[j];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!len) return rings;
  const n = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len], d = dx * n[0] + dy * n[1];
  return rings.map((r, k) => (k ? r : r.map((p, q) => (q === i || q === j ? [p[0] + n[0] * d, p[1] + n[1] * d] : p))));
}

export function insertVertex(rings, i) {
  const ring = rings[0], a = ring[i], b = ring[(i + 1) % ring.length];
  return [[...ring.slice(0, i + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...ring.slice(i + 1)], ...rings.slice(1)];
}

export const removeVertex = (rings, i) => (rings[0].length <= 3 ? rings : [rings[0].filter((_, j) => j !== i), ...rings.slice(1)]);

// Görüntü dışına taşan kısmı keser (Sutherland–Hodgman); köşeleri kenara itip biçimi bozmaz.
export function clipRing(ring, width, height) {
  const sides = [[0, 0, 1], [0, width, -1], [1, 0, 1], [1, height, -1]];
  let out = ring;
  for (const [axis, limit, sign] of sides) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const p = input[i], q = input[(i + 1) % input.length];
      const pin = (p[axis] - limit) * sign >= 0, qin = (q[axis] - limit) * sign >= 0;
      if (pin) out.push(p);
      if (pin !== qin) {
        const t = (limit - p[axis]) / (q[axis] - p[axis]);
        const x = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        x[axis] = limit;
        out.push(x);
      }
    }
  }
  return out.filter((p, i) => { const q = out[(i + 1) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; });
}

export function selfIntersects(ring) {
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const n = ring.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue; // komşu kenarlar
    const a = ring[i], b = ring[i + 1], c = ring[j], d = ring[(j + 1) % n];
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
  }
  return false;
}

// Düzenleme sonucu görüntüye kırpılır; geçersizse null döner.
export function normalizeRings(rings, width, height) {
  const clipped = rings.map(r => clipRing(r, width, height));
  if (clipped[0].length < 3 || selfIntersects(clipped[0])) return null;
  return [clipped[0], ...clipped.slice(1).filter(r => r.length >= 3)];
}

// En uzun kenarın açısı, [-45°, 45°) aralığına indirgenir: sonraki kutu aynı eğimle başlar.
export function ringAngle(ring) {
  let best = 0, angle = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > best) { best = len; angle = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  });
  const q = Math.PI / 2;
  return angle - Math.floor((angle + q / 2) / q) * q;
}
