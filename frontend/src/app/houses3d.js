// 3B görünümde binaları "kutu" yerine eve benzetir (yalnız çizim; veri ve simülasyon değişmez):
//  - cephe rengi: binaya göre sabit (kimlikten), alçak konutlarda sıcak tonlar, yüksek binalarda beton / cam tonları
//  - çatı: dikdörtgene yakın, alçak ve küçük binada kırma (hip) kiremit çatı; diğerlerinde düz çatı
// Bu dosya renk seçimi ve çatı geometrisidir; bina ağını cityMesh.js kurar, pencereleri meshLayers.js çizer.
// Geometri hesabı yerel metre düzleminde yapılır.

export const FLOOR_M = 3.2;
// Kırma çatı koşulları: kat sayısı, taban alanı ve dikdörtgenlik (alan / en küçük döndürülmüş dikdörtgen alanı)
export const PITCHED_MAX_FLOORS = 3, PITCHED_MAX_AREA_M2 = 350, PITCHED_MIN_RECT = 0.8;
const ROOF_OVERHANG_M = 0.35, ROOF_PITCH = 0.7; // saçak taşması; çatı yüksekliği = kısa kenar / 2 × eğim (~35°)

// Cephe paletleri (RGB). İstanbul'daki alçak konutlar: krem, kum, kiremit, somon, soluk sarı, kirli beyaz.
const LOW_RISE = [[232, 220, 196], [217, 195, 160], [201, 139, 107], [216, 164, 143], [230, 213, 154], [236, 233, 226], [205, 190, 170]];
const MID_RISE = [[222, 214, 200], [200, 196, 188], [214, 200, 176], [190, 176, 160], [226, 210, 180], [176, 184, 188]];
const HIGH_RISE = [[160, 172, 182], [140, 156, 170], [184, 190, 196], [120, 138, 152]];
const TILE = [[166, 78, 56], [178, 92, 62], [150, 70, 52], [188, 104, 70]];
const FLAT_ROOF = [[150, 152, 150], [128, 132, 134], [168, 166, 158]];

export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const pick = (list, h) => list[h % list.length];

export function facadeColor(id, floors) {
  const h = hashString(String(id));
  return floors >= 9 ? pick(HIGH_RISE, h) : floors >= 4 ? pick(MID_RISE, h) : pick(LOW_RISE, h);
}

export const tileColor = h => pick(TILE, h);
export const flatRoofColor = h => pick(FLAT_ROOF, h);

export function ringArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n]; a += x0 * y1 - x1 * y0; }
  return Math.abs(a) / 2;
}

function convexHull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// En küçük alanlı döndürülmüş dikdörtgen: merkez, uzun eksen birim vektörü, uzun ve kısa kenar (metre)
export function minRotatedRect(pts) {
  const hull = convexHull(pts);
  if (hull.length < 3) return null;
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i], [bx, by] = hull[(i + 1) % hull.length];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-9) continue;
    const ux = (bx - ax) / len, uy = (by - ay) / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, y] of hull) {
      const u = x * ux + y * uy, v = -x * uy + y * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      best = { area, cx: cu * ux - cv * uy, cy: cu * uy + cv * ux, ux, uy, a: maxU - minU, b: maxV - minV };
    }
  }
  if (!best) return null;
  // uzun ekseni u yap
  if (best.b > best.a) return { ...best, ux: -best.uy, uy: best.ux, a: best.b, b: best.a };
  return best;
}

// Kırma çatı yüzleri (metre, z dahil): iki yamuk + iki üçgen; kısa ve uzun kenar eşitse piramit
export function hipRoofFaces(rect, eaveZ) {
  const { cx, cy, ux, uy } = rect, vx = -uy, vy = ux;
  const L = rect.a / 2 + ROOF_OVERHANG_M, W = rect.b / 2 + ROOF_OVERHANG_M;
  const rise = Math.min(3.4, W * ROOF_PITCH), r = Math.max(0, L - W);
  const P = (su, sv, z) => [cx + ux * su + vx * sv, cy + uy * su + vy * sv, z];
  const e1 = P(L, W, eaveZ), e2 = P(-L, W, eaveZ), e3 = P(-L, -W, eaveZ), e4 = P(L, -W, eaveZ);
  const r1 = P(r, 0, eaveZ + rise), r2 = P(-r, 0, eaveZ + rise);
  return [[e1, e2, r2, r1], [e3, e4, r1, r2], [e4, e1, r1], [e2, e3, r2]].map((f) => (r < 1e-6 && f.length === 4 ? [f[0], f[1], f[2]] : f));
}
