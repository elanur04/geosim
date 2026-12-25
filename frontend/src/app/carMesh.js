// 3B araç gövdeleri (sedan, hatchback, SUV). Hepsi otomobildir ve motordaki tek araç boyunda (4,4 m) çizilir: gövde
// biçimi ve boya yalnız görünüm içindir, simülasyondaki araç türü tektir. Ön +x, sol +y, yer z = 0.
// uv.x parçanın malzemesidir (meshLayers.js'teki CarLayer okur): boya, cam, far, stop, sinyal, yer gölgesi, far ışığı.
import { meshBuilder } from './meshBuilder.js';
import { hashString } from './houses3d.js';

export const CAR_LENGTH_M = 4.4, CAR_WIDTH_M = 1.84;
export const MAT = Object.freeze({ paint: 0, fixed: 1, head: 2, tail: 3, left: 4, right: 5, shadow: 6, beam: 7, glass: 8 });

const DARK = [0.055, 0.06, 0.07], TYRE = [0.04, 0.04, 0.045], RIM = [0.62, 0.64, 0.67], GLASS = [0.07, 0.10, 0.13], PLATE = [0.9, 0.9, 0.88];
const m = (code, a = 0) => [code, a];
const lerp = (a, b, t) => a + (b - a) * t;

// İstasyon: [x, yarı genişlik, alt z, omuz z, kaput / bagaj z]
const STYLES = {
  sedan: {
    stations: [[-2.2, 0.72, 0.42, 0.76, 0.84], [-2.1, 0.85, 0.32, 0.86, 0.97], [-1.6, 0.915, 0.25, 0.9, 1.01], [-0.7, 0.92, 0.21, 0.9, 0.95], [0.6, 0.92, 0.21, 0.88, 0.93],
      [1.05, 0.915, 0.22, 0.85, 0.94], [1.7, 0.895, 0.25, 0.76, 0.84], [2.06, 0.84, 0.28, 0.65, 0.71], [2.2, 0.7, 0.36, 0.55, 0.59]],
    cabin: { rb: -1.78, rt: -1.02, ft: 0.12, fb: 1.08, base: 0.93, top: 1.44, wb: 0.82, wt: 0.6 }, tailZ: 0.76, noseZ: 0.6, arch: 0.33,
  },
  hatch: {
    stations: [[-2.16, 0.74, 0.42, 0.82, 0.92], [-2.08, 0.87, 0.32, 0.9, 0.98], [-1.6, 0.915, 0.25, 0.92, 0.98], [-0.7, 0.92, 0.21, 0.91, 0.96], [0.6, 0.92, 0.21, 0.89, 0.94],
      [1.1, 0.915, 0.22, 0.87, 0.96], [1.72, 0.895, 0.25, 0.79, 0.87], [2.06, 0.84, 0.28, 0.68, 0.74], [2.2, 0.7, 0.36, 0.57, 0.62]],
    cabin: { rb: -2.06, rt: -1.62, ft: 0.18, fb: 1.12, base: 0.95, top: 1.5, wb: 0.82, wt: 0.62 }, tailZ: 0.82, noseZ: 0.63, arch: 0.33,
  },
  suv: {
    stations: [[-2.18, 0.77, 0.46, 0.92, 1.0], [-2.1, 0.89, 0.38, 1.0, 1.08], [-1.6, 0.925, 0.33, 1.02, 1.08], [-0.7, 0.93, 0.31, 1.01, 1.06], [0.6, 0.93, 0.31, 1.0, 1.05],
      [1.05, 0.925, 0.32, 0.98, 1.07], [1.72, 0.91, 0.34, 0.92, 1.0], [2.08, 0.87, 0.36, 0.82, 0.88], [2.2, 0.76, 0.42, 0.7, 0.75]],
    cabin: { rb: -2.08, rt: -1.82, ft: 0.16, fb: 1.0, base: 1.05, top: 1.68, wb: 0.84, wt: 0.68 }, tailZ: 0.92, noseZ: 0.76, arch: 0.38,
  },
};
export const CAR_STYLES = Object.keys(STYLES);

// Gövde kesiti: soldan sağa 11 nokta (yuvarlak omuzlar)
const section = ([x, w, zb, zs, zt]) => {
  const half = [[w * 0.88, zb], [w * 0.985, zb + 0.13], [w, (zb + zs) / 2], [w * 0.985, zs - 0.03], [w * 0.86, zt - 0.02]];
  return [...half.map(([y, z]) => [x, y, z]), [x, 0, zt + 0.025], ...half.toReversed().map(([y, z]) => [x, -y, z])];
};

function bodyShell(b, stations) {
  const grid = stations.map(section), R = grid.length, K = grid[0].length;
  // Köşe normali: ızgaranın iki yönündeki farkların çapraz çarpımı (yumuşak yüzey)
  const normals = grid.map((row, i) => row.map((_, k) => {
    const a = grid[Math.max(0, i - 1)][k], c = grid[Math.min(R - 1, i + 1)][k], d = row[Math.max(0, k - 1)], e = row[Math.min(K - 1, k + 1)];
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [e[0] - d[0], e[1] - d[1], e[2] - d[2]];
    const n = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]].map(q => -q), len = Math.hypot(...n) || 1;
    // Uçlarda burun ve bagaj yüzeyi öne / arkaya da bakar
    const end = i === 0 ? -0.8 : i === R - 1 ? 0.8 : 0, r = [n[0] / len + end, n[1] / len, n[2] / len], l2 = Math.hypot(...r);
    return r.map(q => q / l2);
  }));
  const W = [1, 1, 1];
  for (let i = 0; i < R - 1; i++) for (let k = 0; k < K - 1; k++) {
    b.quad(grid[i][k], grid[i][k + 1], grid[i + 1][k + 1], grid[i + 1][k], W, m(MAT.paint), [normals[i][k], normals[i][k + 1], normals[i + 1][k + 1], normals[i + 1][k]]);
  }
  // Burun ve kuyruk kapakları
  for (const [row, nx] of [[grid[0], -1], [grid[R - 1], 1]]) {
    for (let k = 1; k < K - 1; k++) b.tri(row[0], row[k], row[k + 1], W, m(MAT.paint), [nx, 0, 0.1]);
  }
}

function cabin(b, c) {
  const W = [1, 1, 1];
  // Yan yüzeyde nokta: t arkadan öne (0–1), s tabandan tavana (0–1)
  const side = (t, s, sy, out = 0) => [lerp(lerp(c.rb, c.fb, t), lerp(c.rt, c.ft, t), s), sy * (lerp(c.wb, c.wt, s) + out), lerp(c.base, c.top, s)];
  for (const sy of [1, -1]) {
    const n = [0, sy * 0.93, 0.36];
    const patch = (t0, t1, s0, s1, color, uv, out) => b.quad(side(t0, s0, sy, out), side(t1, s0, sy, out), side(t1, s1, sy, out), side(t0, s1, sy, out), color, uv, n);
    patch(0, 1, 0, 1, W, m(MAT.paint), 0);
    patch(0.13, 0.47, 0.1, 0.88, GLASS, m(MAT.glass), 0.012);  // arka yan cam
    patch(0.51, 0.9, 0.1, 0.88, GLASS, m(MAT.glass), 0.012);   // ön yan cam
    patch(0.465, 0.515, 0.06, 0.9, DARK, m(MAT.fixed), 0.014);  // orta direk
  }
  const cross = (x0, w0, z0, x1, w1, z1, nx, inset, out, color, uv) => {
    const p = (s, y) => [lerp(x0, x1, s) + nx * out, y * (lerp(w0, w1, s) - inset), lerp(z0, z1, s) + out * 0.6];
    const n = [nx * 0.62, 0, 0.78], s0 = inset ? 0.07 : 0, s1 = inset ? 0.92 : 1;
    b.quad(p(s0, 1), p(s0, -1), p(s1, -1), p(s1, 1), color, uv, n);
  };
  cross(c.fb, c.wb, c.base, c.ft, c.wt, c.top, 1, 0, 0, W, m(MAT.paint));
  cross(c.fb, c.wb, c.base, c.ft, c.wt, c.top, 1, 0.06, 0.012, GLASS, m(MAT.glass));   // ön cam
  cross(c.rb, c.wb, c.base, c.rt, c.wt, c.top, -1, 0, 0, W, m(MAT.paint));
  cross(c.rb, c.wb, c.base, c.rt, c.wt, c.top, -1, 0.08, 0.012, GLASS, m(MAT.glass));  // arka cam
  // Tavan: ortası hafif bombeli
  const xm = (c.rt + c.ft) / 2, zc = c.top + 0.045, e = 0.28;
  const roof = (x, y, z, n) => ({ p: [x, y, z], n });
  const r = [[c.rt, -0.35], [xm, 0], [c.ft, 0.35]].map(([x, nx], i) => [1, 0, -1].map(sy => roof(x, sy * c.wt, sy === 0 ? (i === 1 ? zc : c.top + 0.03) : i === 1 ? c.top + 0.02 : c.top, [nx, sy * e, 1])));
  for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) {
    const q = [r[i][k], r[i][k + 1], r[i + 1][k + 1], r[i + 1][k]];
    b.quad(...q.map(x => x.p), W, m(MAT.paint), q.map(x => { const l = Math.hypot(...x.n); return x.n.map(v => v / l); }));
  }
}

function wheel(b, cx, sy, r) {
  const SEG = 16, y0 = sy * 0.7, y1 = sy * 0.938, cz = r;
  const at = (a, rad, y) => [cx + Math.cos(a) * rad, y, cz + Math.sin(a) * rad];
  for (let i = 0; i < SEG; i++) {
    const a0 = (i / SEG) * 2 * Math.PI, a1 = ((i + 1) / SEG) * 2 * Math.PI, face = [0, sy, 0];
    b.quad(at(a0, r, y0), at(a1, r, y0), at(a1, r, y1), at(a0, r, y1), TYRE, m(MAT.fixed), [[Math.cos(a0), 0, Math.sin(a0)], [Math.cos(a1), 0, Math.sin(a1)], [Math.cos(a1), 0, Math.sin(a1)], [Math.cos(a0), 0, Math.sin(a0)]]);
    b.quad(at(a0, r, y1), at(a1, r, y1), at(a1, r * 0.66, y1), at(a0, r * 0.66, y1), TYRE, m(MAT.fixed), face);
    // Jant: bir dilim dolu, bir dilim koyu
    b.tri([cx, y1 + sy * 0.004, cz], at(a0, r * 0.66, y1 + sy * 0.002), at(a1, r * 0.66, y1 + sy * 0.002), i % 3 === 2 ? DARK : RIM, m(MAT.fixed), face);
  }
  // Çamurluk boşluğu: lastiğin üstünde koyu yay
  for (let i = 0; i < 10; i++) {
    const a0 = (i / 10) * Math.PI, a1 = ((i + 1) / 10) * Math.PI, y = sy * 0.931;
    b.quad(at(a0, r * 0.95, y), at(a1, r * 0.95, y), at(a1, r * 1.2, y), at(a0, r * 1.2, y), DARK, m(MAT.fixed), [0, sy, 0]);
  }
}

// Yere düşen yumuşak gölge ve gece far ışığı (uv.y = saydamlık)
function groundEffects(b) {
  const K = [0, 0, 0], up = [0, 0, 1], z = 0.05;
  const inner = [[2.0, 0.78], [-2.0, 0.78], [-2.0, -0.78], [2.0, -0.78]], outer = [[2.6, 1.35], [-2.6, 1.35], [-2.6, -1.35], [2.6, -1.35]];
  const p = ([x, y]) => [x, y, z], full = m(MAT.shadow, 0.6), none = m(MAT.shadow, 0);
  b.quad(...inner.map(p), K, full, up);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; b.quad(p(inner[i]), p(inner[j]), p(outer[j]), p(outer[i]), K, [full, full, none, none], up); }
  const beam = [1, 0.93, 0.74];
  for (const sy of [1, -1]) {
    const at = (x, y, a) => [[x, y, 0.07], m(MAT.beam, a)];
    const q = [at(2.25, sy * 0.68, 0.42), at(2.25, sy * 0.3, 0.42), at(12.5, sy * 0.1 - sy * 0.5, 0), at(12.5, sy * 2.6, 0)];
    b.quad(...q.map(x => x[0]), beam, q.map(x => x[1]), up);
  }
}

export function carMesh(style = 'sedan') {
  const s = STYLES[style] ?? STYLES.sedan, b = meshBuilder(), c = s.cabin;
  bodyShell(b, s.stations);
  cabin(b, c);
  for (const x of [-1.36, 1.38]) for (const sy of [1, -1]) wheel(b, x, sy, s.arch);
  const nz = s.noseZ, tz = s.tailZ, zb = s.stations[4][2];
  b.box(2.08, 2.215, -0.42, 0.42, nz - 0.2, nz - 0.06, DARK, m(MAT.fixed));             // ızgara
  b.box(2.0, 2.19, -0.7, 0.7, nz - 0.33, nz - 0.25, DARK, m(MAT.fixed));                 // ön tampon alt
  b.box(-2.19, -2.0, -0.72, 0.72, tz - 0.42, tz - 0.32, DARK, m(MAT.fixed));             // arka tampon alt
  b.box(2.2, 2.222, -0.24, 0.24, nz - 0.18, nz - 0.08, PLATE, m(MAT.fixed));
  b.box(-2.215, -2.18, -0.25, 0.25, tz - 0.16, tz - 0.05, PLATE, m(MAT.fixed));
  b.box(c.rt - 0.1, c.rt + 0.02, -0.16, 0.16, c.top - 0.04, c.top + 0.012, [0.35, 0.03, 0.03], m(MAT.tail)); // üçüncü stop
  for (const sy of [1, -1]) {
    const y = (a, d) => (sy > 0 ? [a, d] : [-d, -a]), blink = m(sy > 0 ? MAT.left : MAT.right);
    b.box(1.96, 2.135, ...y(0.46, 0.76), nz - 0.01, nz + 0.1, [0.86, 0.9, 0.94], m(MAT.head));
    b.box(1.82, 2.12, ...y(0.74, 0.915), nz + 0.01, nz + 0.14, [0.45, 0.28, 0.08], blink);
    b.box(-2.17, -2.02, ...y(0.46, 0.76), tz, tz + 0.12, [0.42, 0.03, 0.03], m(MAT.tail));
    b.box(-2.18, -1.92, ...y(0.74, 0.925), tz + 0.02, tz + 0.16, [0.42, 0.22, 0.06], blink);
    b.box(0.7, 0.86, ...y(0.86, 1.06), c.base - 0.02, c.base + 0.11, [1, 1, 1], m(MAT.paint)); // ayna
    // Kapı çizgileri, kapı kolları, marşpiyel
    const yy = sy * 0.934, line = (x0, x1, z0, z1, color) => b.quad([x0, yy, z0], [x1, yy, z0], [x1, yy, z1], [x0, yy, z1], color, m(MAT.fixed), [0, sy, 0]);
    line(-0.33, -0.31, zb + 0.16, c.base - 0.1, DARK); line(0.72, 0.74, zb + 0.16, c.base - 0.12, DARK);
    line(-0.2, -0.04, c.base - 0.2, c.base - 0.17, RIM); line(-1.0, -0.84, c.base - 0.2, c.base - 0.17, RIM);
    line(-0.95, 0.95, zb + 0.02, zb + 0.1, DARK);
  }
  groundEffects(b);
  return b.mesh();
}

// Boya dağılımı: çoğu beyaz / gri / siyah, azı renkli. Araç kimliğine göre sabittir (yalnız görünüm).
const PAINTS = [[[238, 239, 240], 32], [[176, 181, 186], 16], [[104, 110, 117], 15], [[30, 32, 36], 13], [[32, 62, 116], 8], [[158, 28, 32], 7], [[92, 110, 126], 4], [[196, 188, 172], 3], [[212, 106, 34], 2]];
const PAINT_TOTAL = PAINTS.reduce((s, [, w]) => s + w, 0);
export function carLook(id) {
  const h = hashString(`arac${id}`);
  let r = h % PAINT_TOTAL, paint = PAINTS[0][0];
  for (const [rgb, w] of PAINTS) { if (r < w) { paint = rgb; break; } r -= w; }
  const k = (h >>> 9) % 10;
  return { paint, style: k < 5 ? 'sedan' : k < 8 ? 'hatch' : 'suv' };
}
