// Küçük alan seçilince yollar sınırda kesilir ve sokakları bağlayan kavşaklar dışarıda kalır. Keşifsel simülasyonda
// alanın çevresinden, sokaklar birbirine bağlanana kadar (en fazla 400 m) bağlantı yolu eklenir.
// Binalar (talep) yalnız seçili alandan gelir. Bilimsel deneyde kullanılmaz: orada sınır aynen uygulanır.
import { buildRoadGraph } from '../simulation/roadGraph.js';
import { GRAPH_DEFAULTS } from '../simulation/simController.js';
import { makeProjection } from '../simulation/geo.js';
import { clipCollectionToArea, pointInRing, rectangleRing, ringBounds } from './geometry.js';

export const CONTEXT_MARGINS_M = Object.freeze([0, 75, 150, 250, 400]);
const TARGET_SHARE = 0.95, MIN_GAIN = 0.05, STRAY_M = 15;

// Alanın sınır kutusunu her yönde m metre genişletir
export function expandRing(ring, m) {
  const b = ringBounds(ring), dLat = m / 111320, dLon = m / (111320 * Math.cos(((b.north + b.south) / 2) * Math.PI / 180));
  return rectangleRing([b.west - dLon, b.north + dLat], [b.east + dLon, b.south - dLat]);
}

// Yolların yönsüz bileşenleri ve alan içindeki uzunlukları. main: alan içinde en uzun yolu taşıyan bileşen.
function components(roads, ring) {
  const g = buildRoadGraph(roads, { boundary: null, pruneToMainComponent: false, snapToleranceM: GRAPH_DEFAULTS.snapToleranceM });
  const parent = Int32Array.from(g.nodes, (_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const e of g.edges) parent[find(e.from)] = find(e.to);
  const proj = makeProjection(g.origin.lon0, g.origin.lat0), inside = new Map(), ways = new Map(), seen = new Set();
  let total = 0;
  for (const e of g.edges) {
    // Çift yönlü yolun iki kenarı bir kez sayılır
    const key = `${e.wayId}|${Math.min(e.from, e.to)}|${Math.max(e.from, e.to)}|${e.length.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const c = find(e.from), way = ways.get(e.wayId) ?? { length: 0, inside: 0, comps: new Set() };
    let len = 0;
    for (let i = 0; i + 1 < e.pts.length; i++) {
      const [a, b] = [e.pts[i], e.pts[i + 1]];
      if (pointInRing(proj.toLonLat((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), ring)) len += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    way.length += e.length; way.inside += len; way.comps.add(c);
    ways.set(e.wayId, way);
    inside.set(c, (inside.get(c) ?? 0) + len);
    total += len;
  }
  let main = null;
  for (const [c, len] of inside) if (main === null || len > inside.get(main)) main = c;
  return { share: total ? inside.get(main) / total : 0, main, ways };
}

// Alan içindeki yol uzunluğunun, birbirine bağlı en büyük parçada kalan payı (0–1)
export const connectedShare = (roads, ring) => components(roads, ring).share;

export function connectedAreaRoads(roads, ring, { context = true } = {}) {
  const results = [];
  for (const marginM of context ? CONTEXT_MARGINS_M : [0]) {
    const simRing = marginM ? expandRing(ring, marginM) : ring;
    const clipped = clipCollectionToArea(roads, simRing), comp = components(clipped.roads, ring);
    results.push({ marginM, simRing, roads: clipped.roads, clippedRoads: clipped.clippedRoads, ...comp });
    if (comp.share >= TARGET_SHARE) break;
  }
  const base = results[0], best = results.reduce((a, b) => (b.share > a.share + 0.01 ? b : a));
  const pick = best.share - base.share >= MIN_GAIN ? best : base;
  // Ağa bağlanmayan çevre yolları ve sınırda kalan kısa kırıntılar alınmaz; alan içindeki asıl yollar hep kalır
  const kept = pick.roads.filter(r => {
    const w = pick.ways.get(String(r.id));
    if (!w) return pick.marginM === 0; // sürülemeyen/çözümlenemeyen yol: yalnız kullanıcı alanında gösterim için
    if (w.comps.has(pick.main)) return true;
    return w.inside > STRAY_M;
  });
  return { roads: kept.length >= 2 ? kept : pick.roads, simRing: pick.simRing, marginM: pick.marginM, clippedRoads: pick.clippedRoads, share: pick.share, baseShare: base.share };
}
