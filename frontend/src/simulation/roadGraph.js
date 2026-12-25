// GeoJSON yol çizgilerinden yönlü topolojik yol grafı (düğüm/kenar) üretir.
//
// Bağlantı kuralları:
//  - OSM düğüm kimliği (osm_nodes) olan yollar yalnız ortak OSM düğümünden bağlanır.
//    Düğümü paylaşmayan kesişimler (köprü/alt geçit) bağlanmaz.
//  - Kimliği olmayan yollar (çizilmiş/MVT) için kesişim ve T-bağlantıları geometrik olarak
//    bulunur; köprü, tünel ve farklı layer değerleri birbirine bağlanmaz.
//  - Graf düğümleri kavşaklar ve çıkmaz uçlardır; iki kavşak arası yol bir kenardır.
import { makeProjection, polylineLength } from './geo.js';

export const DEFAULT_SPEED_MS = 13.9; // 50 km/sa (araştırma önerisindeki v0)
export const NON_DRIVABLE = new Set([
  'footway', 'path', 'pedestrian', 'steps', 'cycleway', 'bridleway', 'corridor', 'track',
  'construction', 'proposed', 'raceway', 'bus_guideway', 'elevator', 'platform', 'escape',
  'abandoned', 'razed', 'busway', 'via_ferrata',
  // Mapbox Streets v8 yedek katmanındaki raylı sistem, teleferik ve feribot sınıfları
  'major_rail', 'minor_rail', 'service_rail', 'aerialway', 'ferry', 'golf',
]);
// Kavşakta öncelik sırası (büyük sayı = öncelikli).
const CLASS_RANK = {
  motorway: 7, motorway_link: 6, trunk: 6, trunk_link: 5, primary: 5, primary_link: 4,
  secondary: 4, secondary_link: 3, tertiary: 3, tertiary_link: 2, unclassified: 2,
  residential: 1, living_street: 1, service: 0,
};

export function parseMaxspeed(value) {
  if (value === null || value === undefined) return null;
  const m = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*(mph)?$/i);
  if (!m) return null;
  const kmh = parseFloat(m[1]) * (m[2] ? 1.609344 : 1);
  return kmh > 0 ? kmh / 3.6 : null;
}

// 1: çizim yönünde tek yön, -1: ters yönde tek yön, 0: çift yön
export function onewayDirection(props) {
  const o = String(props.oneway ?? 'no').toLowerCase();
  if (o === '-1' || o === 'reverse') return -1;
  if (o === 'yes' || o === 'true' || o === '1') return 1;
  if (props.junction === 'roundabout') return 1;
  if (props.highway === 'motorway' || props.highway === 'motorway_link') return 1;
  return 0;
}

export function isDrivable(props) {
  const hw = props.highway ?? props.class;
  if (!hw || NON_DRIVABLE.has(hw)) return false;
  return !['no', 'private'].includes(String(props.access ?? '').toLowerCase());
}

// Yön başına şerit sayısı etikette yoksa SUMO netconvert'in OSM tür varsayılanları (osmNetconvert.typ.xml, numLanes)
// kullanılır. Mapbox karosundan gelen yollarda etiket hiç olmadığı için bu tablo belirleyicidir.
export const DEFAULT_LANES = Object.freeze({
  motorway: 2, trunk: 2, primary: 2,
  motorway_link: 1, trunk_link: 1, primary_link: 1, secondary: 1, secondary_link: 1, tertiary: 1, tertiary_link: 1,
  unclassified: 1, residential: 1, living_street: 1, service: 1, street: 1,
});
export const MAX_LANES = 5;

const positiveInt = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : null; };

// Kenarın (çizim yönünde forward=true) yön başına şerit sayısı ve kaynağı ('tag' | 'default' | 'single').
// Çift yönlü yolda `lanes` toplamdır: lanes:forward/backward yoksa yarıya bölünür (tek sayıda fazlası ileri yöne).
export function directionLanes(props, oneway, forward, laneMode = 'osm') {
  if (laneMode === 'single') return { lanes: 1, source: 'single' };
  const clamp = (n) => Math.min(MAX_LANES, Math.max(1, n));
  const dirTag = positiveInt(props[forward ? 'lanes:forward' : 'lanes:backward']);
  if (dirTag) return { lanes: clamp(dirTag), source: 'tag' };
  const total = positiveInt(props.lanes);
  if (total) {
    if (oneway) return { lanes: clamp(total), source: 'tag' };
    const back = Math.max(1, Math.floor(total / 2));
    return { lanes: clamp(forward ? Math.max(1, total - back) : back), source: 'tag' };
  }
  return { lanes: DEFAULT_LANES[props.highway ?? props.class] ?? 1, source: 'default' };
}

// Çizim katmanı (alt/üst geçit sırası): OSM/Mapbox layer; yoksa köprü 1, tünel −1, zemin 0.
// Fiziği etkilemez; hangi yolun üstte çizileceğini belirler.
export function roadLevel(p) {
  const n = Number.parseInt(p?.layer, 10);
  if (Number.isFinite(n) && n !== 0) return Math.max(-5, Math.min(5, n));
  const yes = (v) => v != null && !['no', 'false', '0', ''].includes(String(v).toLowerCase());
  if (yes(p?.tunnel)) return -1;
  return yes(p?.bridge) ? 1 : 0;
}

const levelKey = (p) => `${p.layer ?? '0'}|${p.bridge ?? 'no'}|${p.tunnel ?? 'no'}`;
const coordKey = (c) => `c${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`;

class UnionFind {
  constructor() { this.parent = new Map(); }
  find(k) {
    if (!this.parent.has(k)) this.parent.set(k, k);
    let root = k;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    while (this.parent.get(k) !== root) { const next = this.parent.get(k); this.parent.set(k, root); k = next; }
    return root;
  }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.parent.set(rb, ra); }
}

function segmentIntersection(a, b, c, d) {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

function projectOnSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const x = a[0] + t * dx, y = a[1] + t * dy;
  return { t, x, y, distance: Math.hypot(p[0] - x, p[1] - y) };
}

// Kimliği olmayan yollar için kesişim / T-bağlantı düğümlerini ekler (union-find ile birleştirir).
function connectGeometrically(ways, uf, toleranceM) {
  const inserts = ways.map(() => []);
  let fresh = 0;
  const cell = 60, grid = new Map();
  const segs = [];
  ways.forEach((w, wi) => {
    for (let s = 0; s + 1 < w.pts.length; s++) {
      const id = segs.length; segs.push({ wi, s });
      const [a, b] = [w.pts[s], w.pts[s + 1]];
      const x0 = Math.floor((Math.min(a[0], b[0]) - toleranceM) / cell), x1 = Math.floor((Math.max(a[0], b[0]) + toleranceM) / cell);
      const y0 = Math.floor((Math.min(a[1], b[1]) - toleranceM) / cell), y1 = Math.floor((Math.max(a[1], b[1]) + toleranceM) / cell);
      for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
        const k = `${gx},${gy}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(id);
      }
    }
  });
  const seen = new Set();
  // (way, segment, t) noktasında düğüm anahtarı döndürür: köşeye yakınsa köşe, değilse yeni düğüm eklenir.
  const keyAt = (wi, s, t, x, y) => {
    const w = ways[wi], len = Math.hypot(w.pts[s + 1][0] - w.pts[s][0], w.pts[s + 1][1] - w.pts[s][1]);
    if (t * len <= 0.05) return w.keys[s];
    if ((1 - t) * len <= 0.05) return w.keys[s + 1];
    const key = `x${fresh++}`;
    inserts[wi].push({ s, t, x, y, key });
    return key;
  };
  for (const ids of grid.values()) {
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const A = segs[ids[i]], B = segs[ids[j]];
      if (A.wi === B.wi) continue;
      const wa = ways[A.wi], wb = ways[B.wi];
      if (wa.hasIds && wb.hasIds) continue;
      if (levelKey(wa.props) !== levelKey(wb.props)) continue;
      const pair = `${Math.min(ids[i], ids[j])}-${Math.max(ids[i], ids[j])}`;
      if (seen.has(pair)) continue; seen.add(pair);
      const a = wa.pts[A.s], b = wa.pts[A.s + 1], c = wb.pts[B.s], d = wb.pts[B.s + 1];
      const hit = segmentIntersection(a, b, c, d);
      if (hit) {
        const x = a[0] + (b[0] - a[0]) * hit.t, y = a[1] + (b[1] - a[1]) * hit.t;
        uf.union(keyAt(A.wi, A.s, hit.t, x, y), keyAt(B.wi, B.s, hit.u, x, y));
        continue;
      }
      // T-bağlantı: bir yolun serbest ucu diğerinin segmentine toleransın içinde değiyorsa
      for (const [w, s, other, os, oa, ob] of [[wa, A.s, B.wi, B.s, c, d], [wb, B.s, A.wi, A.s, a, b]]) {
        const endpoints = [];
        if (s === 0) endpoints.push(0);
        if (s === w.pts.length - 2) endpoints.push(w.pts.length - 1);
        for (const vi of endpoints) {
          const pr = projectOnSegment(w.pts[vi], oa, ob);
          if (pr.distance <= toleranceM) uf.union(w.keys[vi], keyAt(other, os, pr.t, pr.x, pr.y));
        }
      }
    }
  }
  // Eklemeleri uygula (segment içinde t'ye göre sıralı)
  ways.forEach((w, wi) => {
    if (!inserts[wi].length) return;
    const bySeg = new Map();
    for (const ins of inserts[wi]) { if (!bySeg.has(ins.s)) bySeg.set(ins.s, []); bySeg.get(ins.s).push(ins); }
    const pts = [], keys = [];
    for (let s = 0; s < w.pts.length; s++) {
      pts.push(w.pts[s]); keys.push(w.keys[s]);
      const list = (bySeg.get(s) || []).sort((p, q) => p.t - q.t);
      let last = null;
      for (const ins of list) {
        if (last && Math.hypot(ins.x - last.x, ins.y - last.y) < 0.05) { uf.union(last.key, ins.key); continue; }
        pts.push([ins.x, ins.y]); keys.push(ins.key); last = ins;
      }
    }
    w.pts = pts; w.keys = keys;
  });
}

// Şerit özeti (rapor/arayüz): çok şeritli kenar sayısı, şerit-km ve etiketten gelen şerit uzunluğu payı
export function laneSummary(edges) {
  let multiLaneEdges = 0, laneKm = 0, km = 0, taggedKm = 0;
  for (const e of edges) {
    if (e.lanes > 1) multiLaneEdges++;
    laneKm += e.lanes * e.length / 1000; km += e.length / 1000;
    if (e.laneSource === 'tag') taggedKm += e.length / 1000;
  }
  return { multiLaneEdges, laneKm, meanLanes: km ? laneKm / km : 1, laneTagShare: km ? taggedKm / km : 0 };
}

function cumulativeLengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}

export function finalizeGraph(origin, nodes, edges, report = null) {
  const out = nodes.map(() => []), inc = nodes.map(() => []);
  edges.forEach((e, i) => { e.index = i; out[e.from].push(i); inc[e.to].push(i); });
  return { origin, nodes, edges, out, inc, report };
}

// Tarjan (yinelemeli): en büyük güçlü bağlı bileşen
function stronglyConnected(nodeCount, out, edges) {
  const index = new Int32Array(nodeCount).fill(-1), low = new Int32Array(nodeCount), onStack = new Uint8Array(nodeCount);
  const comp = new Int32Array(nodeCount).fill(-1), stack = [];
  let counter = 0, comps = 0;
  for (let root = 0; root < nodeCount; root++) {
    if (index[root] !== -1) continue;
    const work = [[root, 0]];
    index[root] = low[root] = counter++; stack.push(root); onStack[root] = 1;
    while (work.length) {
      const frame = work[work.length - 1], v = frame[0];
      if (frame[1] < out[v].length) {
        const w = edges[out[v][frame[1]++]].to;
        if (index[w] === -1) { index[w] = low[w] = counter++; stack.push(w); onStack[w] = 1; work.push([w, 0]); }
        else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        if (low[v] === index[v]) {
          let w; do { w = stack.pop(); onStack[w] = 0; comp[w] = comps; } while (w !== v);
          comps++;
        }
        work.pop();
        if (work.length) { const p = work[work.length - 1][0]; low[p] = Math.min(low[p], low[v]); }
      }
    }
  }
  const sizes = new Array(comps).fill(0);
  for (let i = 0; i < nodeCount; i++) sizes[comp[i]]++;
  let best = 0;
  for (let c = 1; c < comps; c++) if (sizes[c] > sizes[best]) best = c;
  return { comp, components: comps, largest: best, sizes };
}

// Dış bağlantı kapıları (gateway): çalışma alanı sınırında kesilen yolların uçları.
// Gerçekte bu yollar alanın dışında devam eder; araçlar buradan ağa girer veya ağdan çıkar (SUMO'daki
// fringe/kordon yaklaşımı). Çekirdek ağ = en büyük güçlü bağlı bileşen; ayrıca
//   (çekirdek ∪ giriş kapıları)'ndan ulaşılabilen VE (çekirdek ∪ çıkış kapıları)'na ulaşabilen düğümler korunur.
// Böylece sınırda tek yönlü uçlar "çıkmaz" sayılıp atılmaz; içerideki gerçek çıkmazlar yine atılır.
// Kapı yoksa sonuç eski kuralla aynıdır (yalnız en büyük güçlü bileşen).
function coreNetwork(nodes, out, edges) {
  const n = nodes.length, scc = stronglyConnected(n, out, edges);
  const inc = nodes.map(() => []);
  edges.forEach((e, i) => inc[e.to].push(i));
  const reach = (seedFn, adj, next) => {
    const seen = new Uint8Array(n), stack = [];
    for (let i = 0; i < n; i++) if (seedFn(i)) { seen[i] = 1; stack.push(i); }
    while (stack.length) { const u = stack.pop(); for (const ei of adj[u]) { const v = next(edges[ei]); if (!seen[v]) { seen[v] = 1; stack.push(v); } } }
    return seen;
  };
  const core = (i) => scc.comp[i] === scc.largest;
  const fwd = reach((i) => core(i) || !!nodes[i].gateway?.entry, out, (e) => e.to);
  const bwd = reach((i) => core(i) || !!nodes[i].gateway?.exit, inc, (e) => e.from);
  const keep = new Uint8Array(n);
  let kept = 0;
  for (let i = 0; i < n; i++) if (fwd[i] && bwd[i]) { keep[i] = 1; kept++; }
  return { keep, kept, components: scc.components, gateways: nodes.filter((x) => x.gateway).length };
}

// Grafın bağlılık özeti (kapatma/ekleme senaryolarının ağı bölüp bölmediğini görmek için).
// Kapı varsa bir düğümün çekirdeğe ya da bir kapıya giriş/çıkış yolu olması yeterlidir.
export function connectivity(graph) {
  const net = coreNetwork(graph.nodes, graph.out, graph.edges);
  return { components: net.components, largestNodes: net.kept, connected: net.kept === graph.nodes.length };
}

function distanceToRing(pt, ringXY) {
  let best = Infinity;
  for (let i = 0; i + 1 < ringXY.length; i++) best = Math.min(best, projectOnSegment(pt, ringXY[i], ringXY[i + 1]).distance);
  return best;
}

// Tek komşulu (çıkmaz) ve sınıra yakın düğümleri kapı olarak işaretler. Ana yollar (tertiary ve üstü) gerçekte
// çıkmaz bitmez; OSM yolu sınırı tam izlemeden kesildiği için onlara daha geniş `arterialGatewayM` uygulanır.
// Mahalle/servis çıkmazları dar `gatewayM` ile sınırlı kalır.
const ARTERIAL_RANK = 3;
function markGateways(nodes, out, inc, edges, ringXY, gatewayM, arterialGatewayM) {
  nodes.forEach((n, i) => {
    const neighbours = new Set([...out[i].map((ei) => edges[ei].to), ...inc[i].map((ei) => edges[ei].from)]);
    if (neighbours.size !== 1) return;
    const via = edges[out[i][0] ?? inc[i][0]];
    const limit = via.rank >= ARTERIAL_RANK ? Math.max(gatewayM, arterialGatewayM) : gatewayM;
    if (distanceToRing([n.x, n.y], ringXY) > limit) return;
    n.gateway = { entry: out[i].length > 0, exit: inc[i].length > 0, highway: via.highway, lanes: via.lanes, rank: via.rank };
  });
}

export function subgraph(graph, keepNode) {
  const map = new Int32Array(graph.nodes.length).fill(-1), nodes = [];
  graph.nodes.forEach((n, i) => { if (keepNode(i)) { map[i] = nodes.length; nodes.push({ ...n, index: nodes.length }); } });
  const edges = [];
  for (const e of graph.edges) if (map[e.from] >= 0 && map[e.to] >= 0) edges.push({ ...e, from: map[e.from], to: map[e.to] });
  return finalizeGraph(graph.origin, nodes, edges, graph.report);
}

export function buildRoadGraph(features, options = {}) {
  // boundary: çalışma alanı halkası [[lon, lat], ...] ya da 'auto' (yolların sınırlayıcı kutusu); verilmezse kapı üretilmez.
  const { speedMode = 'fixed', fixedSpeed = DEFAULT_SPEED_MS, snapToleranceM = 1.5, pruneToMainComponent = true,
    boundary = null, gatewayM = 25, arterialGatewayM = 60, laneMode = 'osm' } = options;
  const roads = [];
  for (const f of features || []) {
    const props = f.properties || {};
    if (props.type && props.type !== 'road') continue;
    if (!f.geometry || !isDrivable(props)) continue;
    const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates]
      : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    parts.forEach((coords, part) => {
      if (coords.length < 2) return;
      const ids = f.geometry.type === 'LineString' && Array.isArray(props.osm_nodes) && props.osm_nodes.length === coords.length ? props.osm_nodes : null;
      roads.push({ id: parts.length > 1 ? `${f.id}#${part}` : String(f.id ?? props.osm_id ?? roads.length), props, coords, ids });
    });
  }
  const empty = { nodes: 0, edges: 0, components: 0, largestNodes: 0, largestNodeShare: 0, largestLengthShare: 0, droppedEdges: 0 };
  if (!roads.length) return finalizeGraph({ lon0: 0, lat0: 0 }, [], [], empty);

  let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
  for (const r of roads) for (const [lon, lat] of r.coords) {
    lonMin = Math.min(lonMin, lon); lonMax = Math.max(lonMax, lon); latMin = Math.min(latMin, lat); latMax = Math.max(latMax, lat);
  }
  const origin = options.origin ?? { lon0: (lonMin + lonMax) / 2, lat0: (latMin + latMax) / 2 };
  const proj = makeProjection(origin.lon0, origin.lat0);

  const uf = new UnionFind();
  const ways = roads.map((r) => ({
    ...r, hasIds: !!r.ids,
    pts: r.coords.map((c) => proj.toXY(c[0], c[1])),
    keys: r.ids ? r.ids.map((n) => `n${n}`) : r.coords.map(coordKey),
  }));
  ways.forEach((w) => w.keys.forEach((k) => uf.find(k)));
  // Aynı koordinatı paylaşan kimliksiz köşeler zaten aynı anahtarı taşır; kesişimleri geometrik bul.
  if (ways.some((w) => !w.hasIds)) connectGeometrically(ways, uf, snapToleranceM);

  const occurrences = new Map();
  for (const w of ways) for (const k of w.keys) { const r = uf.find(k); occurrences.set(r, (occurrences.get(r) || 0) + 1); }

  const nodeIndex = new Map(), nodes = [];
  const nodeOf = (root, pt) => {
    if (!nodeIndex.has(root)) {
      const [lon, lat] = proj.toLonLat(pt[0], pt[1]);
      nodeIndex.set(root, nodes.length);
      nodes.push({ index: nodes.length, id: root, x: pt[0], y: pt[1], lon, lat });
    }
    return nodeIndex.get(root);
  };

  const edges = [];
  for (const w of ways) {
    const dir = onewayDirection(w.props);
    const hw = w.props.highway ?? w.props.class;
    const limit = parseMaxspeed(w.props.maxspeed);
    const speed = speedMode === 'osm' ? (limit ?? fixedSpeed) : fixedSpeed;
    const breaks = [];
    w.keys.forEach((k, i) => { if (i === 0 || i === w.keys.length - 1 || occurrences.get(uf.find(k)) >= 2) breaks.push(i); });
    for (let b = 0; b + 1 < breaks.length; b++) {
      const seg = w.pts.slice(breaks[b], breaks[b + 1] + 1);
      const from = nodeOf(uf.find(w.keys[breaks[b]]), seg[0]);
      const to = nodeOf(uf.find(w.keys[breaks[b + 1]]), seg[seg.length - 1]);
      const length = polylineLength(seg);
      if (from === to || length <= 0) continue;
      const make = (pts, f, t, tag) => {
        const ln = directionLanes(w.props, dir !== 0, tag === '+', laneMode);
        return {
          id: `${w.id}:${b}${tag}`, wayId: w.id, osmId: w.props.osm_id ?? null, name: w.props.name ?? null,
          highway: hw, rank: CLASS_RANK[hw] ?? 1, lanes: ln.lanes, laneSource: ln.source, level: roadLevel(w.props), from: f, to: t,
          length, speed, freeFlowTime: length / speed, pts, cum: cumulativeLengths(pts),
          // OSM dönüş yasakları yalnız kenarın bittiği (via) düğümde geçerlidir; turnRules.js okur
          ...(Array.isArray(w.props.turn_restrictions) && w.props.turn_restrictions.length ? { restrictions: w.props.turn_restrictions } : {}),
        };
      };
      if (dir >= 0) edges.push(make(seg, from, to, '+'));
      if (dir <= 0) edges.push(make([...seg].reverse(), to, from, '-'));
    }
  }

  // OSM trafik ışıkları (signal_nodes): ışık çoğu zaman kavşak düğümüne değil dur çizgisine işaretlenir.
  // Her graf düğümüne en yakın ışığın uzaklığı yazılır; kavşak sınıflandırması bunu kullanır (junctions.js).
  const signalPts = [];
  for (const w of ways) {
    const ids = w.props.signal_nodes;
    if (!w.hasIds || !Array.isArray(ids) || !ids.length) continue;
    const set = new Set(ids.map((id) => `n${id}`));
    w.keys.forEach((k, i) => { if (set.has(k)) signalPts.push(w.pts[i]); });
  }
  if (signalPts.length) {
    for (const n of nodes) n.signalDistM = Math.min(...signalPts.map(([x, y]) => Math.hypot(x - n.x, y - n.y)));
  }

  let graph = finalizeGraph(origin, nodes, edges);
  if (boundary) {
    const ring = boundary === 'auto'
      ? [[lonMin, latMin], [lonMax, latMin], [lonMax, latMax], [lonMin, latMax], [lonMin, latMin]]
      : boundary;
    markGateways(nodes, graph.out, graph.inc, edges, ring.map(([lon, lat]) => proj.toXY(lon, lat)), gatewayM, arterialGatewayM);
  }
  const scc = coreNetwork(nodes, graph.out, edges);
  const inMain = (i) => scc.keep[i] === 1;
  let mainNodes = 0, entries = 0, exits = 0;
  nodes.forEach((n, i) => { if (!inMain(i)) return; mainNodes++; if (n.gateway?.entry) entries++; if (n.gateway?.exit) exits++; });
  const totalLength = edges.reduce((s, e) => s + e.length, 0);
  const mainLength = edges.reduce((s, e) => s + (inMain(e.from) && inMain(e.to) ? e.length : 0), 0);
  const report = {
    nodes: nodes.length, edges: edges.length, components: scc.components,
    largestNodes: mainNodes,
    largestNodeShare: nodes.length ? mainNodes / nodes.length : 0,
    largestLengthShare: totalLength ? mainLength / totalLength : 0,
    droppedEdges: 0, gateways: scc.gateways, entryGateways: entries, exitGateways: exits, snapToleranceM,
    laneMode, ...laneSummary(edges.filter((e) => inMain(e.from) && inMain(e.to))),
  };
  graph.report = report;
  if (pruneToMainComponent && mainNodes < nodes.length) {
    graph = subgraph(graph, inMain);
    report.droppedEdges = edges.length - graph.edges.length;
    graph.report = report;
  }
  return graph;
}

// ── Senaryo işlemleri (graf değiştirilmez, yeni graf döner) ──────────────────────────────

// S1: yol kapatma. match: yol (wayId) kümesi veya kenar -> bool fonksiyonu.
export function closeEdges(graph, match) {
  const test = typeof match === 'function' ? match : (e) => (match instanceof Set ? match : new Set(match)).has(e.wayId);
  const edges = graph.edges.filter((e) => !test(e)).map((e) => ({ ...e }));
  const g = finalizeGraph(graph.origin, graph.nodes.map((n) => ({ ...n })), edges, graph.report);
  g.report = { ...graph.report, closedEdges: graph.edges.length - edges.length };
  if (graph.baseNodeCount != null) g.baseNodeCount = graph.baseNodeCount;
  return g;
}

function nearestNode(graph, lon, lat, maxSnapM) {
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
  const [x, y] = proj.toXY(lon, lat);
  let best = -1, bestD = Infinity;
  graph.nodes.forEach((n, i) => { const d = Math.hypot(n.x - x, n.y - y); if (d < bestD) { bestD = d; best = i; } });
  if (best < 0 || bestD > maxSnapM) throw new Error(`Bağlantı noktası graftaki en yakın düğüme ${bestD.toFixed(0)} m uzakta (sınır ${maxSnapM} m)`);
  return best;
}

// Polilinyi baştan d metrede ikiye böler; kesim noktası iki parçada da bulunur
function cutPolyline(pts, cum, d) {
  let i = 1;
  while (i < pts.length - 1 && cum[i] < d) i++;
  const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
  const p = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  const dedupe = (line) => line.filter((q, k) => k === 0 || Math.hypot(q[0] - line[k - 1][0], q[1] - line[k - 1][1]) > 1e-6);
  return [dedupe([...pts.slice(0, i), p]), dedupe([p, ...pts.slice(i)]), p];
}

// S2: yeni yolun ucu bir sokağın ortasına bağlanırsa sokak parçası (iki yönüyle) o noktada bölünür ve yeni bir
// kavşak düğümü oluşur. Mevcut düğüm/kenar numaraları korunur: ilk yarı eski kenarın yerinde kalır, ikinci yarı ve
// yeni düğüm sona eklenir (talep S0 düğüm numaralarıyla üretilir). baseNodeCount: S0'ın düğüm sayısı.
export function splitLinkAt(graph, edgeIndex, along) {
  const e = graph.edges[edgeIndex];
  if (!e || !(along > 0 && along < e.length)) throw new Error('Bölme noktası kenarın dışında');
  const [, , p] = cutPolyline(e.pts, e.cum, along);
  const [lon, lat] = makeProjection(graph.origin.lon0, graph.origin.lat0).toLonLat(p[0], p[1]);
  const nodes = graph.nodes.map((n) => ({ ...n })), node = nodes.length;
  nodes.push({ index: node, id: `split:${e.id}@${along.toFixed(1)}`, x: p[0], y: p[1], lon, lat, split: true });
  const edges = graph.edges.map((x) => ({ ...x }));
  const twin = graph.edges.findIndex((x) => x.wayId === e.wayId && x.from === e.to && x.to === e.from && Math.abs(x.length - e.length) < 0.5);
  const cut = (idx, d) => {
    const o = graph.edges[idx], [head, tail] = cutPolyline(o.pts, o.cum, d);
    const splitOf = o.splitOf ?? { id: o.id, from: o.from, to: o.to };
    const part = (pts, from, to, tag) => {
      const cum = cumulativeLengths(pts), length = cum[cum.length - 1];
      return { ...o, id: `${o.id}~${tag}`, from, to, pts, cum, length, freeFlowTime: length / o.speed, splitOf };
    };
    edges[idx] = part(head, o.from, node, 1);
    edges.push(part(tail, node, o.to, 2));
  };
  cut(edgeIndex, along);
  if (twin >= 0) cut(twin, graph.edges[twin].length - along);
  const g = finalizeGraph(graph.origin, nodes, edges, graph.report);
  g.baseNodeCount = graph.baseNodeCount ?? graph.nodes.length;
  return { graph: g, node };
}

// S2: yeni bağlantı yolu. İki uç en yakın mevcut düğümlere bağlanır (fromNode / toNode verilirse doğrudan o düğüm).
export function addConnector(graph, fromLonLat, toLonLat, options = {}) {
  // via: kullanıcının uçlar arasında çizdiği ara noktalar (boylam, enlem); yoksa düz çizgi
  const { twoWay = true, speed = DEFAULT_SPEED_MS, maxSnapM = 60, id = 'connector', highway = 'residential', via = [], fromNode = null, toNode = null } = options;
  const a = fromNode ?? nearestNode(graph, fromLonLat[0], fromLonLat[1], maxSnapM);
  const b = toNode ?? nearestNode(graph, toLonLat[0], toLonLat[1], maxSnapM);
  if (a === b) throw new Error('Bağlantının iki ucu aynı düğüme düşüyor');
  const na = graph.nodes[a], nb = graph.nodes[b];
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
  const path = [[na.x, na.y], ...via.map(([lon, lat]) => proj.toXY(lon, lat)), [nb.x, nb.y]];
  const cum = [0];
  for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]));
  const length = cum[cum.length - 1];
  const make = (f, t, reverse, tag) => {
    const pts = reverse ? [...path].reverse() : path;
    const c = reverse ? cum.map((v) => length - v).reverse() : cum;
    return { id: `${id}:${tag}`, wayId: id, osmId: null, name: null, highway, rank: CLASS_RANK[highway] ?? 1, lanes: 1, level: 0,
      from: f, to: t, length, speed, freeFlowTime: length / speed, pts, cum: c };
  };
  const edges = graph.edges.map((e) => ({ ...e }));
  edges.push(make(a, b, false, '+'));
  if (twoWay) edges.push(make(b, a, true, '-'));
  const g = finalizeGraph(graph.origin, graph.nodes.map((n) => ({ ...n })), edges, graph.report);
  g.report = { ...graph.report, addedEdges: twoWay ? 2 : 1, connectorLengthM: length };
  if (graph.baseNodeCount != null) g.baseNodeCount = graph.baseNodeCount;
  return g;
}
