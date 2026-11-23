// Bina alanı × kat sayısına dayalı düğüm talep ağırlıkları:  w_i = w_0 + Σ Alan(b) × Kat(b)
// toplam, düğüme `radiusM` (75 m) içinde kalan binalar üzerinden alınır.
//
// Kat sayısı yalnız OSM'de açıkça varsa kullanılır; yoksa (yapay zekâ binaları dahil) mahalle medyanı
// uygulanır. `floorsMode: 'one'` tüm binalarda kat = 1 alan duyarlılık analizidir.
import { makeProjection, ringAreaCentroid } from './geo.js';

function polygonParts(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function buildingRecords(buildings, graph) {
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
  const records = [];
  for (const f of buildings || []) {
    const props = f.properties || {};
    if (props.type && props.type !== 'building') continue;
    let area = 0, weightedX = 0, weightedY = 0;
    for (const rings of polygonParts(f.geometry)) {
      if (!rings?.length || !rings[0]?.length) continue;
      const outer = ringAreaCentroid(rings[0].map((c) => proj.toXY(c[0], c[1])));
      if (!(outer.area > 0)) continue;
      let partArea = outer.area, px = outer.area * outer.cx, py = outer.area * outer.cy;
      for (let h = 1; h < rings.length; h++) {
        if (!rings[h]?.length) continue;
        const hole = ringAreaCentroid(rings[h].map((c) => proj.toXY(c[0], c[1])));
        if (hole.area > 0) { partArea -= hole.area; px -= hole.area * hole.cx; py -= hole.area * hole.cy; }
      }
      if (partArea > 0) { area += partArea; weightedX += px; weightedY += py; }
    }
    if (area <= 0) continue;
    const cx = weightedX / area, cy = weightedY / area;
    const floors = Number(props.floors);
    // OSM kat etiketi ya da düzenleyicide elle girilen kat sayısı; diğerleri mahalle medyanını alır
    const trusted = props.source === 'osm' || props.geometry_source === 'overpass' || props.floors_source === 'manual';
    const osmFloors = trusted && Number.isFinite(floors) && floors > 0 ? floors : null;
    records.push({ id: f.id, area, x: cx, y: cy, osmFloors });
  }
  return records;
}

export function nodeWeights(graph, buildings, options = {}) {
  const { radiusM = 75, baseWeight = 1, floorsMode = 'median', onlyNodes = null } = options;
  const records = buildingRecords(buildings, graph);
  const medianFloors = floorsMode === 'one' ? 1 : (median(records.filter((r) => r.osmFloors).map((r) => r.osmFloors)) ?? 1);
  const cell = radiusM, grid = new Map();
  graph.nodes.forEach((n, i) => {
    const k = `${Math.floor(n.x / cell)},${Math.floor(n.y / cell)}`;
    if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
  });
  const weights = new Float64Array(graph.nodes.length).fill(baseWeight);
  let covered = 0, coveredFloorArea = 0, totalFloorArea = 0;
  for (const b of records) {
    const floors = floorsMode === 'one' ? 1 : (b.osmFloors ?? medianFloors);
    const floorArea = b.area * floors;
    totalFloorArea += floorArea;
    const gx = Math.floor(b.x / cell), gy = Math.floor(b.y / cell);
    let hit = false;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const i of grid.get(`${gx + dx},${gy + dy}`) || []) {
        const n = graph.nodes[i];
        if (Math.hypot(n.x - b.x, n.y - b.y) <= radiusM) { weights[i] += floorArea; hit = true; }
      }
    }
    if (hit) { covered++; coveredFloorArea += floorArea; }
  }
  if (onlyNodes) for (let i = 0; i < weights.length; i++) if (!onlyNodes.has(i)) weights[i] = 0;
  return {
    weights, medianFloors, floorsMode, radiusM, baseWeight,
    buildings: records.length, buildingsWithinRadius: covered,
    buildingCoverage: records.length ? covered / records.length : 0,
    floorAreaCoverage: totalFloorArea ? coveredFloorArea / totalFloorArea : 0,
  };
}

// Kapının (sınırda kesilen yol) göreli trafik çekimi: yol sınıfı × şerit sayısı (kapasite vekili).
// Değerler varsayımdır; mutlak sayım verisi yokken ana arterlerin yerel sokaklardan çok daha fazla
// dış trafik taşıdığını yansıtır.
const GATEWAY_CLASS_FACTOR = {
  motorway: 8, motorway_link: 3, trunk: 8, trunk_link: 3, primary: 5, primary_link: 2,
  secondary: 3, secondary_link: 1.5, tertiary: 2, tertiary_link: 1, unclassified: 1, residential: 1,
  street: 1, living_street: 0.5, service: 0.3,
};
export const DEFAULT_EXTERNAL_SHARE = 0.5;

// Yolculuk üretimi (üretim P, çekim A):
//  - Bina düğümleri: P = A = bina ağırlığı (alan × kat)
//  - Giriş kapısı: yalnız P, çıkış kapısı: yalnız A; kapıların toplam payı `externalShare`.
// Böylece iç (bina→bina), gelen (kapı→bina), giden (bina→kapı) ve transit (kapı→kapı) yolculuklar oluşur.
// Hedef, kaynaktan ağ üzerinde ulaşılabilir düğümler arasından seçilir (ulaşılamayan çift üretilmez).
export function odWeights(graph, weights, { externalShare = DEFAULT_EXTERNAL_SHARE } = {}) {
  const n = graph.nodes.length, P = new Float64Array(n), A = new Float64Array(n);
  let internal = 0, gw = 0;
  graph.nodes.forEach((node, i) => {
    if (node.gateway) gw += (GATEWAY_CLASS_FACTOR[node.gateway.highway] ?? 1) * Math.max(1, node.gateway.lanes ?? 1);
    else internal += weights[i];
  });
  const share = gw > 0 && internal > 0 ? Math.min(Math.max(externalShare, 0), 0.95) : gw > 0 ? 1 : 0;
  const scale = share > 0 ? (internal * share / (1 - share || 1)) / gw : 0;
  graph.nodes.forEach((node, i) => {
    if (node.gateway) {
      const w = (share >= 1 ? 1 : scale) * (GATEWAY_CLASS_FACTOR[node.gateway.highway] ?? 1) * Math.max(1, node.gateway.lanes ?? 1);
      if (node.gateway.entry) P[i] = w;
      if (node.gateway.exit) A[i] = w;
    } else { P[i] = weights[i]; A[i] = weights[i]; }
  });
  return { production: P, attraction: A, externalShare: share, gateways: graph.nodes.filter((x) => x.gateway).length };
}

// Kaynak/hedef örnekleyici: sample(u1, u2) -> [kaynak, hedef] ya da null (ulaşılabilir hedef yoksa).
// Kaynak başına ulaşılabilir küme ve kümülatif çekim bir kez hesaplanıp önbelleğe alınır.
export function makeOdSampler(graph, weights, options = {}) {
  const { production, attraction, externalShare } = odWeights(graph, weights, options);
  const pickOrigin = makeSampler(production);
  const n = graph.nodes.length, cache = new Map();
  const destCum = (o) => {
    if (cache.has(o)) return cache.get(o);
    const seen = new Uint8Array(n), stack = [o]; seen[o] = 1;
    while (stack.length) { const u = stack.pop(); for (const ei of graph.out[u]) { const v = graph.edges[ei].to; if (!seen[v]) { seen[v] = 1; stack.push(v); } } }
    const cum = new Float64Array(n); let total = 0;
    for (let i = 0; i < n; i++) { if (seen[i] && i !== o) total += attraction[i]; cum[i] = total; }
    const entry = { cum, total }; cache.set(o, entry); return entry;
  };
  const sample = (u1, u2) => {
    const o = pickOrigin(u1), { cum, total } = destCum(o);
    if (!(total > 0)) return null;
    const target = u2 * total;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > target) hi = mid; else lo = mid + 1; }
    return [o, lo];
  };
  return { sample, externalShare };
}

// Ağırlıklarla orantılı düğüm seçimi (kümülatif toplam + ikili arama).
export function makeSampler(weights) {
  const cum = new Float64Array(weights.length);
  let total = 0;
  for (let i = 0; i < weights.length; i++) { total += weights[i]; cum[i] = total; }
  if (!(total > 0)) throw new Error('Talep ağırlıklarının toplamı sıfır');
  return (u) => {
    const target = u * total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > target) hi = mid; else lo = mid + 1; }
    return lo;
  };
}
