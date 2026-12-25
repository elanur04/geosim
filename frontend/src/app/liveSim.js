// Yalnız CANLI izleme Worker'larında (sim.worker, compare.worker) kurulur; deney ve etki ölçümü Worker'ları bunu çağırmaz.
// Motor dosyaları deney planına özetlenerek (hash) bağlıdır, bu yüzden değiştirilmez; canlı farklar burada eklenir:
//  1) Süre: canlı koşu 30 dk sürer (deney koşuları 60 + 300 sn olarak kalır).
//  2) Varış: araç yolun ortasında kaybolmaz; her yolculuk alan sınırında kesilen bir çıkış yolunda biter (exitSampler).
//     Çıkış kapısı olmayan ağda (ör. araştırma profili) motorun hedefi kalır, araç kaldırıma yanaşıp park eder.
//  3) Kalkış: içeriden çıkan araç kavşakta değil, sığacağı bir sokağın kenarında ve yer boşken belirir (trimStart, startClear).
//  4) Gövde koruması: araç, çizilen yolunun üstünde başka aracın gövdesi varsa ona göre frenler (bodyGap).
//  Araştırma profili (turnSpeeds kapalı) önerideki modeldir: 2-4 orada uygulanmaz.
//  2-4 canlı koşunun hız ve sürelerini de etkiler; deney ve etki ölçümü Worker'ları bu dosyayı kurmaz, onlar aynı kalır.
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
  nodes.forEach((n, i) => { if (n.gateway?.exit) exits.push(i); });
  if (!exits.length) return null;
  return { ...base, sample(u1, u2) {
    const od = base.sample(u1, u2);
    if (!od || nodes[od[1]].gateway?.exit) return od;
    const [o, d] = od;
    if (!reach.has(o)) reach.set(o, exits.filter(e => e !== o && sim._route(o, e)?.edges.length));
    const list = reach.get(o), w = list.map(e => attraction[e] / (100 + Math.hypot(nodes[e].x - nodes[d].x, nodes[e].y - nodes[d].y)));
    let left = ((u2 * 997) % 1) * w.reduce((a, x) => a + x, 0);
    for (let i = 0; i < list.length; i++) if ((left -= w[i]) <= 0 || i === list.length - 1) return [o, list[i]];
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

// ── Kalkış ──
// Rotanın başındaki kısa / çok şeritli parçalar atlanır: araç, kenarına yanaşılabilen ilk sokaktan yola çıkar.
function trimStart(graph, veh) {
  if (graph.nodes[veh.origin].gateway) return;
  const fits = one => veh.route.findIndex(ei => { const e = graph.edges[ei]; return e.length >= CORNER_MIN_EDGE_M && (!one || (e.lanes | 0) <= 1); });
  let k = fits(true);
  if (k < 0) k = fits(false);
  if (k <= 0) return;
  for (const ei of veh.route.slice(0, k)) veh.freeFlow -= graph.edges[ei].freeFlowTime;
  veh.freeFlow = Math.max(veh.freeFlow, 1);
  veh.route.splice(0, k); veh.edge = veh.route[0]; veh.origin = graph.edges[veh.route[0]].from;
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
  const { positions, lateralOffsets, turnSignals, _drawPoint, _spawn, _insertFromBacklog, _leader, _path, _junctionAllows } = P;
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
    const body = bodyGap(this, veh, edge);
    return !body || body.gap > ENTER_CLEAR_M || body.speed > 1;
  };
  P._spawn = function (upTo) {
    if (this._exits === undefined) { this._exits = this.turnSpeeds ? exitSampler(this) : null; if (this._exits) this.od = this._exits; }
    const had = this.backlog.length;
    _spawn.call(this, upTo);
    if (this._exits) for (let i = had; i < this.backlog.length; i++) trimStart(this.graph, this.backlog[i]);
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
    const lead = _leader.call(this, veh, k, queue, edge);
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
