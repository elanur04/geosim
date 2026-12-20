// Seçili çalışma alanı için geometri yardımcıları (saf JS; testlerde doğrudan kullanılabilir).
// Koordinatlar [boylam, enlem]; mahalle ölçeğinde yerel düzlem yaklaşımı yeterlidir.

const M_PER_DEG_LAT = 111320;

export function localProjector(lat0) {
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  return ([lon, lat]) => [lon * kx, lat * M_PER_DEG_LAT];
}

export function rectangleRing(a, b) {
  const [w, e] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [s, n] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return [[w, n], [e, n], [e, s], [w, s], [w, n]];
}

// Analiz kutusunun (1280 px) kenarı en az km kilometre olacak yakınlaştırma düzeyi. Backend 0,1 hassasiyetle yuvarlar;
// aşağı yuvarlanır ki kutu istenen boyuttan küçük kalmasın (enleme göre ~%0–7 büyük olabilir).
export function zoomForKm(lat, km) {
  const z = Math.log2((40075017 * Math.cos((lat * Math.PI) / 180) * 1280) / (512 * km * 1000));
  return Math.floor(z * 10) / 10;
}

// Merkezi (boylam, enlem) olan, kenarı km kilometre olan kare halka
export function squareRingKm([lon, lat], km) {
  const dLat = (km * 500) / M_PER_DEG_LAT, dLon = (km * 500) / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return rectangleRing([lon - dLon, lat + dLat], [lon + dLon, lat - dLat]);
}

export function closeRing(points) {
  if (points.length < 3) return null;
  const first = points[0], last = points[points.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? points : [...points, first];
}

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[i + 1], f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-18) {
    const n = Math.max(ring.length - 1, 1);
    return [ring.slice(0, n).reduce((s, p) => s + p[0], 0) / n, ring.slice(0, n).reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

function outerRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates[0]];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map(p => p[0]);
  return [];
}

// Bina taban alanı (m²); delikler düşülür.
export function footprintArea(geometry) {
  const polys = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  let total = 0;
  for (const rings of polys) {
    rings.forEach((ring, i) => {
      if (!ring?.length) return;
      const proj = localProjector(ring[0][1]);
      const pts = ring.map(proj);
      let a = 0;
      for (let k = 0; k < pts.length - 1; k++) a += pts[k][0] * pts[k + 1][1] - pts[k + 1][0] * pts[k][1];
      total += (i === 0 ? 1 : -1) * Math.abs(a / 2);
    });
  }
  return Math.max(total, 0);
}

export function featureCentroid(feature) {
  const rings = outerRings(feature.geometry);
  if (rings.length) return ringCentroid(rings[0]);
  const pts = [];
  const visit = c => (typeof c[0] === 'number' ? pts.push(c) : c.forEach(visit));
  if (feature.geometry) visit(feature.geometry.coordinates);
  if (!pts.length) return null;
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

function segmentIntersection(p, q, a, b) {
  const r = [q[0] - p[0], q[1] - p[1]], s = [b[0] - a[0], b[1] - a[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-20) return null;
  const t = ((a[0] - p[0]) * s[1] - (a[1] - p[1]) * s[0]) / den;
  const u = ((a[0] - p[0]) * r[1] - (a[1] - p[1]) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

// Segmentin sınır poligonuyla tüm kesişim parametrelerini (0..1) sıralı ve benzersiz döndürür.
function segmentBoundaryTs(p, q, ring) {
  const ts = [0, 1];
  for (let i = 0; i < ring.length - 1; i++) {
    const t = segmentIntersection(p, q, ring[i], ring[i + 1]);
    if (t !== null) ts.push(t);
  }
  ts.sort((a, b) => a - b);
  const uniq = [ts[0]];
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - uniq[uniq.length - 1] > 1e-9) uniq.push(ts[i]);
  }
  if (uniq[uniq.length - 1] < 1) uniq.push(1);
  return uniq;
}

// Çizgiyi alan poligonuyla kırpar. Alan içindeki parçalar döner; sınırda yeni uç noktaları üretilir.
// İki ucu dışarıda olan geçişler ve içbükey poligonlarda çoklu giriş/çıkışlar da korunur.
// ids verilirse (OSM düğüm kimlikleri) korunur, sınır noktalarına benzersiz kimlik atanır.
export function clipLine(coords, ring, ids = null, tag = 'clip') {
  if (!coords || coords.length < 2) return [];
  const pieces = [];
  let cur = null, curIds = null, k = 0;
  const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const samePt = (a, b) => a && b && Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12;
  const flush = () => {
    if (cur && cur.length >= 2) pieces.push({ coords: cur, ids: curIds });
    cur = null; curIds = null;
  };

  for (let i = 0; i < coords.length - 1; i++) {
    const p = coords[i], q = coords[i + 1];
    const ts = segmentBoundaryTs(p, q, ring);
    for (let s = 0; s < ts.length - 1; s++) {
      const ta = ts[s], tb = ts[s + 1];
      if (tb - ta <= 1e-9) continue;
      const mid = lerp(p, q, (ta + tb) / 2);
      if (!pointInRing(mid, ring)) {
        flush();
        continue;
      }
      const startPt = ta <= 1e-9 ? p : lerp(p, q, ta);
      const startId = ta <= 1e-9 ? (ids ? ids[i] : null) : `${tag}_${k++}`;
      const endPt = tb >= 1 - 1e-9 ? q : lerp(p, q, tb);
      const endId = tb >= 1 - 1e-9 ? (ids ? ids[i + 1] : null) : `${tag}_${k++}`;

      if (!cur) {
        cur = [startPt];
        curIds = [startId];
      } else if (!samePt(cur[cur.length - 1], startPt)) {
        cur.push(startPt);
        curIds.push(startId);
      }
      if (!samePt(cur[cur.length - 1], endPt)) {
        cur.push(endPt);
        curIds.push(endId);
      }
      if (tb < 1 - 1e-9) flush();
    }
  }
  flush();
  return pieces.filter(p => p.coords.length >= 2).map(p => ({ coords: p.coords, ids: ids ? p.ids : null }));
}

// Seçili alanın bina/yol kopyası: binalar ağırlık merkezine göre seçilir, yollar sınırda kırpılır.
export function clipCollectionToArea(features, ring) {
  const buildings = [], roads = [];
  let clippedRoads = 0;
  for (const f of features) {
    const type = f.properties?.type;
    if (type === 'building') {
      const c = featureCentroid(f);
      if (c && pointInRing(c, ring)) buildings.push(f);
    } else if (type === 'road' && f.geometry) {
      const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates]
        : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
      parts.forEach((coords, partIdx) => {
        const ids = parts.length === 1 && Array.isArray(f.properties.osm_nodes) && f.properties.osm_nodes.length === coords.length
          ? f.properties.osm_nodes : null;
        const pieces = clipLine(coords, ring, ids, `clip_${f.id}_${partIdx}`);
        // Sınır noktaları yeni dizilerdir; uçlar özgün köşelerse yol kırpılmamıştır
        const whole = pieces.length === 1 && pieces[0].coords[0] === coords[0] && pieces[0].coords.at(-1) === coords.at(-1);
        if (!whole && pieces.length) clippedRoads++;
        pieces.forEach((piece, i) => {
          const id = whole && parts.length === 1 ? f.id : `${f.id}~${partIdx}.${i}`;
          roads.push({ ...f, id, geometry: { type: 'LineString', coordinates: piece.coords },
            properties: { ...f.properties, source_way: f.id, osm_nodes: piece.ids ?? undefined } });
        });
      });
    }
  }
  return { buildings, roads, clippedRoads };
}

export function ringBounds(ring) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  return { west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) };
}

export function ringAreaKm2(ring) {
  return footprintArea({ type: 'Polygon', coordinates: [ring] }) / 1e6;
}

// Poligon geçerliliği: kapalı halka, en az 3 farklı köşe, pozitif alan, kendi kendini kesmeme.
export function polygonIssues(geometry) {
  const issues = [];
  const polys = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : null;
  if (!polys || !polys.length) return ['geometri yok'];
  for (const rings of polys) {
    if (!rings?.length) { issues.push('halka yok'); continue; }
    let outerArea = 0;
    rings.forEach((ring, ringIdx) => {
      if (!ring || ring.length < 4) { issues.push('üçten az köşe'); return; }
      const a = ring[0], b = ring[ring.length - 1];
      if (a[0] !== b[0] || a[1] !== b[1]) issues.push('halka kapalı değil');
      const uniquePts = new Set(ring.slice(0, -1).map(p => `${p[0]},${p[1]}`));
      if (uniquePts.size < 3) { issues.push('üçten az farklı köşe'); return; }
      const proj = localProjector(ring[0][1]);
      const pts = ring.map(proj);
      let area2 = 0;
      for (let k = 0; k < pts.length - 1; k++) area2 += pts[k][0] * pts[k + 1][1] - pts[k + 1][0] * pts[k][1];
      const ringArea = Math.abs(area2 / 2);
      if (ringIdx === 0) outerArea = ringArea;
      if (!(ringArea > 1e-4)) issues.push('alan sıfır');
      const n = ring.length - 1;
      let crossing = false;
      for (let i = 0; i < n && !crossing; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          if (segmentIntersection(ring[i], ring[i + 1], ring[j], ring[j + 1]) !== null) { crossing = true; break; }
        }
      }
      if (crossing) issues.push('kendini kesen kenar');
    });
    if (rings.length > 1 && outerArea > 0 && footprintArea({ type: 'Polygon', coordinates: rings }) <= 1e-4) {
      issues.push('delik alanı dış halkayı aşıyor');
    }
  }
  return [...new Set(issues)];
}

export function lineLengthM(coords) {
  if (!coords?.length) return 0;
  const proj = localProjector(coords[0][1]);
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const [x0, y0] = proj(coords[i - 1]), [x1, y1] = proj(coords[i]);
    total += Math.hypot(x1 - x0, y1 - y0);
  }
  return total;
}

// Serbest el çizgisini sadeleştirir (Douglas–Peucker, tolerans metre). Uç noktalar korunur.
export function simplifyLine(coords, toleranceM = 1.5) {
  if (coords.length < 3) return coords.slice();
  const project = localProjector(coords[0][1]);
  const xy = coords.map(project), keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = xy[i], [bx, by] = xy[j], dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let worst = -1, worstD = toleranceM;
    for (let k = i + 1; k < j; k++) {
      const t = len2 ? Math.max(0, Math.min(1, ((xy[k][0] - ax) * dx + (xy[k][1] - ay) * dy) / len2)) : 0;
      const d = Math.hypot(xy[k][0] - (ax + t * dx), xy[k][1] - (ay + t * dy));
      if (d > worstD) { worst = k; worstD = d; }
    }
    if (worst > 0) { keep[worst] = 1; stack.push([i, worst], [worst, j]); }
  }
  return coords.filter((_, k) => keep[k]);
}
