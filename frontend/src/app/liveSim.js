// Yalnız CANLI izleme Worker'larında (sim.worker, compare.worker) kurulur; deney ve etki ölçümü Worker'ları bunu çağırmaz.
// Motor dosyaları deney planına özetlenerek (hash) bağlıdır, bu yüzden değiştirilmez; canlı farklar burada eklenir:
//  1) Süre: canlı koşu 30 dk sürer (deney koşuları 60 + 300 sn olarak kalır).
//  2) Varış: araç yolun ortasında kaybolmaz; her yolculuk alan sınırında kesilen bir çıkış yolunda biter (exitSampler).
//     Çıkış kapısı olmayan ağda (ör. araştırma profili) motorun hedefi kalır, araç kaldırıma yanaşıp park eder.
//  3) Giriş: araç içeride belirmez, alan sınırındaki bir yol ucundan girer. İçerideki yer varış yerine uğrak olur: araç
//     durmadan oradan geçip çıkışa gider, iç sokaklar da trafik görür (borderEntry).
//  4) Gövde koruması: araç, çizilen yolunun üstünde başka aracın gövdesi varsa ona göre frenler (bodyGap).
//  5) Kavşağı boş bırakma: çıkacağı yolda yer yoksa ya da dar bağlantıdan karşıdan araç geliyorsa araç çizgide bekler
//     (exitBlocked).
//  Araştırma profili (turnSpeeds kapalı) önerideki modeldir: 2-5 orada uygulanmaz.
//  2-5 canlı koşunun hız ve sürelerini de etkiler; deney ve etki ölçümü Worker'ları bu dosyayı kurmaz, onlar aynı kalır.
import { odWeights } from '../simulation/demand.js';

export const LIVE_WARMUP_S = 60, LIVE_MEASURE_S = 1740, LIVE_TOTAL_S = LIVE_WARMUP_S + LIVE_MEASURE_S;
export const PARK_SHIFT_M = 2.1, PARK_LEAD_M = 18, PARK_END_M = 2, LEAVE_M = 12;
const STUDY_MEASURE_S = 300;

const smooth = u => { const x = Math.min(1, Math.max(0, u)); return { k: x * x * (3 - 2 * x), d: 6 * x * (1 - x) }; };

// Kavşak köşesinde park edilmez: motor yolculuğu yol düğümünde bitirir / başlatır, orada kaldırımda bekleyen araca
// dönen araçlar girer (park eden araç motorda artık yoktur). Çizimde araç dur çizgisinden CORNER_CLEAR_M önce yanaşır,
// kalkan araç kavşaktan CORNER_CLEAR_M ileride ayrılır; fark CORNER_BLEND_M içinde yumuşakça açılır (araç geri gitmez).
// Manevranın sığmadığı kısa sokakta (CORNER_MIN_EDGE_M altı) kaldırıma yanaşma çizilmez.
export const CORNER_CLEAR_M = 8, CORNER_BLEND_M = 20, CORNER_MIN_EDGE_M = 24;

// Çıkmaz sokak sonu: tek komşulu düğüm. Oradan geçen araç olmadığı için uçta park edilebilir; kavşakta, dönemeçte ve
// yolun genişliği / yönü değişen bağlantı noktasında edilemez.
const deadEndCache = new WeakMap();
function deadEnds(graph) {
  let out = deadEndCache.get(graph);
  if (!out) {
    const near = graph.nodes.map(() => new Set());
    for (const e of graph.edges) { near[e.from].add(e.to); near[e.to].add(e.from); }
    deadEndCache.set(graph, out = near.map(n => n.size < 2));
  }
  return out;
}

// Aracın bu kenardaki park durumu: arrive / leave = null (park yok) ya da kavşaktan bırakılacak boşluk (m)
function parkPlan(sim, veh, edge, lane) {
  const { graph } = sim;
  const gap = node => (graph.nodes[node].gateway ? null : deadEnds(graph)[node] ? 0 : edge.length >= CORNER_MIN_EDGE_M ? CORNER_CLEAR_M : null);
  return { // yalnız en sağ şeritte (0); soldaki araç yan şeridin üstünden geçmesin
    arrive: lane === 0 && veh.routeIdx === veh.route.length - 1 ? gap(edge.to) : null,
    leave: lane === 0 && veh.routeIdx === 0 ? gap(edge.from) : null,
  };
}

// Çizilecek konum (kenar başından m)
function drawnPos(plan, veh, edge) {
  const lag = (gap, d) => (gap && d < CORNER_BLEND_M ? gap * (1 - Math.max(0, d) / CORNER_BLEND_M) ** 2 : 0);
  return veh.pos + lag(plan.leave, veh.pos) - lag(plan.arrive, edge.length - veh.pos);
}

// Kaldırıma yanaşma: { off: ek sağa kayma (m), yaw: gövde yönüne eklenecek açı (rad), arriving }
function parkOffset(plan, pos, edge) {
  let best = { off: 0, yaw: 0, arriving: false };
  const room = (edge.length - (plan.arrive ?? 0) - (plan.leave ?? 0)) * 0.8; // kısa sokakta manevra sokağa sığsın
  if (plan.arrive != null) {
    const span = Math.max(1, Math.min(PARK_LEAD_M, room) - PARK_END_M), { k, d } = smooth(1 - (edge.length - plan.arrive - pos - PARK_END_M) / span);
    if (k > 0) best = { off: PARK_SHIFT_M * k, yaw: -Math.atan(PARK_SHIFT_M * d / span), arriving: true };
  }
  if (plan.leave != null) {
    const span = Math.max(1, Math.min(LEAVE_M, room)), { k, d } = smooth(1 - (pos - plan.leave) / span);
    if (PARK_SHIFT_M * k > best.off) best = { off: PARK_SHIFT_M * k, yaw: Math.atan(PARK_SHIFT_M * d / span), arriving: false };
  }
  return best;
}

// ── Varış: çıkış kapıları ──
// Motorun seçtiği hedef içerideyse yerine, kaynaktan ulaşılabilen bir çıkış kapısı geçer: hedefe yakın ve büyük yollar
// daha sık seçilir. Rastgele sayı tüketimi değişmez: aynı tohum aynı kalkışları üretir. Çıkış yoksa null döner.
function exitSampler(sim) {
  const nodes = sim.graph.nodes, exits = [], base = sim.od, reach = new Map();
  const { attraction } = odWeights(sim.graph, new Float64Array(nodes.length).fill(1));
  exits.push(...usableGates(sim.graph, 'exit')); sim.exitList = exits; sim.entrances = usableGates(sim.graph, 'entry');
  if (!exits.length || !sim.entrances.length) return null;
  sim.entryWeight = odWeights(sim.graph, new Float64Array(nodes.length).fill(1)).production; sim.exitVia = new Map();
  return { ...base, sample(u1, u2) {
    const od = base.sample(u1, u2);
    if (!od) return od;
    const [o, d] = od, outside = !!nodes[d].gateway;
    if (exits.includes(d)) { sim.exitVia.delete(`${o}|${d}`); return od; }
    if (!reach.has(o)) reach.set(o, exits.filter(e => e !== o && sim._route(o, e)?.edges.length));
    const list = reach.get(o);
    if (!list.length) return od; // tek girişli alan: çıkışı borderEntry seçer (girdiği yoldan geri çıkar)
    const w = list.map(e => attraction[e] / (100 + Math.hypot(nodes[e].x - nodes[d].x, nodes[e].y - nodes[d].y)));
    let left = ((u2 * 997) % 1) * w.reduce((a, x) => a + x, 0);
    for (let i = 0; i < list.length; i++) if ((left -= w[i]) <= 0 || i === list.length - 1) { sim.exitVia.set(`${o}|${list[i]}`, outside ? null : d); return [o, list[i]]; }
    return null;
  } };
}

// Veride iki kez bulunan sokak (aynı uçlar, aynı çizgi): araçlar iki kopyada üst üste giderdi; hepsi ilk kopyayı kullanır.
const twinCache = new WeakMap();
function firstTwin(graph) {
  let out = twinCache.get(graph);
  if (!out) {
    const seen = new Map();
    out = graph.edges.map((e, i) => {
      const k = `${e.from}|${e.to}`, list = seen.get(k) ?? [], mid = pts => pts[pts.length >> 1];
      const same = list.find(j => { const o = graph.edges[j]; return Math.abs(o.length - e.length) < 2 && (o.level ?? 0) === (e.level ?? 0) && o.pts.length === e.pts.length && Math.hypot(mid(o.pts)[0] - mid(e.pts)[0], mid(o.pts)[1] - mid(e.pts)[1]) < 2; });
      if (same !== undefined) return same;
      seen.set(k, [...list, i]); return i;
    });
    twinCache.set(graph, out);
  }
  return out;
}

// ── Giriş: alan sınırındaki yol uçları ──
// Motorda yolculukların yaklaşık yarısı içeriden başlar. Canlıda bunların INSIDE_SHARE kadarı sınırdan girip o noktadan
// geçerek çıkışa gider, kalanı atlanır: içeri uğrayan araç iki yolculukluk yol yaptığından sokaklardaki toplam trafik
// motordakine yakın kalır. Isınmada (ağ boşken) hepsi girer. FILL_VEHICLES: çizim yük testi bu sayıya içeriden doldurulur.
const INSIDE_SHARE = 0.25, FILL_VEHICLES = 500, FILL_BACKLOG = 6, STUB_M = 12;
const hash01 = x => { const v = Math.sin(x * 12.9898) * 43758.5453; return v - Math.floor(v); };

// Kavşağın hemen dibinde kesilen kapı (STUB_M altı) kullanılmaz: araç orada kavşağın içinde belirir / kaybolur görünürdü
function usableGates(graph, kind) {
  const all = graph.nodes.map((_, i) => i).filter(i => graph.nodes[i].gateway?.[kind]);
  const long = all.filter(i => (kind === 'entry' ? graph.out : graph.inc)[i].some(ei => graph.edges[ei].length >= STUB_M));
  return long.length > 1 ? long : all;
}

// Aracın rotasını sınırdaki girişten kurar: giriş → (varsa) uğrak → çıkış. Kurulamazsa false (araç atlanır).
function borderEntry(sim, veh) {
  const { graph } = sim, u = hash01(veh.created + sim.seed), fromInside = !graph.nodes[veh.origin].gateway?.entry;
  let via = sim.exitVia.get(`${veh.origin}|${veh.dest}`) ?? null;
  if (fromInside) {
    if (sim.t < sim.warmup ? sim.backlog.length > FILL_BACKLOG : u > INSIDE_SHARE) return false;
    via = veh.origin;
  }
  if (!graph.nodes[veh.dest].gateway) via ??= veh.dest;
  if (fromInside || !sim.entrances.includes(veh.origin)) {
    const { nodes } = graph, at = nodes[via ?? veh.origin], list = sim.entrances.filter(e => via != null || e !== veh.dest);
    const w = list.map(e => sim.entryWeight[e] / (100 + Math.hypot(nodes[e].x - at.x, nodes[e].y - at.y)));
    let left = hash01(veh.created * 7 + sim.seed) * w.reduce((a, x) => a + x, 0), k = 0;
    while (k < list.length - 1 && (left -= w[k]) > 0) k++;
    // Seçilen girişten yol yoksa sıradakiler denenir
    const start = list.map((_, i) => list[(k + i) % list.length]).find(e => sim._route(e, via ?? veh.dest)?.edges.length);
    if (start === undefined) return false;
    veh.origin = start;
  }
  const cost = sim.dynamic ? sim._driverCost(veh.id, null) : null;
  let legs = null;
  if (via != null && via !== veh.origin) {
    // Uğraktan sonra önce motorun seçtiği çıkış, oraya yol yoksa öbürleri (giriş yolu dahil) denenir
    const a = sim._path(veh.origin, via, cost);
    if (a?.edges.length) for (const out of [veh.dest, ...sim.exitList]) {
      const b = sim.exitList.includes(out) && out !== via ? sim._path(via, out, cost, a.edges.at(-1)) : null;
      if (b?.edges.length) { legs = [a, b]; veh.dest = out; break; }
    }
  }
  if (!legs) {
    const a = sim.exitList.includes(veh.dest) ? sim._path(veh.origin, veh.dest, cost) : null;
    if (!a?.edges.length) return false;
    legs = [a];
  }
  veh.route = legs.flatMap(l => l.edges); veh.edge = veh.route[0];
  veh.viaIdx = legs.length > 1 ? legs[0].edges.length : 0; // bu kenardan önce uğrağa varılmadı
  veh.freeFlow = Math.max(1, veh.route.reduce((t, ei) => t + graph.edges[ei].freeFlowTime, 0));
  return true;
}

// ── Gövdeler ──
const BODY_L = 4.4, BODY_W = 1.9, CELL_M = 12;
const GUARD_SIDE_M = 0.15, GUARD_STEP_M = 1, GUARD_MAX_M = 22; // yan pay; yol örnekleme aralığı; en uzak bakış
const ENTER_CLEAR_M = 2.5; // kavşağa girmek için önde aranan boş yol (m)
// Karşılıklı bekleme: önünü kesen araç da başka bir gövdeyi bekliyorsa araç STUCK_S, değilse JAM_S sonra RELEASE_S boyunca
// başka koldan gelen gövdeleri görmezden gelir (kilit çözülsün); kendi şeridindeki ve gireceği yoldaki aracı hep görür.
const STUCK_S = 3, JAM_S = 6, RELEASE_S = 4;
const START_CLEAR_M = 1;          // kalkış yerinin çevresinde bırakılan boşluk

const bodyAt = (x, y, h, off, level) => {
  const cos = Math.cos(h), sin = Math.sin(h);
  return { x: x + sin * off - cos * BODY_L / 2, y: y - cos * off - sin * BODY_L / 2, cos, sin, level };
};
const inside = (b, x, y, pad) => {
  const dx = x - b.x, dy = y - b.y;
  return Math.abs(dx * b.cos + dy * b.sin) < BODY_L / 2 + pad && Math.abs(dy * b.cos - dx * b.sin) < BODY_W / 2 + pad;
};
function bodiesOverlap(a, b, pad) {
  const dx = b.x - a.x, dy = b.y - a.y, C = Math.abs(a.cos * b.cos + a.sin * b.sin), S = Math.abs(a.cos * b.sin - a.sin * b.cos);
  return [a, b].every(q => Math.abs(dx * q.cos + dy * q.sin) < BODY_L / 2 * (1 + C) + BODY_W / 2 * S + pad
    && Math.abs(dy * q.cos - dx * q.sin) < BODY_W / 2 * (1 + C) + BODY_L / 2 * S + pad);
}

// Bu adımdaki araç gövdeleri (ekranda çizildiği yerde), hücrelere bölünmüş
function bodyIndex(sim) {
  if (sim._bodies?.tick === sim.tick) return sim._bodies;
  const cells = new Map(), of = new Map(), { data } = sim.positions(), off = sim.lateralOffsets();
  const add = b => { const k = `${Math.floor(b.x / CELL_M)},${Math.floor(b.y / CELL_M)}`, c = cells.get(k); if (c) c.push(b); else cells.set(k, [b]); };
  let i = 0;
  sim.queues.forEach((qs, ei) => qs.forEach((q, l) => { for (const veh of q) {
    const b = bodyAt(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], off[i], sim.graph.edges[ei].level ?? 0);
    b.id = veh.id; b.v = veh.v; b.pos = veh.pos; b.veh = veh; b.edge = ei; b.lane = l; of.set(veh.id, b); add(b); i++;
  } }));
  const near = (x, y, r) => {
    const out = [], n = Math.ceil(r / CELL_M), cx = Math.floor(x / CELL_M), cy = Math.floor(y / CELL_M);
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) for (const o of cells.get(`${cx + a},${cy + b}`) ?? []) if (Math.hypot(o.x - x, o.y - y) < r) out.push(o);
    return out;
  };
  return (sim._bodies = { tick: sim.tick, of, near, add });
}

// Aracın çizilen yolu üzerindeki ilk yabancı gövdeye mesafe ve o gövdenin aynı yöndeki hızı; yoksa null.
// Yalnız kendi ön tamponunun gireceği gövdeye bakılır: yandan girilen araç yoluna devam eder, giren bekler.
function bodyGap(sim, veh, edge) {
  const index = bodyIndex(sim), me = index.of.get(veh.id);
  if (!me) return null;
  const reach = Math.min(GUARD_MAX_M, 6 + veh.v * 1.5 + veh.v * veh.v / (2 * sim.idm.b));
  const nextEi = veh.route[veh.routeIdx + 1];
  const others = index.near(me.x, me.y, reach + BODY_L).filter(b => b.id !== veh.id && b.level === me.level && !(b.edge === edge.index && b.lane === veh.lane && b.pos <= veh.pos)
    && (b.x - me.x) * me.cos + (b.y - me.y) * me.sin > -BODY_L / 2
    && !(veh.passUntil > sim.t && !(b.edge === edge.index && b.lane === veh.lane) && b.edge !== nextEi));
  if (!others.length) return null;
  let next = null, nextLane = 0;
  for (let s = 0; s <= reach; s += GUARD_STEP_M) {
    const pos = veh.pos + s;
    let pt;
    if (pos <= edge.length) pt = sim._drawPoint(veh, edge.index, veh.lane, pos);
    else {
      if (nextEi === undefined || pos - edge.length > sim.graph.edges[nextEi].length) return null;
      if (!next) {
        next = { route: veh.route, routeIdx: veh.routeIdx + 1, fromLane: veh.lane, pos: 0 };
        nextLane = sim._bestLane(nextEi, sim._laneMask(nextEi, veh.route[veh.routeIdx + 2])).lane;
      }
      pt = sim._drawPoint(next, nextEi, nextLane, pos - edge.length);
    }
    const c = Math.cos(pt.heading), n = Math.sin(pt.heading), x = pt.x + n * pt.off, y = pt.y - c * pt.off;
    for (const b of others) for (const w of [0, BODY_W / 2, -BODY_W / 2]) {
      if (inside(b, x + n * w, y - c * w, GUARD_SIDE_M)) return { gap: s, speed: Math.max(0, b.v * (b.cos * c + b.sin * n)), by: b.veh };
    }
  }
  return null;
}

// ── Kavşağı boş bırakma ──
// Araç, çıkacağı yolda gövdesinin sığacağı yer yoksa kavşağa girmez (yoksa kavşağın ortasında kalıp öbür kolları kapatır).
// Araçlar halka hâlinde birbirini bekliyorsa (kilit) halkadaki en küçük kimlikli araç girer; beklenen yol
// BOX_WAIT_S boyunca hiç kıpırdamadıysa da girilir (son güvence; akan kuyrukta uzun beklemek kilit değildir).
const BOX_LOOK_M = 40, LOOP_WAIT_S = 4, BOX_WAIT_S = 60;

// İki kavşak arasındaki kısa sokakta karşılıklı iki araç yan yana sığıyor mu? Sığmıyorsa (keskin kıvrım) ters yöndeki
// kenarın numarası, sığıyorsa -1. Çizilen gövdeler her konum çifti için karşılaştırılır; sonuç kenar başına saklanır.
function narrowTwin(sim, ei) {
  sim._narrow ??= new Map();
  if (sim._narrow.has(ei)) return sim._narrow.get(ei);
  const { edges } = sim.graph, e = edges[ei], dg = sim._drawGeom();
  let twin = -1;
  // İki kavşak payı arasında iki araç boyu düz yol varsa araçlar orada yan yana geçer
  if (e.length - dg.aS[ei] - dg.aE[ei] < 2 * BODY_L && sim.junctionNode[e.from] && sim.junctionNode[e.to]) {
    const back = edges.findIndex(o => o.from === e.to && o.to === e.from && o.wayId === e.wayId && Math.abs(o.length - e.length) < 0.5);
    // Bağlantıya her koldan dönerek girişte ve çıkışta (arka taraf hâlâ bağlantıdayken) gövdenin yerleri
    const bodies = i => {
      const { from, to } = edges[i], out = [];
      const put = (route, routeIdx, pos) => {
        const v = { route, routeIdx, pos, fromLane: 0 }, pt = sim._drawPoint(v, route[routeIdx], 0, pos);
        out.push(bodyAt(pt.x, pt.y, sim._bodyHeading(v, route[routeIdx], 0, pt), pt.off, 0));
      };
      for (const pi of sim.graph.inc[from]) if (edges[pi].from !== to) for (let pos = 0; pos <= edges[i].length; pos += 1) put([pi, i], 1, pos);
      for (const ni of sim.graph.out[to]) if (edges[ni].to !== from) for (let pos = 0; pos <= Math.min(BODY_L, edges[ni].length); pos += 1) put([i, ni], 1, pos);
      return out;
    };
    if (back >= 0) { const other = bodies(back); if (bodies(ei).some(a => other.some(b => bodiesOverlap(a, b, 0)))) twin = back; }
  }
  sim._narrow.set(ei, twin);
  return twin;
}

// Araç, bekleme halkasının parçası ve sırası gelen mi? Her kuyruğun başındaki aracın beklediği kenar izlenir.
function loopTurn(sim, veh, edge) {
  let at = veh.boxOn, least = veh.id;
  for (let n = 0; n < 60 && at != null; n++) {
    if (at === edge.index) return least === veh.id;
    const h = sim.queues[at]?.[0]?.[0];
    if (!h || h.v > 0.1) return false;
    if (h.boxSince != null && h.boxEdge === at) least = Math.min(least, h.id);
    at = h.boxSince != null && h.boxEdge === at ? h.boxOn : h.route[h.routeIdx + 1];
  }
  return false;
}

// Aracın girmek için boşalmasını beklediği kenar; girebiliyorsa -1
function exitBlocked(sim, veh, edge) {
  const nextEi = veh.route[veh.routeIdx + 1];
  if (nextEi === undefined || !sim.junctionNode[edge.to] || veh.boxFree === edge.index) return -1;
  const twin = narrowTwin(sim, nextEi);
  if (twin >= 0 && twin !== edge.index) {
    if (sim.queues[twin].some(q => q.length)) return twin;
    // Bağlantıdan yeni çıkan aracın arka tarafı hâlâ orada olabilir
    if (sim.graph.out[edge.to].some(ei => sim.queues[ei].some(q => q.some(v => v.pos < BODY_L && v.route[v.routeIdx - 1] === twin)))) return twin;
  }
  const need = sim._headOf(nextEi) + BODY_L + sim.idm.s0;
  // Şeritteki son araç şimdi frenlese duracağı yerde bile arkasında yer kalıyorsa girilir
  const full = sim.queues[nextEi].every(q => { const t = q[q.length - 1]; return t && t.pos + t.v * t.v / (2 * sim.idm.b) - sim.idm.length < need; });
  return full ? nextEi : -1;
}

// Base sınıfının canlı türü gibi davranması için prototipe eklenir (her Worker kendi kopyasını yükler)
export function installLiveSim(Simulation) {
  const P = Simulation.prototype;
  if (P.liveInstalled) return;
  P.liveInstalled = true;
  Object.defineProperty(P, 'measure', { configurable: true, get() { return this._measure; }, set(v) { this._measure = v === STUDY_MEASURE_S ? LIVE_MEASURE_S : v; } });
  // positions(), lateralOffsets() ve turnSignals() ile aynı sıra
  const each = (sim, fn) => {
    let i = 0;
    for (let ei = 0; ei < sim.queues.length; ei++) for (let l = 0; l < sim.queues[ei].length; l++) for (const veh of sim.queues[ei][l]) {
      const edge = sim.graph.edges[ei], plan = parkPlan(sim, veh, edge, l), pos = drawnPos(plan, veh, edge);
      fn(i++, parkOffset(plan, pos, edge), veh, pos);
    }
  };
  // Çizim işlevi araçları çizilecek konumlarında görür; motorun konumları hemen ardından aynen geri konur
  const drawn = (sim, draw) => {
    const moved = [];
    each(sim, (i, p, veh, pos) => { if (pos !== veh.pos) moved.push([veh, veh.pos, pos]); });
    try { for (const m of moved) m[0].pos = m[2]; return draw(); }
    finally { for (const m of moved) m[0].pos = m[1]; }
  };
  const { positions, lateralOffsets, turnSignals, _drawPoint, _spawn, _insertFromBacklog, _leader, _path, _junctionAllows, _reroute, guideVehicle } = P;
  // Çizim ölçeği: motorda aynı konumdaki iki araç, geldikleri kola (dönüş eğrisinin boyuna) göre farklı yere çiziliyordu ve
  // kuyrukta üst üste biniyordu. Burada eğri kenarın başındaki ortak bir paya (o başa gelen en kısa eğri kadar), kalan yol
  // herkese aynı ölçekle yayılır.
  const headOf = (sim, ei) => {
    sim._heads ??= new Map();
    if (sim._heads.has(ei)) return sim._heads.get(ei);
    const e = sim.graph.edges[ei], lens = sim.graph.inc[e.from].filter(pi => sim._turnClass(pi, ei) !== 'uturn').map(pi => sim._curve(pi, 0, ei, 0).length);
    const head = Math.max(0.5, Math.min(2 * sim._drawGeom().aS[ei], e.length / 2, ...lens));
    sim._heads.set(ei, head);
    return head;
  };
  P._headOf = function (ei) { return headOf(this, ei); };
  P._drawPoint = function (veh, ei, l, pos = veh.pos) {
    const e = this.graph.edges[ei], dg = this._drawGeom(), aS = dg.aS[ei], inner = Math.max(0, e.length - aS - dg.aE[ei]);
    const x = Math.min(Math.max(pos, 0), e.length), head = headOf(this, ei), rest = (x - head) / (e.length - head);
    const pi = veh.routeIdx > 0 ? veh.route?.[veh.routeIdx - 1] : undefined;
    if (pi !== undefined && this.graph.edges[pi]?.to === e.from) {
      const len = this._curve(pi, veh.fromLane ?? 0, ei, l).length;
      return _drawPoint.call(this, veh, ei, l, (x < head ? len * x / head : len + rest * inner) / (len + inner) * e.length);
    }
    if (x >= head) return _drawPoint.call(this, veh, ei, l, rest * e.length);
    const pt = this._smoothAlong(e, aS * x / head);
    return { x: pt.x, y: pt.y, heading: pt.heading, off: _drawPoint.call(this, veh, ei, l, 0).off };
  };
  P._path = function (...args) {
    const path = _path.apply(this, args);
    if (!this.turnSpeeds) return path;
    const twin = firstTwin(this.graph);
    return path?.edges.some(ei => twin[ei] !== ei) ? { ...path, edges: path.edges.map(ei => twin[ei]) } : path;
  };
  // Önü (dönüş yolu) duran bir araçla kapalıysa araç kavşağa girmez, çizgide bekler
  P._junctionAllows = function (veh, edge, now, atLine) {
    if (!_junctionAllows.call(this, veh, edge, now, atLine)) return false;
    if (this.turnSpeeds && exitBlocked(this, veh, edge) >= 0) return false;
    const body = bodyGap(this, veh, edge);
    return !body || body.gap > ENTER_CLEAR_M || body.speed > 1;
  };
  P._spawn = function (upTo) {
    if (this._exits === undefined) { this._exits = this.turnSpeeds ? exitSampler(this) : null; if (this._exits) this.od = this._exits; }
    const had = this.backlog.length;
    _spawn.call(this, upTo);
    if (!this._exits) return;
    const s = this.stats;
    if (this.measure > 1e8 && !this.filled) { this.filled = this.vehicleCount >= FILL_VEHICLES; return; }
    for (const veh of this.backlog.splice(had)) {
      const outer = !!(this.graph.nodes[veh.origin].gateway || this.graph.nodes[veh.dest].gateway);
      if (borderEntry(this, veh)) this.backlog.push(veh); else { s.arrivals--; if (outer) s.external--; }
    }
  };
  // Uğrağına varmamış araç rotasını değiştirmez (yoksa uğrağı atlayıp kestirme çıkışa giderdi)
  P._reroute = function (veh, now) { if (veh.viaIdx > veh.routeIdx && !veh.guided) veh.nextReroute = now + 5; else _reroute.call(this, veh, now); };
  // Kullanıcının rotası içeride biterse araç son noktadan sonra en yakın çıkışa gider
  P.guideVehicle = function (vid, waypoints) {
    const r = guideVehicle.call(this, vid, waypoints);
    if (!r.ok || !this._exits) return r;
    const veh = this.queues.flat(2).find(v => v.id === vid), at = veh.dest;
    if (this.graph.nodes[at].gateway?.exit) return r;
    const out = this.exitList.map(e => [e, this._path(at, e, null, veh.route.at(-1))]).filter(([, p]) => p?.edges.length).sort((a, b) => a[1].time - b[1].time)[0];
    if (out) { veh.route.push(...out[1].edges); veh.dest = out[0]; }
    return r;
  };
  P._insertFromBacklog = function (now) {
    if (!this.backlog.length) return;
    if (!this.turnSpeeds) { _insertFromBacklog.call(this, now); return; }
    const index = bodyIndex(this), ready = [], wait = [];
    for (const veh of this.backlog) {
      const ei = veh.route[0], edge = this.graph.edges[ei], plan = parkPlan(this, { ...veh, pos: 0, routeIdx: 0 }, edge, 0);
      const pos = plan.leave ?? 0, pt = this._drawPoint(veh, ei, 0, pos), side = parkOffset({ arrive: null, leave: plan.leave }, pos, edge).off;
      const body = bodyAt(pt.x, pt.y, pt.heading, pt.off + side, edge.level ?? 0);
      if (index.near(body.x, body.y, 8).some(b => b.level === body.level && bodiesOverlap(body, b, START_CLEAR_M))) wait.push(veh);
      else { ready.push(veh); index.add(body); }
    }
    this.backlog = ready;
    _insertFromBacklog.call(this, now);
    this.backlog = wait.length ? [...this.backlog, ...wait].sort((a, b) => a.id - b.id) : this.backlog;
    this._bodies = null; // yeni giren araçlar da görülsün
  };
  P._leader = function (veh, k, queue, edge) {
    let lead = _leader.call(this, veh, k, queue, edge);
    // Çıkışı dolu kavşak: dur çizgisi engeldir (motorun kırmızı ışıktaki duruşuyla aynı pay)
    const line = edge.length - veh.pos + this.idm.s0 - 0.5;
    if (this.turnSpeeds && k === 0) {
      if (veh.boxEdge !== edge.index) { veh.boxEdge = edge.index; veh.boxSince = null; }
      const on = line < lead.gap && line < BOX_LOOK_M ? exitBlocked(this, veh, edge) : -1;
      if (on >= 0) {
        lead = { gap: Math.max(line, 0), speed: 0 };
        veh.boxOn = on;
        if (veh.v < 0.1) veh.boxSince ??= this.t;
        const waited = veh.boxSince == null ? 0 : this.t - veh.boxSince;
        const tail = this.queues[on][0].at(-1), key = `${on}|${tail?.id}|${tail?.pos.toFixed(0)}`;
        if (veh.boxKey !== key) { veh.boxKey = key; veh.boxStill = this.t; }
        if (this.t - veh.boxStill > BOX_WAIT_S || (waited > LOOP_WAIT_S && loopTurn(this, veh, edge))) veh.boxFree = edge.index;
      }
    }
    const body = this.turnSpeeds ? bodyGap(this, veh, edge) : null;
    if (!body || body.gap >= lead.gap) { veh.heldSince = null; return lead; }
    if (veh.v > 0.1) veh.heldSince = null;
    else if ((veh.heldSince ??= this.t) + (body.by.heldSince != null ? STUCK_S : JAM_S) + (veh.id % 5) * 0.4 < this.t) { veh.passUntil = this.t + RELEASE_S; veh.heldSince = null; }
    return body;
  };
  P.positions = function (target) { const r = drawn(this, () => positions.call(this, target)); each(this, (i, p) => { r.data[i * 4 + 2] += p.yaw; }); return r; };
  P.lateralOffsets = function (target) { const out = drawn(this, () => lateralOffsets.call(this, target)); each(this, (i, p) => { out[i] += p.off; }); return out; };
  P.turnSignals = function (target) { const out = turnSignals.call(this, target); each(this, (i, p) => { if (p.off > 0.05) out[i] = p.arriving ? 2 : 1; }); return out; };
}
