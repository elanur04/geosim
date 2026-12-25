// 3B şehir ağı: bütün binaların duvarı, çatısı ve balkonu tek üçgen ağda toplanır (tek çizim çağrısı). Taban, yükseklik
// ve kat sayısı veriden gelir; cephe rengi, pencere, balkon ve çatı biçimi TEMSİLİDİR (houses3d.js'teki kurallar).
// uv anlamı (CityLayer okur): u ≥ 0 → cephe; u bay (pencere aralığı) numarası, v kat numarası. u = −1 düz duvar,
// u = −3 düz çatı, u ≤ −10 kiremit çatı (−10 − yatay metre, v = eğim boyunca metre).
import { earcut } from '@math.gl/polygon';
import { concatParts, meshBuilder } from './meshBuilder.js';
import { FLOOR_M, PITCHED_MAX_AREA_M2, PITCHED_MAX_FLOORS, PITCHED_MIN_RECT, facadeColor, flatRoofColor, hashString, hipRoofFaces, minRotatedRect, ringArea, tileColor } from './houses3d.js';

const R = 6371008.8 * Math.PI / 180;
const BAY_M = 3.1, PARAPET_M = 0.55, BLANK = [-1, 0];
export const LOW_M = 0.5; // takip edilen aracın çevresinde bina bu yüksekliğe iner

const unit = rgb => [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
const polygons = g => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);
const open = ring => (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring);
const signed = pts => { let a = 0; for (let i = 0, n = pts.length; i < n; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n]; a += x0 * y1 - x1 * y0; } return a / 2; };

export function cityProjector([lon0, lat0]) {
  const kx = R * Math.cos(lat0 * Math.PI / 180);
  return ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * R];
}

// Tek binanın parçaları. h: çizilen yükseklik (m), scale: yükseklik ölçeği (kat yüksekliğini de ölçekler)
export function buildingPart(rings, h, scale, id) {
  const b = meshBuilder(), floorH = FLOOR_M * scale, floors = Math.max(1, Math.round(h / floorH)), hash = hashString(String(id));
  const wall = unit(facadeColor(id, floors)), outer = rings[0], area = ringArea(outer);
  const rect = rings.length === 1 ? minRotatedRect(outer) : null;
  const lowered = h < 1, tiled = rect && floors <= PITCHED_MAX_FLOORS && area <= PITCHED_MAX_AREA_M2 && area / Math.max(rect.area, 1e-9) >= PITCHED_MIN_RECT;
  const pitched = tiled && !lowered; // alçaltılan binanın çatısı düz çizilir; eğimli çatı arkasındaki aracı örterdi
  const top = pitched || lowered ? h : h + PARAPET_M * Math.min(1, scale + 0.2);
  let longest = null;
  rings.forEach((ring, ri) => {
    const ccw = signed(ring) > 0, pts = ccw === (ri === 0) ? ring : [...ring].reverse(); // dış halka saat yönü tersine
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length], len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.05) continue;
      const n = [(y1 - y0) / len, -(x1 - x0) / len, 0], bays = h < 1 ? 0 : Math.round(len / BAY_M), u0 = ((hash % 61) + i * 7) * 13;
      if (bays < 1) b.quad([x0, y0, 0], [x1, y1, 0], [x1, y1, top], [x0, y0, top], wall, BLANK, n);
      else {
        const v1 = h / floorH;
        b.quad([x0, y0, 0], [x1, y1, 0], [x1, y1, h], [x0, y0, h], wall, [[u0, 0], [u0 + bays, 0], [u0 + bays, v1], [u0, v1]], n);
        if (top > h) b.quad([x0, y0, h], [x1, y1, h], [x1, y1, top], [x0, y0, top], wall, BLANK, n);
      }
      if (ri === 0 && (!longest || len > longest.len)) longest = { x0, y0, dx: (x1 - x0) / len, dy: (y1 - y0) / len, n, len, bays };
    }
  });
  if (pitched) {
    const tile = unit(tileColor(hash >>> 3));
    for (const face of hipRoofFaces(rect, h)) {
      const [a, q] = face, L = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1, ux = (q[0] - a[0]) / L, uy = (q[1] - a[1]) / L;
      const uv = face.map(([x, y, z]) => { const along = (x - a[0]) * ux + (y - a[1]) * uy, off = Math.hypot(x - a[0] - along * ux, y - a[1] - along * uy); return [-10 - along - 40, Math.hypot(off, z - a[2])]; });
      let nrm = null;
      const [p0, p1, p2] = face, u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], w = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const l = Math.hypot(...nrm) * (nrm[2] < 0 ? -1 : 1) || 1; nrm = nrm.map(x => x / l);
      if (face.length === 4) b.quad(...face, tile, uv, nrm); else b.tri(...face, tile, uv, nrm);
    }
  } else {
    const flat = rings.flat().flat(), holes = []; let k = 0;
    for (let i = 0; i < rings.length - 1; i++) { k += rings[i].length; holes.push(k); }
    const pts = rings.flat(), cap = unit(lowered && tiled ? tileColor(hash >>> 3) : flatRoofColor(hash >>> 5));
    const idx = earcut(flat, holes.length ? holes : undefined, 2);
    for (let i = 0; i < idx.length; i += 3) b.tri(...[0, 1, 2].map(j => [...pts[idx[i + j]], h]), cap, [-3, 0], [0, 0, 1]);
    // Merdiven kulesi (4 kat ve üstü): düz çatının üstünde küçük kutu
    if (rect && floors >= 4 && area > 90) b.box(rect.cx - 1.6, rect.cx + 1.6, rect.cy - 1.3, rect.cy + 1.3, h, h + 2.3 * scale, wall.map(x => x * 0.92), BLANK);
  }
  // Balkon: orta katlı binanın en uzun cephesinde, her ikinci pencere aralığında
  if (longest && floors >= 4 && floors <= 9 && longest.bays >= 3 && area > 90) {
    const { x0, y0, dx, dy, n, len, bays } = longest, step = len / bays, slab = wall.map(x => Math.min(1, x * 1.06)), D = 1.15;
    for (let f = 1; f < floors; f++) for (let k = hash % 2; k < bays; k += 2) {
      const s0 = k * step + 0.35, s1 = (k + 1) * step - 0.35, z0 = f * floorH - 0.12, z1 = z0 + 0.95 * scale + 0.12;
      if (z1 > h) continue;
      const p = (s, d, z) => [x0 + dx * s + n[0] * d, y0 + dy * s + n[1] * d, z];
      b.quad(p(s0, D, z0), p(s1, D, z0), p(s1, D, z1), p(s0, D, z1), slab, BLANK, n);
      b.quad(p(s0, 0, z0), p(s0, D, z0), p(s0, D, z1), p(s0, 0, z1), slab, BLANK, [-dx, -dy, 0]);
      b.quad(p(s1, D, z0), p(s1, 0, z0), p(s1, 0, z1), p(s1, D, z1), slab, BLANK, [dx, dy, 0]);
      b.quad(p(s0, 0, z0), p(s1, 0, z0), p(s1, D, z0), p(s0, D, z0), slab, BLANK, [0, 0, -1]);
      b.quad(p(s0, D, z0 + 0.12), p(s1, D, z0 + 0.12), p(s1, 0, z0 + 0.12), p(s0, 0, z0 + 0.12), slab, BLANK, [0, 0, 1]);
    }
  }
  return b.arrays();
}

// Bina listesi → bina başına hazır parça; aynı bina yeniden üretilmez (cache: Map kimlik → parça)
export function cityParts(features, origin, heightOf, scale = 1) {
  const xy = cityProjector(origin), parts = [];
  for (const f of features) {
    const h = heightOf(f);
    polygons(f.geometry).forEach((poly, k) => {
      const rings = poly.map(r => open(r).map(xy)).filter(r => r.length >= 3);
      if (!rings.length || ringArea(rings[0]) < 8) return;
      const id = `${f.id ?? f.properties?.osm_id ?? JSON.stringify(poly[0][0])}${k || ''}`;
      let cx = 0, cy = 0;
      for (const [x, y] of rings[0]) { cx += x / rings[0].length; cy += y / rings[0].length; }
      parts.push({ centre: [cx, cy], full: buildingPart(rings, h, scale, id), low: null, rings, id });
    });
  }
  return parts;
}

// Parçalar kare karolara bölünür: takip sırasında bütün şehir değil, yalnız aracın çevresindeki karolar yeniden kurulur
export const CITY_TILE_M = 250;
export function cityTiles(parts, size = CITY_TILE_M) {
  const tiles = new Map();
  for (const p of parts) {
    const key = `${Math.floor(p.centre[0] / size)}_${Math.floor(p.centre[1] / size)}`;
    if (!tiles.has(key)) tiles.set(key, { key, parts: [], sig: null, mesh: null });
    tiles.get(key).parts.push(p);
  }
  return [...tiles.values()];
}

// focus: [x, y] (m) verilirse çevresindeki binalar alçaltılır (takip edilen araç görünür kalsın). Karo değişmediyse aynı ağ döner.
export function cityTileMesh(tile, focus = null, radius = 60) {
  const low = p => !!focus && Math.hypot(p.centre[0] - focus[0], p.centre[1] - focus[1]) < radius;
  const sig = tile.parts.map((p, i) => (low(p) ? i : '')).join(',');
  if (tile.sig !== sig) {
    tile.sig = sig;
    tile.mesh = concatParts(tile.parts.map(p => (low(p) ? (p.low ??= buildingPart(p.rings, LOW_M, 1, p.id)) : p.full)));
  }
  return tile.mesh;
}
