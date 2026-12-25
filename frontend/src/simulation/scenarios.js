// Senaryo üretimi (S0 mevcut ağ, S1 yol kapatma, S2 yeni bağlantı) ve toplu deney çalıştırma.
//
// S3 · birlikte: kullanıcının bütün kapatmaları ve bütün yeni yolları aynı ağda. Yalnız arayüzde, ikisi de seçilince
// kurulur; 90 koşuluk ana deneye girmez.
//
// S1 ve S2 için seçim kuralları deterministiktir (sabit tohum) ve yalnız S0 ağına bakar; ilk üç aday döner,
// kullanıcı bunlardan birini seçebilir (rank). Elle seçim için closeEdges / addConnector doğrudan kullanılabilir.
//
// S1 · cadde kapatma (yayalaştırma senaryosu):
//  - Birim: iki kavşak (ya da çıkmaz uç) arasındaki sokak parçası, iki yönüyle birlikte ("blok"). OSM'nin yolu
//    hangi noktalardan parçaladığına bağlı kalmamak için kapatma yol kimliğiyle değil bu blokla yapılır.
//  - Uygun bloklar: mahalle sokağı, living_street, unclassified, tertiary, secondary. Ana arterler (motorway,
//    trunk, primary), bağlantı kolları (_link), servis yolları, köprü ve tüneller hariç. Tek yönlü blok yalnız
//    mahalle sokağı sınıflarında kabul edilir (tertiary/secondary tek yönlüyse büyük olasılıkla bölünmüş yolun
//    tek koludur). Uzunluk 60–400 m.
//  - Ağı bölen kapatma üretilmez (QA-26): S0'daki her yolculuk S1'de dolanarak da olsa yapılabilmelidir.
//  - Sıralama: S0 talep örneğinde (400 yolculuk, serbest akış en kısa yolu) bloğu kullanan yolculuk sayısı.
//    Her yolculuk bir blok için bir kez sayılır.
// S2 · yeni bağlantı yolu:
//  - İki uç mevcut düğümlerdir; kuş uçuşu 60–300 m olan bütün düğüm çiftleri taranır (örnekleme yok). Mevcut
//    ağda iki yönden kısa olanı en az 3 kat dolanılan çiftler aday olur; birbirine ulaşamayan çiftler alınmaz.
//  - Düz çizgi hiçbir binanın içinden geçemez ve mevcut bir yolu kavşaksız kesemez.
//  - Sıralama: dolanma oranı × iki ucun talep ağırlığının geometrik ortalaması.
// Arayüzde öneri kapalıdır (auto: false): S1'i kullanıcı haritada tıkladığı sokakla, S2'yi çizdiği iki uçla kurar.
// Kullanıcının çizdiği bağlantı da aynı fiziksel denetimden geçer (binadan geçmez, yolu kavşaksız kesmez);
// uzunluk ve dolanma sınırları yalnız otomatik öneri içindir.
import { Simulation, DENSITIES } from './engine.js';
import { SEEDS, mulberry32, deriveSeed } from './rng.js';
import { makeOdSampler } from './demand.js';
import { shortestRoute } from './routing.js';
import { closeEdges, addConnector, splitLinkAt } from './roadGraph.js';
import { makeProjection } from './geo.js';

export const CLOSURE_RULES = Object.freeze({
  minM: 60, maxM: 400, samples: 400,
  classes: ['residential', 'living_street', 'unclassified', 'tertiary', 'secondary'],
  onewayClasses: ['residential', 'living_street', 'unclassified'],
});
export const CONNECTOR_RULES = Object.freeze({ minM: 60, maxM: 300, minDetour: 3 });
const CANDIDATES = 3;

// Kenarların [boylam, enlem] çizgileri (haritada vurgulamak için); karşılıklı kenarlardan biri alınır
function edgePaths(graph, edgeIdx) {
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0), seen = new Set(), out = [];
  for (const i of edgeIdx) {
    const e = graph.edges[i], key = `${Math.min(e.from, e.to)}|${Math.max(e.from, e.to)}|${e.wayId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e.pts.map(([x, y]) => proj.toLonLat(x, y)));
  }
  return out;
}

// Sokak blokları: kavşak (≥ 3 komşu) ya da çıkmaz uç arasındaki, yalnız 2 komşulu düğümlerden geçen kenar zincirleri.
// Her blok: kenar indisleri (iki yön), uzunluk, sınıflar, tek yönlü mü, katman, ad.
export function streetBlocks(graph) {
  const links = new Map(), nodeLinks = graph.nodes.map(() => []), nbr = graph.nodes.map(() => new Set());
  for (const e of graph.edges) {
    const [u, v] = e.from < e.to ? [e.from, e.to] : [e.to, e.from], key = `${u}|${v}|${e.wayId}`;
    let l = links.get(key);
    if (!l) { l = { key, u, v, edges: [], length: e.length, dirs: 0 }; links.set(key, l); nodeLinks[u].push(l); nodeLinks[v].push(l); }
    l.edges.push(e.index); l.dirs++;
    nbr[u].add(v); nbr[v].add(u);
  }
  const used = new Set(), blocks = [];
  const through = (n) => nbr[n].size === 2 && nodeLinks[n].length === 2;
  for (let s = 0; s < graph.nodes.length; s++) {
    if (through(s)) continue;
    for (const first of nodeLinks[s]) {
      if (used.has(first.key)) continue;
      const chain = [first]; used.add(first.key);
      let prev = first, cur = first.u === s ? first.v : first.u;
      while (through(cur) && cur !== s) {
        const next = nodeLinks[cur].find((l) => l !== prev);
        if (!next || used.has(next.key)) break;
        chain.push(next); used.add(next.key); prev = next; cur = next.u === cur ? next.v : next.u;
      }
      const edges = chain.flatMap((l) => l.edges), es = edges.map((i) => graph.edges[i]);
      const names = es.map((e) => e.name).filter(Boolean);
      blocks.push({
        id: `blok:${es.map((e) => e.id).sort()[0]}`, edges, lengthM: chain.reduce((a, l) => a + l.length, 0),
        classes: [...new Set(es.map((e) => e.highway))], oneway: chain.some((l) => l.dirs === 1),
        level: Math.max(...es.map((e) => Math.abs(e.level ?? 0))), name: names.length ? names.sort()[0] : null,
        wayIds: [...new Set(es.map((e) => e.wayId))],
      });
    }
  }
  return blocks;
}

function closableBlock(b, rules = CLOSURE_RULES) {
  if (b.level !== 0 || b.lengthM < rules.minM || b.lengthM > rules.maxM) return false;
  if (!b.classes.every((c) => rules.classes.includes(c))) return false;
  return !b.oneway || b.classes.every((c) => rules.onewayClasses.includes(c));
}

const closureInfo = (graph, b, count, trips, rank) => ({
  id: b.id, edgeIds: b.edges.map((i) => graph.edges[i].id), wayIds: b.wayIds, name: b.name, highway: b.classes.join(', '),
  lengthM: b.lengthM, routeShare: trips ? count / trips : 0, disconnects: false, rank, paths: edgePaths(graph, b.edges),
});

// S1 adayları: S0 talep örneğinde en çok yolculuğun geçtiği, ağı bölmeyen uygun bloklar (en fazla 3).
export function proposeClosure(graph, weights, { seed = SEEDS[0], externalShare, allowDisconnect = false, rank = 0, rules = CLOSURE_RULES } = {}) {
  const blocks = streetBlocks(graph).filter((b) => closableBlock(b, rules)), blockOf = new Map();
  blocks.forEach((b, k) => b.edges.forEach((i) => blockOf.set(i, k)));
  const od = makeOdSampler(graph, weights, { externalShare }), rng = mulberry32(deriveSeed(seed, 7)), use = new Map();
  let trips = 0;
  for (let i = 0; i < rules.samples; i++) {
    const pair = od.sample(rng(), rng());
    if (!pair) continue;
    const r = shortestRoute(graph, pair[0], pair[1]);
    if (!r) continue;
    trips++;
    const hit = new Set();
    for (const ei of r.edges) if (blockOf.has(ei)) hit.add(blockOf.get(ei));
    for (const k of hit) use.set(k, (use.get(k) || 0) + 1);
  }
  const ranked = [...use.entries()].sort((a, b) => b[1] - a[1] || blocks[a[0]].id.localeCompare(blocks[b[0]].id));
  const found = [];
  for (const [k, count] of ranked) {
    const set = new Set(blocks[k].edges);
    if (!reachabilityPreserved(graph, closeEdges(graph, (e) => set.has(e.index)))) continue;
    found.push(closureInfo(graph, blocks[k], count, trips, found.length));
    if (found.length === CANDIDATES) break;
  }
  if (!found.length) {
    if (!allowDisconnect || !ranked.length) return null;
    return { ...closureInfo(graph, blocks[ranked[0][0]], ranked[0][1], trips, 0), disconnects: true, candidates: [] };
  }
  // Aday özeti: haritadaki çizgiler ve kenar kimlikleri yalnız seçilen adayda tutulur
  const summary = found.map((c) => ({ ...c, paths: undefined, edgeIds: undefined }));
  return { ...found[Math.min(rank, found.length - 1)], candidates: summary };
}

// Kenar çıkarılmış ağda her düğümden ulaşılabilen düğüm sayısı değişmediyse tüm çiftler korunmuştur
// (çıkarma yalnız ulaşılabilirliği azaltabilir; sayı eşitse küme de eşittir).
export function reachabilityPreserved(base, reduced) {
  const count = (g, s) => {
    const seen = new Uint8Array(g.nodes.length), stack = [s]; seen[s] = 1; let c = 1;
    while (stack.length) { const u = stack.pop(); for (const ei of g.out[u]) { const v = g.edges[ei].to; if (!seen[v]) { seen[v] = 1; c++; stack.push(v); } } }
    return c;
  };
  for (let s = 0; s < base.nodes.length; s++) if (count(base, s) !== count(reduced, s)) return false;
  return true;
}

// p–q ile r–s doğru parçaları iç noktada kesişiyor mu (uç noktada değmek sayılmaz)
function segmentsCross(p, q, r, s) {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p, q, r), d2 = d(p, q, s), d3 = d(r, s, p), d4 = d(r, s, q);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Uzunluğa göre tek kaynaklı en kısa yol mesafeleri (m); `limit` aşılınca durur (ulaşılmayan: Infinity)
function distancesFrom(graph, s, limit) {
  const dist = new Float64Array(graph.nodes.length).fill(Infinity), heap = [[0, s]];
  dist[s] = 0;
  const push = (item) => { heap.push(item); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
      if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
      if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
    return top;
  };
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u] || d > limit) continue;
    for (const ei of graph.out[u]) { const e = graph.edges[ei], nd = d + e.length; if (nd < dist[e.to]) { dist[e.to] = nd; push([nd, e.to]); } }
  }
  return dist;
}

// S2 adayları: kuş uçuşu yakın ama ağda çok dolanılan, binadan geçmeyen ve yolu kavşaksız kesmeyen çiftler (en fazla 3).
// buildings verilmezse bina denetimi yapılamaz (sonuçta buildingCheck: false yazılır).
// Bina dış halkaları (yerel metre) ve sınır kutuları
function buildingRings(buildings, proj) {
  return (buildings ?? []).flatMap((b) => (b.geometry?.type === 'Polygon' ? [b.geometry.coordinates[0]] : b.geometry?.type === 'MultiPolygon' ? b.geometry.coordinates.map((p) => p[0]) : []))
    .map((r) => { const pts = r.map(([lon, lat]) => proj.toXY(lon, lat)), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      return { pts, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
}
const edgeSegments = (graph) => graph.edges.flatMap((e) => e.pts.slice(1).map((q, k) => [e.pts[k], q]));
function crossesBuilding(A, B, rings) {
  const box = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[0], B[0]), Math.max(A[1], B[1])];
  const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  return rings.some(({ pts, box: bb }) => bb[0] <= box[2] && bb[2] >= box[0] && bb[1] <= box[3] && bb[3] >= box[1]
    && (pointInRing(mid, pts) || pts.some((p, k) => k > 0 && segmentsCross(A, B, pts[k - 1], p))));
}

// nodeM: bu yakınlıktaki kavşağa bağlanır; roadM: yoksa bu yakınlıktaki sokağın o noktasına (sokak bölünür, köprü/tünel
// hariç); endM: bölme noktası sokak ucuna bundan yakınsa uç düğüm kullanılır; snapM: son çare en yakın kavşak
export const USER_CONNECTOR_RULES = Object.freeze({ snapM: 40, maxM: 600, nodeM: 15, roadM: 10, endM: 8 });

// Noktaya en yakın sokak noktası (yalnız zemin seviyesi): kenar, kenar başından uzaklık, yanal mesafe
function nearestOnRoad(graph, x, y) {
  let best = null;
  graph.edges.forEach((e, ei) => {
    if ((e.level ?? 0) !== 0) return;
    for (let k = 1; k < e.pts.length; k++) {
      const [ax, ay] = e.pts[k - 1], [bx, by] = e.pts[k], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(x - px, y - py);
      if (!best || d < best.d) best = { edge: ei, along: e.cum[k - 1] + t * Math.sqrt(l2), d, x: px, y: py };
    }
  });
  return best;
}

// Kullanıcının haritada çizdiği yeni yol: iki tıklama en yakın kavşak / yol ucu düğümüne bağlanır. problem null
// değilse S2 kurulmaz; arayüz nedenini gösterir: far (yakında yol yok), same (iki uç aynı nokta), adjacent (zaten
// doğrudan bağlı), long (çok uzun), roads (mevcut yolu kavşaksız kesiyor), buildings (binanın içinden geçiyor).
// via: kullanıcının iki uç arasında çizdiği serbest ara noktalar; yol bu noktalardan geçer, ara noktalar kavşağa çekilmez.
export function checkConnector(graph, fromLonLat, toLonLat, { buildings = null, rules = USER_CONNECTOR_RULES, via = [] } = {}) {
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
  // Uç: yakındaki kavşak, yoksa yakındaki sokağın tam o noktası (sokak bölünür), o da yoksa 40 m içindeki kavşak
  const attach = (lonLat) => {
    const [x, y] = proj.toXY(lonLat[0], lonLat[1]);
    let node = -1, nodeD = Infinity;
    graph.nodes.forEach((n, i) => { const d = Math.hypot(n.x - x, n.y - y); if (d < nodeD) { nodeD = d; node = i; } });
    const atNode = (i) => ({ node: i, x: graph.nodes[i].x, y: graph.nodes[i].y, lonLat: [graph.nodes[i].lon, graph.nodes[i].lat] });
    if (node >= 0 && nodeD <= (rules.nodeM ?? rules.snapM)) return atNode(node);
    const r = rules.roadM ? nearestOnRoad(graph, x, y) : null;
    if (r && r.d <= rules.roadM) {
      const e = graph.edges[r.edge];
      if (r.along < rules.endM) return atNode(e.from);
      if (e.length - r.along < rules.endM) return atNode(e.to);
      return { node: null, split: { edge: r.edge, along: r.along }, x: r.x, y: r.y, lonLat: proj.toLonLat(r.x, r.y) };
    }
    return node >= 0 && nodeD <= rules.snapM ? atNode(node) : null;
  };
  const A = attach(fromLonLat), B = attach(toLonLat);
  const base = { manual: true, buildingCheck: buildings != null, fromInput: fromLonLat, toInput: toLonLat };
  if (!A || !B) return { ...base, problem: 'far' };
  const path = [[A.x, A.y], ...via.map(([lon, lat]) => proj.toXY(lon, lat)), [B.x, B.y]];
  let lengthM = 0;
  for (let k = 1; k < path.length; k++) lengthM += Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
  const out = { ...base, from: A.node, to: B.node, fromSplit: A.split ?? null, toSplit: B.split ?? null, fromLonLat: A.lonLat, toLonLat: B.lonLat, via,
    pathLonLat: [A.lonLat, ...via, B.lonLat], euclidM: Math.hypot(A.x - B.x, A.y - B.y), lengthM, problem: null };
  const linkOf = (s) => { const e = graph.edges[s.edge]; return `${e.wayId}|${Math.min(e.from, e.to)}|${Math.max(e.from, e.to)}`; };
  const ends = (s) => [graph.edges[s.edge].from, graph.edges[s.edge].to];
  if ((A.node != null && A.node === B.node) || (A.split && B.split && linkOf(A.split) === linkOf(B.split))) return { ...out, problem: 'same' };
  if (!via.length && ((A.node != null && B.node != null && graph.edges.some((e) => (e.from === A.node && e.to === B.node) || (e.from === B.node && e.to === A.node)))
    || (A.split && B.node != null && ends(A.split).includes(B.node)) || (B.split && A.node != null && ends(B.split).includes(A.node)))) return { ...out, problem: 'adjacent' };
  if (lengthM > rules.maxM) return { ...out, problem: 'long' };
  const segs = edgeSegments(graph), rings = buildingRings(buildings, proj);
  // Sokağa ortasından bağlanan uçta çizgi sokağa değer; değme kesişme sayılmasın diye o uç 0,5 m geri çekilir
  const pull = (P, Q) => { const l = Math.hypot(Q[0] - P[0], Q[1] - P[1]) || 1, k = Math.min(0.5 / l, 0.5); return [P[0] + (Q[0] - P[0]) * k, P[1] + (Q[1] - P[1]) * k]; };
  for (let k = 1; k < path.length; k++) {
    let P = path[k - 1], Q = path[k];
    if (k === 1 && A.split) P = pull(P, Q);
    if (k === path.length - 1 && B.split) Q = pull(Q, P);
    if (segs.some(([p, q]) => segmentsCross(P, Q, p, q))) return { ...out, problem: 'roads' };
    if (crossesBuilding(P, Q, rings)) return { ...out, problem: 'buildings' };
  }
  // Ağ üzerinden uzaklık (bilgi amaçlı): bölünen uçta sokağın iki ucundan biri üzerinden
  const cands = (att) => (att.split ? [[graph.edges[att.split.edge].from, att.split.along], [graph.edges[att.split.edge].to, graph.edges[att.split.edge].length - att.split.along]] : [[att.node, 0]]);
  let networkM = Infinity;
  for (const [a, oa] of cands(A)) {
    const da = distancesFrom(graph, a, Infinity);
    for (const [b, ob] of cands(B)) networkM = Math.min(networkM, oa + Math.min(da[b], distancesFrom(graph, b, Infinity)[a]) + ob);
  }
  return { ...out, networkM: Number.isFinite(networkM) ? networkM : null, detour: Number.isFinite(networkM) ? networkM / lengthM : null };
}

export function proposeConnector(graph, weights, { buildings = null, rank = 0, rules = CONNECTOR_RULES } = {}) {
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
  const segs = edgeSegments(graph);
  const rings = buildingRings(buildings, proj);
  const adjacent = new Set(graph.edges.map((e) => `${Math.min(e.from, e.to)}|${Math.max(e.from, e.to)}`));
  const found = [], rejected = { buildings: 0, roads: 0 }, n = graph.nodes.length;
  // Kuş uçuşu aralıktaki çiftler; her uç için bir kez mesafe hesabı (yönlü ağda iki yönün kısası esas)
  const near = graph.nodes.map(() => []);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const euclid = Math.hypot(graph.nodes[a].x - graph.nodes[b].x, graph.nodes[a].y - graph.nodes[b].y);
    if (euclid >= rules.minM && euclid <= rules.maxM && !adjacent.has(`${a}|${b}`)) { near[a].push([b, euclid]); near[b].push([a, euclid]); }
  }
  const limit = rules.maxM * rules.minDetour * 20, dist = new Map();
  for (let a = 0; a < n; a++) if (near[a].length) dist.set(a, distancesFrom(graph, a, limit));
  for (let a = 0; a < n; a++) for (const [b, euclid] of near[a]) {
    if (b < a) continue;
    const networkM = Math.min(dist.get(a)[b], dist.get(b)[a]);
    if (!Number.isFinite(networkM)) continue; // birbirine ulaşamayan çift (S2'de yeni yolculuk açılmasın)
    const detour = networkM / euclid;
    if (detour < rules.minDetour) continue;
    const A = [graph.nodes[a].x, graph.nodes[a].y], B = [graph.nodes[b].x, graph.nodes[b].y];
    if (segs.some(([p, q]) => segmentsCross(A, B, p, q))) { rejected.roads++; continue; }
    if (crossesBuilding(A, B, rings)) { rejected.buildings++; continue; }
    found.push({ from: a, to: b, euclidM: euclid, networkM, detour, score: detour * Math.sqrt(weights[a] * weights[b]) });
  }
  found.sort((x, y) => y.score - x.score || x.from - y.from || x.to - y.to);
  // Adaylar birbirinden farklı olsun: bir uç düğüm yalnız bir adayda kullanılır
  const used = new Set(), picked = [];
  for (const c of found) {
    if (used.has(c.from) || used.has(c.to)) continue;
    picked.push(c); used.add(c.from); used.add(c.to);
    if (picked.length === CANDIDATES) break;
  }
  const top = picked.map((c, k) => ({ ...c, rank: k,
    fromLonLat: [graph.nodes[c.from].lon, graph.nodes[c.from].lat], toLonLat: [graph.nodes[c.to].lon, graph.nodes[c.to].lat] }));
  if (!top.length) return null;
  return { ...top[Math.min(rank, top.length - 1)], buildingCheck: buildings != null, rejected, candidates: top };
}

// Haritada tıklanan noktadaki sokak parçası (iki kavşak arası, iki yönüyle). wayId: tıklanan yolun kimliği,
// lonLat: tıklanan nokta (aynı yolun en yakın kenarı bulunur). Ağı bölüyorsa disconnects: true döner.
export function blockClosureAt(graph, wayId, lonLat, { check = true } = {}) {
  const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
  const [px, py] = lonLat ? proj.toXY(lonLat[0], lonLat[1]) : [0, 0];
  const segDist = (e) => {
    let best = Infinity;
    for (let k = 1; k < e.pts.length; k++) {
      const [ax, ay] = e.pts[k - 1], [bx, by] = e.pts[k], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
      best = Math.min(best, Math.hypot(ax + u * dx - px, ay + u * dy - py));
    }
    return best;
  };
  const same = graph.edges.filter((e) => String(e.wayId) === String(wayId));
  if (!same.length) return null;
  const hit = lonLat ? same.reduce((a, e) => (segDist(e) < segDist(a) ? e : a)) : same[0];
  const block = streetBlocks(graph).find((b) => b.edges.includes(hit.index));
  if (!block) return null;
  const set = new Set(block.edges);
  const disconnects = check && !reachabilityPreserved(graph, closeEdges(graph, (e) => set.has(e.index)));
  return { ...closureInfo(graph, block, 0, 0, null), routeShare: null, manual: true, disconnects };
}

// Elle kapatılan yol (yol kimliğiyle; bütün OSM yolu; komut satırı --close)
function manualClosure(graph, wayId) {
  const idx = graph.edges.filter((e) => String(e.wayId) === String(wayId)).map((e) => e.index);
  const reduced = closeEdges(graph, new Set([wayId]));
  return { id: `yol:${wayId}`, wayId, wayIds: [wayId], edgeIds: idx.map((i) => graph.edges[i].id), name: graph.edges[idx[0]]?.name ?? null,
    highway: graph.edges[idx[0]]?.highway ?? null, lengthM: null, manual: true, disconnects: !reachabilityPreserved(graph, reduced), paths: edgePaths(graph, idx) };
}

export const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

// Kullanıcının kapattığı sokaklar sırayla uygulanır. blocks: sokak parçalarının okunduğu S0 ağı; work: kapatmanın
// yapılacağı ağ (S0 ya da yeni yollar eklenmiş ağ). Öncekilerle birlikte ağı bölen, bulunamayan ya da ikinci kez
// seçilen sokak atlanır ve nedeniyle rejected'a yazılır. index: girdi listesindeki sıra.
function applyClosures(blocks, work, inputs, allowDisconnect) {
  const ids = new Set(), items = [], rejected = [];
  let graph = work;
  inputs.forEach((c, index) => {
    const info = blockClosureAt(blocks, c.wayId, c.lonLat, { check: false });
    if (!info) { rejected.push({ index, notFound: true }); return; }
    const about = { index, name: info.name, highway: info.highway, lengthM: info.lengthM };
    if (items.some((x) => x.id === info.id)) { rejected.push({ ...about, duplicate: true }); return; }
    const all = new Set([...ids, ...info.edgeIds]);
    // Yeni yolun böldüğü sokakta iki yarı da kapanır (splitOf: S0'daki kenar)
    const next = closeEdges(work, (e) => all.has(e.splitOf?.id ?? e.id)), disconnects = !reachabilityPreserved(graph, next);
    if (disconnects && !allowDisconnect) { rejected.push({ ...about, disconnects: true }); return; }
    info.edgeIds.forEach((id) => ids.add(id));
    items.push({ ...info, disconnects, index }); graph = next;
  });
  return { graph, items, rejected };
}

export const connectorId = (index) => (index ? `connector-${index + 1}` : 'connector');

// Yeni yollar sırayla eklenir; sonraki yol öncekine de bağlanabilir. Kurulamayan yol nedeniyle rejected'a yazılır.
function applyConnectors(base, inputs, buildings) {
  const items = [], rejected = [];
  let graph = base;
  inputs.forEach((c, index) => {
    const link = checkConnector(graph, c.fromLonLat, c.toLonLat, { buildings, via: c.via ?? [] });
    const next = link.problem ? null : attachConnector(graph, link, connectorId(index));
    if (next) { graph = next; items.push({ ...link, index }); }
    else rejected.push({ index, problem: link.problem ?? 'invalid', euclidM: link.euclidM ?? null });
  });
  return { graph, items, rejected };
}

function attachConnector(graph, link, id = 'connector') {
  try {
    // Sokağın ortasına bağlanan uçta önce sokak bölünür (yeni kavşak); kavşağa bağlanan uç eskisi gibi en yakın düğüm
    let g = graph, fromNode = null, toNode = null;
    if (link.fromSplit) ({ graph: g, node: fromNode } = splitLinkAt(g, link.fromSplit.edge, link.fromSplit.along));
    if (link.toSplit) ({ graph: g, node: toNode } = splitLinkAt(g, link.toSplit.edge, link.toSplit.along));
    return addConnector(g, link.fromLonLat, link.toLonLat, { via: link.via ?? [], fromNode, toNode, id });
  } catch { return null; /* uygun bağlantı kurulamadı */ }
}

// Birden çok değişikliğin özeti: tek değişiklikte onun kendisi, çoksa toplamı. items: tek tek değişiklikler.
const sum = (items, k) => items.reduce((a, x) => a + (x[k] ?? 0), 0);
function mergeClosures(items) {
  if (items.length === 1) return { ...items[0], items };
  const uniq = (list) => [...new Set(list)];
  return { id: items.map((c) => c.id).join('+'), edgeIds: items.flatMap((c) => c.edgeIds), wayIds: uniq(items.flatMap((c) => c.wayIds)),
    name: uniq(items.map((c) => c.name).filter(Boolean)).join(', ') || null, highway: uniq(items.map((c) => c.highway)).join(', '),
    lengthM: sum(items, 'lengthM'), routeShare: null, rank: null, manual: true, disconnects: items.some((c) => c.disconnects), paths: items.flatMap((c) => c.paths), items };
}
const mergeConnectors = (items) => (items.length === 1 ? { ...items[0], items }
  : { ...items[0], lengthM: sum(items, 'lengthM'), euclidM: sum(items, 'euclidM'), networkM: null, detour: null, items });

// closeAt: { wayId, lonLat } ya da bunların listesi (haritada tıklanan sokak parçaları); ağı bölen kapatma uygulanmaz
// (allowDisconnect hariç). connector: { fromLonLat, toLonLat, via } ya da listesi. İkisi de varsa S3 (birlikte) kurulur.
// auto: false iken öneri üretilmez; S1 yalnız closeAt / closeWayId, S2 yalnız connector ile kurulur
// onRejected: uygulanamayan seçimler ({ closures, connectors }). Tek başına ağı bölen ama yeni yolla birlikte
// bölmeyen kapatma onlyWithLinks: true ile bildirilir (S1'de yok, S3'te var).
export function buildScenarios(graph, weights, { closeWayId, closeAt, connector, externalShare, allowDisconnect = false, closureRank = 0, connectorRank = 0, buildings = null, auto = true, onRejected = null } = {}) {
  // demandGraph: talep her senaryoda S0 ağına göre üretilir (ortak yolculuk kümesi)
  const scenarios = { S0: { graph, demandGraph: graph, description: 'Mevcut ağ' } };
  const closeList = asList(closeAt), linkList = asList(connector);
  const closed = closeList.length ? applyClosures(graph, graph, closeList, allowDisconnect) : { items: [], rejected: [] };
  if (closed.items.length) {
    const closure = mergeClosures(closed.items);
    scenarios.S1 = { graph: closed.graph, demandGraph: graph, description: `Yol kapatma (${closure.name ?? closure.id})`, closure };
  } else if (!closeList.length) {
    const closure = closeWayId ? manualClosure(graph, closeWayId) : auto ? proposeClosure(graph, weights, { externalShare, allowDisconnect, rank: closureRank }) : null;
    if (closure && (allowDisconnect || !closure.disconnects || closeWayId)) {
      const ids = new Set(closure.edgeIds);
      scenarios.S1 = { graph: closeEdges(graph, (e) => ids.has(e.id)), demandGraph: graph, description: `Yol kapatma (${closure.name ?? closure.id})`, closure };
    }
  }
  const linked = linkList.length ? applyConnectors(graph, linkList, buildings) : { items: [], rejected: [] };
  if (linked.items.length) scenarios.S2 = { graph: linked.graph, demandGraph: graph, description: 'Yeni bağlantı yolu', connector: mergeConnectors(linked.items) };
  else if (!linkList.length && auto) {
    const link = proposeConnector(graph, weights, { buildings, rank: connectorRank }), g = link && attachConnector(graph, link);
    if (g) scenarios.S2 = { graph: g, demandGraph: graph, description: 'Yeni bağlantı yolu', connector: link };
  }
  let rejected = closed.rejected;
  if (closeList.length && linked.items.length) {
    const both = applyClosures(graph, linked.graph, closeList, allowDisconnect);
    if (both.items.length) {
      scenarios.S3 = { graph: both.graph, demandGraph: graph, description: 'Yol kapatma ve yeni bağlantı birlikte', closure: mergeClosures(both.items), connector: scenarios.S2.connector };
      const inBoth = new Set(both.items.map((c) => c.index));
      rejected = [...both.rejected, ...closed.rejected.filter((r) => inBoth.has(r.index)).map((r) => ({ ...r, onlyWithLinks: true }))];
    }
  }
  onRejected?.({ closures: rejected, connectors: linked.rejected });
  return scenarios;
}

const T_975 = { 1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228 };

export function describe(values) {
  const v = values.filter((x) => Number.isFinite(x)), n = v.length;
  if (!n) return { n: 0, mean: null, sd: null, ci95: null };
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? (T_975[n - 1] ?? 1.96) * sd / Math.sqrt(n) : null;
  return { n, mean, sd, ci95: half === null ? null : [mean - half, mean + half] };
}

// Senaryo × yoğunluk × tohum koşuları; her hücre için ortalama ± sd ve %95 güven aralığı döner.
export function runBatch(scenarios, weights, options = {}) {
  // simOptions: rota modu, dış yolculuk payı gibi motor ayarları (tüm koşularda aynı)
  const { densities = DENSITIES, seeds = SEEDS, warmup = 60, measure = 300, onRun = null, simOptions = {} } = options;
  const runs = [], cells = [];
  for (const [name, sc] of Object.entries(scenarios)) {
    for (const [level, rate] of Object.entries(densities)) {
      const cell = [];
      for (const seed of seeds) {
        const summary = new Simulation(sc.graph, weights, { ...simOptions, demandGraph: sc.demandGraph ?? sc.graph, rate, seed, warmup, measure }).run();
        const run = { scenario: name, density: level, ...summary };
        runs.push(run); cell.push(run); onRun?.(run);
      }
      cells.push({ scenario: name, density: level, rate, runs: cell.length,
        meanTravelTimeS: describe(cell.map((r) => r.meanTravelTimeS)),
        meanSpeedKmh: describe(cell.map((r) => r.meanSpeedKmh)),
        meanDelayRatio: describe(cell.map((r) => r.meanDelayRatio)),
        stoppedShare: describe(cell.map((r) => r.stoppedShare)),
        unroutable: describe(cell.map((r) => r.unroutable)),
        reroutes: describe(cell.map((r) => r.reroutes)),
        gridlockRuns: cell.filter((r) => r.gridlock).length });
    }
  }
  return { runs, cells };
}
