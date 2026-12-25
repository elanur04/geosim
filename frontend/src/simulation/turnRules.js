// Kavşakta hangi hareketin yapılabileceği (rota ve araç davranışı için trafik kuralları).
//
// Yasak (rota bu hareketi hiç kullanmaz):
//  - OSM dönüş yasakları (type=restriction, düğüm üzerinden): no_* hareketi yasaktır; only_* varsa o yaklaşımdan
//    yalnız belirtilen harekete izin vardır.
//  - Otoyol: otoyoldan bağlantı yolu (motorway_link) ya da ekspres yol (trunk) dışında bir yola doğrudan çıkılmaz,
//    bağlantı yolu dışından otoyola doğrudan girilmez.
//  - Geri dönüş (U): yolun ortasında (kavşak olmayan düğümde), otoyol / ekspres yol / ana arterlerde ve tek yönlü
//    yoldan yasak. Çıkmaz sokağın sonunda serbesttir (başka çıkış yoktur).
// Caydırıcı (yalnız başka yol yoksa): ara sokak kavşaklarında geri dönüş (gerçekte ancak manevrayla yapılır).
export const SOFT_UTURN_PENALTY_S = 300;
const MOTORWAY_FRIENDS = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link']);
const MAJOR_RANK = 3; // tertiary ve üstü: kavşakta geri dönüş yok

const deg = (r) => r * 180 / Math.PI;
function angleDiff(a, b) { let d = deg(b - a) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; }
// Kenarın ucundaki yön: uçtan ~8 m içerideki köşeye göre (küçük kıvrımlar yanıltmasın)
function heading(pts, fromEnd) {
  const n = pts.length, step = fromEnd ? -1 : 1, p = fromEnd ? pts[n - 1] : pts[0];
  let k = fromEnd ? n - 2 : 1;
  while (k + step >= 0 && k + step < n && Math.hypot(pts[k][0] - p[0], pts[k][1] - p[1]) < 8) k += step;
  const o = pts[k];
  return fromEnd ? Math.atan2(p[1] - o[1], p[0] - o[0]) : Math.atan2(o[1] - p[1], o[0] - p[0]);
}

const cache = new WeakMap();

// Etiketteki hareket (left_turn, right_turn, straight_on, u_turn, entry, exit) ile dönüş açısı (sola pozitif) uyuşuyor mu
function fits(kind, d) {
  if (kind === 'left_turn') return d > 20 && d <= 170;
  if (kind === 'right_turn') return d < -20 && d >= -170;
  if (kind === 'straight_on') return Math.abs(d) <= 60;
  if (kind === 'u_turn') return Math.abs(d) > 120;
  return true;
}

// graph → { penalty(inEi, outEi): 0 | ek saniye | Infinity, forbidden(inEi, outEi): null | neden, count }
export function movementRules(graph) {
  if (cache.has(graph)) return cache.get(graph);
  const { nodes, edges, out, inc } = graph;
  const neighbours = nodes.map((_, i) => new Set([...out[i].map((e) => edges[e].to), ...inc[i].map((e) => edges[e].from)]).size);
  const inH = Float64Array.from(edges, (e) => heading(e.pts, true)), outH = Float64Array.from(edges, (e) => heading(e.pts, false));
  // Dönüş yasakları: "inEi>outEi" → yasak; only_*: inEi → yalnız izinli çıkışlar
  const banned = new Set(), only = new Map();
  let count = 0;
  const osmNode = (i) => (typeof nodes[i].id === 'string' && nodes[i].id.startsWith('n') ? nodes[i].id.slice(1) : null);
  edges.forEach((e, ei) => {
    if (!e.restrictions?.length) return;
    const via = osmNode(e.to);
    if (via == null) return;
    for (const r of e.restrictions) {
      if (String(r.via) !== via) continue;
      // Yol düğümün içinden geçiyorsa (iki yaklaşım) yasak, hareket yönü etiketle uyuşan yaklaşıma uygulanır
      const want = String(r.kind).replace(/^(no|only)_/, '');
      const targets = out[e.to].filter((oi) => String(edges[oi].osmId) === String(r.to) && fits(want, angleDiff(inH[ei], outH[oi])));
      if (!targets.length) continue;
      count++;
      if (String(r.kind).startsWith('only_')) { if (!only.has(ei)) only.set(ei, new Set()); targets.forEach((t) => only.get(ei).add(t)); }
      else if (String(r.kind).startsWith('no_')) targets.forEach((t) => banned.add(`${ei}>${t}`));
    }
  });
  const isUturn = (a, b) => {
    const A = edges[a], B = edges[b];
    if (A.from === B.to && A.to === B.from && A.wayId === B.wayId) return true;
    return Math.abs(angleDiff(inH[a], outH[b])) > 150;
  };
  const forbidden = (a, b) => {
    const A = edges[a], B = edges[b];
    if (banned.has(`${a}>${b}`)) return 'restriction';
    const o = only.get(a);
    if (o && !o.has(b)) return 'restriction';
    if ((A.highway === 'motorway' && !MOTORWAY_FRIENDS.has(B.highway)) || (B.highway === 'motorway' && !MOTORWAY_FRIENDS.has(A.highway))) return 'motorway';
    if (isUturn(a, b) && neighbours[A.to] > 1) {
      if (neighbours[A.to] < 3) return 'uturn';                    // yolun ortası
      if (Math.max(A.rank, B.rank) >= MAJOR_RANK) return 'uturn';  // ana yol / otoyol
      if (!(A.from === B.to && A.to === B.from)) return 'uturn';   // tek yönlü yoldan karşı yöne (bölünmüş yol)
    }
    return null;
  };
  const penalty = (a, b) => {
    if (forbidden(a, b)) return Infinity;
    return isUturn(a, b) && neighbours[edges[a].to] > 1 ? SOFT_UTURN_PENALTY_S : 0;
  };
  const rules = { forbidden, penalty, count, isUturn };
  cache.set(graph, rules);
  return rules;
}
