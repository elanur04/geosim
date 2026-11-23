// Deterministik, sabit zaman adımlı (dt = 0,1 s) mikroskobik trafik simülasyonu.
//
// Model özeti
//  - Araçlar Poisson süreciyle gelir; kaynak/hedef düğümleri bina ağırlıklarıyla, alan sınırındaki dış
//    bağlantı kapıları ise yol sınıfı × şerit sayısıyla orantılı seçilir (iç, gelen, giden ve transit yolculuklar).
//  - Rota seçimi (routing: 'dynamic', SUMO rerouting cihazına benzer):
//      · kenar seyahat süresi tahmini, kenardaki araçların gözlenen hızlarından üstel hareketli ortalamayla güncellenir;
//      · her sürücü kenar sürelerini kendine özgü ±%perceptionNoise algı katsayısıyla görür (eksik bilgi / tercih farkı);
//      · araç ağa girerken ve yolda `rerouteInterval` saniyede bir güncel tahminlerle rotasını yeniden hesaplar.
//    routing: 'static' önceki davranıştır (serbest akış süresiyle bir kez Dijkstra); karşılaştırma için korunur.
//  - Şeritler: her yönlü kenarın `edge.lanes` paralel şeridi vardır, her şerit ayrı bir araç kuyruğudur.
//    Araç kenara girerken en çok boş yeri olan şeridi seçer; kenar boyunca şerit değiştirmez (dönüş şeridi
//    ve şerit değiştirme modeli yok). Şerit düşümünde (2 → 1) araçlar boşluk buldukça birleşir.
//  - Araç takibi IDM ile; önde araç yoksa rota boyunca en fazla 150 m / 6 kenar ileriye bakılır.
//  - Kavşak (en az 3 farklı komşusu olan düğüm), junctionControl: 'rules' (varsayılan, junctions.js):
//      · sinyalli kavşak: kırmızı/sarıda dur çizgisi engeldir (sarıda güvenle duramayan geçer); yeşilde
//        sola dönen araç karşıdan gelen akışa yol verir;
//      · sinyalsiz: ana yol önceliği, eş sınıfta sağdan gelen önceliği, sola dönen karşıdan gelene,
//        aynı yola birleşmede düşük sınıflı yol verir. Yol veren araç kritik zaman boşluğu arar;
//      · şerit başına boşalma aralığı: öncelikli/yeşil 2 sn, yol veren 3 sn; kesişen akıştan geçen araç
//        kavşak alanını kısa süre meşgul eder.
//    junctionControl: 'simple' eski modeldir (düğüm başına şerit kapısı, `nodeHeadway` aralık; sınıfı yüksek
//    olan önce geçer, kural yok). Yolun bölündüğü ara düğümlerde (≤ 2 komşu) hiçbir denetim yoktur.
//    Dönüş hızı modeli yok.
//  Kaynak/hedef ve varış zamanları iki ayrı Mulberry32 akışından gelir; böylece senaryolar aynı
//  talep dizisiyle karşılaştırılır (ortak rastgele sayılar).
import { IDM_DEFAULTS, idmAcceleration } from './idm.js';
import { mulberry32, deriveSeed, exponential } from './rng.js';
import { makeOdSampler, DEFAULT_EXTERNAL_SHARE } from './demand.js';
import { shortestRoute } from './routing.js';
import { makeProjection, pointAlong } from './geo.js';
import { laneOffset, groupOffset, LANE_WIDTH_M } from '../app/laneGeometry.js';
import { JUNCTION_DEFAULTS, classifyJunctions, signalState, relation, turnOf, endHeading, startHeading } from './junctions.js';

export const DT = 0.1;
export const DENSITIES = Object.freeze({ low: 0.15, medium: 0.35, high: 0.6 }); // araç/s (başlangıç değerleri)
const LOOKAHEAD_M = 150, LOOKAHEAD_EDGES = 6, ENTRY_MIN_GAP = 1.0, GRIDLOCK_SECONDS = 60;
// Dinamik rota varsayılanları. Kenar süresi tahmini 1 sn'de bir güncellenir; α = 1 / ADAPT_WINDOW_S
// (yaklaşık son 30 sn'nin ağırlıklı ortalaması). Duran araçlar sonsuz süre üretmesin diye gözlenen hız
// serbest akış hızının en az %10'u sayılır (kenar süresi en fazla 10 × serbest akış).
export const ROUTING_DEFAULTS = Object.freeze({ routing: 'dynamic', rerouteInterval: 30, perceptionNoise: 0.2, adaptWindow: 30, uTurnPenalty: 60 });
const MIN_SPEED_SHARE = 0.1;
// Bu hızın üstündeyken çizgide zorla durdurulan araç "ani durma" sayılır (m/sn ≈ 11 km/sa)
const HARD_STOP_SPEED = 3;
// Yol veren araç, konforlu duruş mesafesine bu kadar metre kala yaklaşan akışı değerlendirmeye başlar
const YIELD_ZONE_M = 15;
// Boşluğu kabul eden sürücü bu süre boyunca kararına bağlı kalır (yalnız çok yakın araca karşı durur)
const ACCEPT_HOLD_S = 3;
const STOP_LINE_MARGIN_M = 0.5;

// (tohum, araç, kenar) -> [0, 1) sabit değer; RNG akışlarını tüketmez, böylece senaryolar aynı talebi görür.
function hash01(a, b, c) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
// Çizimde araçlar kavşak merkezine kadar sürülmez: kenarın iki ucundan bu kadar metre içeride gösterilir
// (dik yollardan gelip kavşakta bekleyen araçlar aynı noktada üst üste binmesin). Yalnız görselleştirme.
const DRAW_INSET_M = 4.0, DRAW_INSET_SHARE = 0.2;

export class Simulation {
  constructor(graph, weights, options = {}) {
    const { rate = DENSITIES.medium, seed = 202601, warmup = 60, measure = 300, dt = DT, nodeHeadway = 2.0,
      idm = IDM_DEFAULTS, externalShare = DEFAULT_EXTERNAL_SHARE, demandGraph = graph } = options;
    this.graph = graph; this.rate = rate; this.seed = seed; this.warmup = warmup; this.measure = measure;
    this.dt = dt; this.nodeHeadway = nodeHeadway; this.idm = { ...IDM_DEFAULTS, ...idm };
    this.routingCfg = { ...ROUTING_DEFAULTS };
    for (const k of Object.keys(ROUTING_DEFAULTS)) if (options[k] !== undefined) this.routingCfg[k] = options[k];
    this.dynamic = this.routingCfg.routing === 'dynamic';
    // Talep (kaynak/hedef) temel ağa (S0) göre üretilir: senaryolar aynı yolculuk kümesini görür.
    // Senaryo ağında rotası olmayan yolculuk 'ulaşılamaz' sayılır, başka bir hedefle değiştirilmez.
    this.od = makeOdSampler(demandGraph, weights, { externalShare });
    this.edgeTime = Float64Array.from(graph.edges, (e) => e.freeFlowTime); // güncel kenar süresi tahmini (sn)
    this.nextAdapt = 1;
    this.rngArrival = mulberry32(deriveSeed(seed, 0));
    this.rngOd = mulberry32(deriveSeed(seed, 1));
    this.t = 0; this.tick = 0;
    this.nextArrival = exponential(this.rngArrival, rate);
    // kenar -> şerit -> araçlar (öndeki araç 0. indekste)
    this.queues = graph.edges.map((e) => Array.from({ length: Math.max(1, e.lanes | 0) }, () => []));
    this.backlog = [];                                  // ağa girmeyi bekleyen araçlar (FIFO)
    // Kavşak denetimi
    this.junctionCfg = { ...JUNCTION_DEFAULTS };
    for (const k of Object.keys(JUNCTION_DEFAULTS)) if (options[k] !== undefined) this.junctionCfg[k] = options[k];
    if (options.junctionControl !== undefined) this.junctionCfg.control = options.junctionControl;
    this.rules = this.junctionCfg.control === 'rules';
    if (this.rules) {
      this.jx = classifyJunctions(graph, this.junctionCfg);
      this.laneFreeAt = graph.edges.map((e) => new Float64Array(Math.max(1, e.lanes | 0)));
      this.inHeading = Float64Array.from(graph.edges, endHeading);
      this.outHeading = Float64Array.from(graph.edges, startHeading);
    }
    // Basit model: düğüm -> şerit kapısı başına serbest kalma zamanı; ara düğümlerde ve kurallı modelde null
    this.gates = graph.nodes.map((_, i) => {
      if (this.rules) return null;
      const neighbours = new Set([...graph.out[i].map((ei) => graph.edges[ei].to), ...graph.inc[i].map((ei) => graph.edges[ei].from)]);
      if (neighbours.size <= 2) return null;
      return new Float64Array(Math.max(1, ...graph.inc[i].map((ei) => graph.edges[ei].lanes | 0)));
    });
    // Çizim: kenarın karşı yönü (aynı yol, ters uçlar) varsa çift yönlü; şeritler sağ yarıda, yoksa ortalı
    const twin = new Set(graph.edges.map((e) => `${e.wayId}|${e.from}|${e.to}`));
    this.twoWay = graph.edges.map((e) => twin.has(`${e.wayId}|${e.to}|${e.from}`));
    this.routeCache = new Map();
    this.nextId = 1; this.projection = makeProjection(graph.origin.lon0, graph.origin.lat0);
    this.stats = { arrivals: 0, unroutable: 0, entered: 0, completedAll: 0, overlaps: 0, gridlockSeconds: 0, gridlock: false,
      completed: 0, sumTravel: 0, sumFree: 0, sumDistance: 0, sumQueue: 0, queued: 0,
      speedSum: 0, vehicleTicks: 0, stoppedTicks: 0, delayRatioSum: 0, reroutes: 0, external: 0, through: 0, hardStops: 0 };
    this.stoppedStreak = 0;
  }

  get vehicleCount() { let n = 0; for (const qs of this.queues) for (const q of qs) n += q.length; return n; }
  get finished() { return this.t >= this.warmup + this.measure - 1e-9; }

  // Kenar başına tüm araçlar (şeritler birleştirilmiş); yoğunluk boyaması ve dış araçlar için.
  edgeVehicles() { return this.queues.map((qs) => (qs.length === 1 ? qs[0] : qs.flat())); }
  get lanes() { return this.edgeVehicles(); } // geriye uyumluluk

  _route(o, d) {
    const key = o * this.graph.nodes.length + d;
    if (!this.routeCache.has(key)) this.routeCache.set(key, shortestRoute(this.graph, o, d));
    return this.routeCache.get(key);
  }

  // Sürücünün algıladığı kenar maliyeti: güncel tahmin × kişisel algı katsayısı (+ geri dönüş cezası).
  _driverCost(vid, fromEdge) {
    const { perceptionNoise, uTurnPenalty } = this.routingCfg, g = this.graph, prev = fromEdge == null ? null : g.edges[fromEdge];
    return (ei) => {
      let c = this.edgeTime[ei] * (1 + perceptionNoise * (2 * hash01(this.seed, vid, ei) - 1));
      if (prev) { const e = g.edges[ei]; if (e.from === prev.to && e.to === prev.from && e.wayId === prev.wayId) c += uTurnPenalty; }
      return c;
    };
  }

  _spawn(upTo) {
    while (this.nextArrival < upTo) {
      // Her varış tam iki OD sayısı tüketir: senaryolar arasında aynı talep dizisi korunur.
      const od = this.od.sample(this.rngOd(), this.rngOd());
      const created = this.nextArrival;
      this.nextArrival += exponential(this.rngArrival, this.rate);
      this.stats.arrivals++;
      const ref = od ? this._route(od[0], od[1]) : null; // serbest akış referansı (gecikme oranı için)
      if (!ref || !ref.edges.length) { this.stats.unroutable++; continue; }
      const id = this.nextId++, [origin, dest] = od;
      const route = this.dynamic ? (shortestRoute(this.graph, origin, dest, this._driverCost(id, null)) ?? ref) : ref;
      const gw = this.graph.nodes;
      if (gw[origin].gateway || gw[dest].gateway) this.stats.external++;
      if (gw[origin].gateway && gw[dest].gateway) this.stats.through++;
      this.backlog.push({ id, origin, dest, route: [...route.edges], routeIdx: 0, lane: 0, pos: 0, v: 0, created, entered: NaN,
        freeFlow: ref.time, traveled: 0, distance: 0, waitSince: null, edge: route.edges[0],
        nextReroute: Infinity });
    }
  }

  // Kenar süresi tahminlerini gözlenen hızlarla güncelle (üstel hareketli ortalama).
  _adaptEdgeTimes() {
    const g = this.graph, alpha = Math.min(1, 1 / this.routingCfg.adaptWindow);
    for (let ei = 0; ei < this.queues.length; ei++) {
      const e = g.edges[ei];
      let obs = e.freeFlowTime, sum = 0, n = 0;
      for (const q of this.queues[ei]) for (const veh of q) { sum += veh.v; n++; }
      if (n) obs = Math.max(e.freeFlowTime, e.length / Math.max(sum / n, e.speed * MIN_SPEED_SHARE));
      this.edgeTime[ei] += alpha * (obs - this.edgeTime[ei]);
    }
  }

  // Yolda yeniden rotalama: mevcut kenarın sonundaki düğümden hedefe güncel maliyetlerle.
  _reroute(veh, now) {
    veh.nextReroute = now + this.routingCfg.rerouteInterval;
    if (veh.routeIdx + 1 >= veh.route.length) return;
    const cur = veh.route[veh.routeIdx], from = this.graph.edges[cur].to;
    if (from === veh.dest) return;
    const r = shortestRoute(this.graph, from, veh.dest, this._driverCost(veh.id, cur));
    if (!r || !r.edges.length) return;
    const old = veh.route.slice(veh.routeIdx + 1);
    if (old.length === r.edges.length && old.every((ei, i) => ei === r.edges[i])) return;
    veh.route.length = veh.routeIdx + 1; veh.route.push(...r.edges);
    this.stats.reroutes++;
  }

  // Kenara girecek araç için en uygun şerit: kuyruğun sonundaki aracı en ileride olan (boş şerit en iyisi).
  // Eşitlikte küçük indeks (sağ şerit) seçilir; sonuç deterministiktir.
  _bestLane(ei) {
    const qs = this.queues[ei];
    let lane = 0, tail = null;
    for (let l = 0; l < qs.length; l++) {
      const q = qs[l], last = q.length ? q[q.length - 1] : null;
      if (!last) return { lane: l, tail: null };
      if (!tail || last.pos > tail.pos) { lane = l; tail = last; }
    }
    return { lane, tail };
  }

  // Rotanın idx. kenarının başından, rota boyunca ilk aracın arka tamponuna olan net mesafe, o aracın hızı ve
  // idx. kenarda girilecek şerit. Her kenarda aracın gireceği (en boş) şerit esas alınır.
  // Kısa kenarlarda öndeki araç bir sonraki kenarda olabilir; yalnız aynı kenara bakmak araçları üst üste bindirir.
  _clearAhead(route, idx) {
    let dist = 0, entryLane = 0;
    for (let j = idx, n = 0; j < route.length && n < LOOKAHEAD_EDGES && dist < LOOKAHEAD_M; j++, n++) {
      const { lane, tail } = this._bestLane(route[j]);
      if (j === idx) entryLane = lane;
      if (tail) return { gap: dist + tail.pos - this.idm.length, speed: tail.v, lane: entryLane };
      dist += this.graph.edges[route[j]].length;
    }
    return { gap: Infinity, speed: Infinity, lane: entryLane };
  }

  // Aracın kenar sonundaki kavşak kapısı (ara düğümde null)
  _gate(edge, lane) {
    const gate = this.gates[edge.to];
    return gate ? { gate, slot: Math.min(lane, gate.length - 1) } : null;
  }

  // ── Kavşak kuralları ('rules') ──────────────────────────────────────────────────────────

  // Rotada `idx` kenarından sonra denetimi (kümeyi) terk eden kenar; rota kümede biterse null
  _exitEdge(route, idx, ctl) {
    for (let j = idx + 1; j < route.length; j++) if (!ctl.nodes.has(this.graph.edges[route[j]].to)) return route[j];
    return null;
  }

  // Aracın bu yaklaşımdaki hareketi: çıkış kenarı ve dönüş yönü
  _movement(route, idx, ctl, approach) {
    const exit = this._exitEdge(route, idx, ctl);
    if (exit == null) return null;
    return { exit, turn: turnOf(ctl.approaches[approach].heading, this.outHeading[exit]) };
  }

  // X (yaklaşım a, hareket mv) ile b yaklaşımındaki Y (hareket my) arasında X'in yol vermesi gerekir mi?
  _yieldsTo(ctl, a, mv, b, my) {
    const A = ctl.approaches[a], B = ctl.approaches[b], rel = relation(A.heading, B.heading);
    const xLeft = mv.turn === 'left' || mv.turn === 'uturn', yLeft = my.turn === 'left' || my.turn === 'uturn';
    if (ctl.type === 'signal') return rel === 'opposite' && xLeft && !yLeft; // yeşilde sola dönüş karşıdan gelene
    if (rel === 'left' || rel === 'right') return B.rank > A.rank || (B.rank === A.rank && rel === 'right');
    if (rel === 'opposite') return xLeft && !yLeft && B.rank >= A.rank;
    return my.exit === mv.exit && B.rank > A.rank; // aynı yönden birleşme
  }

  // Yaklaşan ve X'in yol vermesi gereken bir araç kritik boşluktan yakın mı?
  _mustYield(veh, ctl, a, mv, gapS) {
    for (let b = 0; b < ctl.approaches.length; b++) {
      if (b === a) continue;
      const B = ctl.approaches[b];
      if (ctl.type === 'signal' && signalState(ctl, b, this.t) === 'R') continue; // kırmızıda bekleyen akış yok sayılır
      for (const { edge: fe, extra } of B.feeders) {
        const fEdge = this.graph.edges[fe];
        for (const q of this.queues[fe]) {
          // Kavşağa en yakın araç kuyruğun başıdır; başka araç daha uzakta
          const y = q[0];
          if (!y) continue;
          const dist = fEdge.length - y.pos + extra;
          if (dist / Math.max(y.v, 0.1) >= gapS) continue;
          if (y.v < 0.5 && dist < 3) continue; // çizgide bekleyen araç yaklaşmıyor (o da yol veriyor ya da tıkalı)
          let p = y.routeIdx; while (p < y.route.length && y.route[p] !== B.edge) p++;
          if (p >= y.route.length - 1) continue; // bu yaklaşımdan kavşağa girmeyecek
          const my = this._movement(y.route, p, ctl, b);
          if (my && this._yieldsTo(ctl, a, mv, b, my)) return true;
        }
      }
    }
    return false;
  }

  // Araç şimdi kavşağa girebilir mi? atLine: kenar sonunda karar anı (çizgiye hızla gelen araç "taahhütlü")
  _junctionAllows(veh, edge, now, atLine) {
    const ec = this.jx.edgeControl[edge.index];
    if (!ec || ec === 'internal') return true;
    const { control: ctl, approach: a } = ec, committed = atLine && veh.v > HARD_STOP_SPEED;
    if (this.laneFreeAt[edge.index][veh.lane] > now) return false;
    if (ctl.type === 'signal') {
      const st = signalState(ctl, a, now);
      if (st === 'R' || (st === 'Y' && !committed)) return false;
    } else if (ctl.blockedUntil[a] > now && !committed) return false;
    const mv = this._movement(veh.route, veh.routeIdx, ctl, a);
    if (!mv) return true;
    const accepted = veh.acceptCtl === ctl.id && veh.acceptUntil > now;
    return !this._mustYield(veh, ctl, a, mv, committed || accepted ? this.junctionCfg.committedGap : this.junctionCfg.criticalGap);
  }

  // Yaklaşırken dur çizgisi engel mi? (kırmızı; durabilecekken sarı; yol verme bölgesinde yol vermek gerekiyorsa;
  // varışta şerit boşalma aralığı ya da kavşak alanı dolu olacaksa)
  _junctionObstacle(veh, edge, dist) {
    const ec = this.jx.edgeControl[edge.index];
    if (!ec || ec === 'internal') return false;
    const { control: ctl, approach: a } = ec, arrival = this.t + dist / Math.max(veh.v, 0.5);
    if (this.laneFreeAt[edge.index][veh.lane] > arrival) return true;
    const stopDist = veh.v * veh.v / (2 * this.idm.b);
    if (ctl.type === 'signal') {
      const st = signalState(ctl, a, this.t);
      if (st === 'R') return true;
      if (st === 'Y') return dist >= stopDist;
    } else if (ctl.blockedUntil[a] > arrival) return true;
    if (dist > stopDist + YIELD_ZONE_M) return false; // yol verme kararı çizgiye yaklaşınca verilir
    const mv = this._movement(veh.route, veh.routeIdx, ctl, a);
    if (!mv) return false;
    // Boşluk kabul edildiyse karar tutulur; yalnız çok yakın araç (committedGap) kararı bozar
    const accepted = veh.acceptCtl === ctl.id && veh.acceptUntil > this.t;
    const yieldNow = this._mustYield(veh, ctl, a, mv, accepted ? this.junctionCfg.committedGap : this.junctionCfg.criticalGap);
    if (!yieldNow && !accepted) { veh.acceptCtl = ctl.id; veh.acceptUntil = this.t + ACCEPT_HOLD_S; }
    if (yieldNow) veh.acceptCtl = null;
    return yieldNow;
  }

  // Geçişten sonra: şerit boşalma aralığı ve (sinyalsizde) kesişen yaklaşımlar için kavşak alanı meşguliyeti
  _afterCross(veh, edge, lane, routeIdx, now) {
    const ec = this.jx.edgeControl[edge.index];
    if (!ec || ec === 'internal') return;
    const { control: ctl, approach: a } = ec, A = ctl.approaches[a], cfg = this.junctionCfg;
    // Ardışık geçiş aralığı yalnız yol veren yaklaşımda: her araç kendi boşluk kararını verir (HCM follow-up).
    // Öncelikli / yeşil yaklaşımda kuyruk boşalmasını IDM takip mesafesi belirler (ek kapı yok); aksi halde
    // serbest akan ana yoldaki araçlar (≈1,8 sn aralık) kavşakta gereksiz yere frenlerdi.
    if (A.yields) this.laneFreeAt[edge.index][lane] = now + cfg.followUp;
    if (ctl.type === 'signal') return;
    const mv = this._movement(veh.route, routeIdx, ctl, a);
    const left = mv && (mv.turn === 'left' || mv.turn === 'uturn');
    ctl.approaches.forEach((B, b) => {
      if (b === a) return;
      const rel = relation(A.heading, B.heading);
      if (rel === 'left' || rel === 'right' || (rel === 'opposite' && left)) ctl.blockedUntil[b] = Math.max(ctl.blockedUntil[b], now + cfg.conflictClear);
    });
  }

  // Çizim: sinyal başları (yaklaşım sonları) ve anlık durumları (0 kırmızı, 1 sarı, 2 yeşil)
  signalHeads() {
    if (!this.rules) return [];
    const heads = [];
    for (const ctl of this.jx.controls) {
      if (ctl.type !== 'signal') continue;
      ctl.approaches.forEach((A, k) => {
        // Işık, yaklaşımın şerit grubunun sağ kenarının hemen dışında (dur çizgisi hizasında)
        const e = this.graph.edges[A.edge], a = Math.min(4, e.length * 0.2), k2 = this.queues[A.edge].length;
        const pt = pointAlong(e.pts, e.cum, e.length - a);
        const side = (this.twoWay[A.edge] ? k2 * LANE_WIDTH_M : k2 * LANE_WIDTH_M / 2) + 0.8;
        heads.push({ control: ctl.id, approach: k, x: pt.x + Math.sin(pt.heading) * side, y: pt.y - Math.cos(pt.heading) * side });
      });
    }
    return heads;
  }

  signalStates(heads, target) {
    const out = target && target.length >= heads.length ? target : new Uint8Array(heads.length);
    heads.forEach((h, i) => { const st = signalState(this.jx.controls[h.control], h.approach, this.t); out[i] = st === 'G' ? 2 : st === 'Y' ? 1 : 0; });
    return out;
  }

  _insertFromBacklog(now) {
    const keep = [];
    for (const veh of this.backlog) {
      const e = this.graph.edges[veh.route[0]];
      const ahead = this._clearAhead(veh.route, 0);
      const vEntry = Math.min(e.speed, ahead.speed);
      const free = ahead.gap >= this.idm.s0 + vEntry * this.idm.T * 0.5 + ENTRY_MIN_GAP;
      if (!free) { keep.push(veh); continue; }
      veh.pos = 0; veh.v = Math.min(vEntry, 5); veh.entered = now; veh.edge = veh.route[0]; veh.lane = ahead.lane;
      // İlk yeniden rotalama zamanı araç kimliğine göre kaydırılır; tüm araçlar aynı adımda hesap yapmasın.
      if (this.dynamic) veh.nextReroute = now + this.routingCfg.rerouteInterval * (0.5 + hash01(this.seed, veh.id, -1));
      this.queues[veh.route[0]][ahead.lane].push(veh);
      if (now >= this.warmup && now < this.warmup + this.measure) { this.stats.sumQueue += now - veh.created; this.stats.queued++; }
      this.stats.entered++;
    }
    this.backlog = keep;
  }

  // Öndeki araca (veya kavşak kapısına) net mesafe ve hız
  _leader(veh, k, queue, edge) {
    if (k > 0) { const l = queue[k - 1]; return { gap: l.pos - this.idm.length - veh.pos, speed: l.v }; }
    const dist = edge.length - veh.pos;
    const nextIdx = veh.routeIdx + 1;
    if (nextIdx >= veh.route.length) return { gap: Infinity, speed: 0 }; // hedef kenar: serbest
    // Kavşak: kurallı modelde sinyal / yol verme / boşalma aralığı; basit modelde kapı, araç oraya varana kadar
    // da meşgulse. Her iki durumda dur çizgisi durağan engel gibi davranır.
    if (this.rules) {
      // Dur çizgisi: IDM durağan engelin s0 kadar gerisinde durur; araç çizginin hemen önünde dursun diye
      // engel s0 − 0,5 m ileriye konur (aksi halde çizgiye varmak için kalkıp yeniden karar vermesi gerekir).
      if (this._junctionObstacle(veh, edge, dist)) return { gap: Math.max(dist + this.idm.s0 - STOP_LINE_MARGIN_M, 0), speed: 0 };
    } else {
      const g = this._gate(edge, veh.lane);
      if (g && g.gate[g.slot] > this.t + dist / Math.max(veh.v, 0.5)) return { gap: Math.max(dist, 0), speed: 0 };
    }
    const ahead = this._clearAhead(veh.route, nextIdx);
    let best = Number.isFinite(ahead.gap) ? { gap: dist + ahead.gap, speed: ahead.speed } : { gap: Infinity, speed: 0 };
    // Şerit daralması (fermuar): sonraki kenarın şeridi azsa, yan şeritte önde olup aynı kenara girecek
    // araç da lider sayılır. Böylece araçlar daralmaya sırayla yaklaşır; çizgide ani durma olmaz.
    const nextEi = veh.route[nextIdx], qs = this.queues[edge.index];
    if (qs.length > 1 && this.graph.edges[nextEi].lanes < qs.length) {
      for (const other of qs) {
        const h = other[0];
        if (!h || h === veh || h.route[h.routeIdx + 1] !== nextEi) continue;
        if (h.pos < veh.pos || (h.pos === veh.pos && h.id > veh.id)) continue;
        const gap = h.pos - this.idm.length - veh.pos;
        if (gap < best.gap) best = { gap, speed: h.v };
      }
    }
    return best;
  }

  step() {
    const dt = this.dt, now = (this.tick + 1) * dt, g = this.graph, p = this.idm; // tick'ten türet: kayan nokta kayması olmasın
    this._spawn(now);
    this._insertFromBacklog(now);

    // 1) İvmeler (eski durumdan, eşzamanlı güncelleme)
    const acc = new Map();
    for (let ei = 0; ei < this.queues.length; ei++) {
      const edge = g.edges[ei];
      for (const queue of this.queues[ei]) {
        for (let k = 0; k < queue.length; k++) {
          const veh = queue[k], { gap, speed } = this._leader(veh, k, queue, edge);
          acc.set(veh.id, idmAcceleration(veh.v, edge.speed, gap, speed, p));
        }
      }
    }

    // 2) Hız/konum ilerletme ve çakışma koruması
    const crossers = [];
    let speedSum = 0, count = 0, stopped = 0;
    for (let ei = 0; ei < this.queues.length; ei++) {
      const edge = g.edges[ei];
      for (const queue of this.queues[ei]) {
        for (let k = 0; k < queue.length; k++) {
          const veh = queue[k], vNew = Math.max(0, veh.v + acc.get(veh.id) * dt);
          veh.pos += 0.5 * (veh.v + vNew) * dt; veh.v = vNew;
          if (k > 0) {
            const lead = queue[k - 1], maxPos = lead.pos - p.length;
            if (veh.pos > maxPos) { if (veh.pos - maxPos > 0.5) this.stats.overlaps++; veh.pos = Math.max(0, maxPos); veh.v = Math.min(veh.v, lead.v); }
          }
        }
        if (queue.length && queue[0].pos >= edge.length) crossers.push({ veh: queue[0], ei });
      }
    }

    // 3) Kenar sonuna ulaşanlar: hedefte çık, değilse (kavşaksa şerit kapısından) sonraki kenara geç
    crossers.sort((a, b) => (g.edges[b.ei].rank - g.edges[a.ei].rank)
      || ((a.veh.waitSince ?? now) - (b.veh.waitSince ?? now)) || (a.veh.id - b.veh.id));
    for (const { veh, ei } of crossers) {
      const edge = g.edges[ei], queue = this.queues[ei][veh.lane];
      if (veh.routeIdx + 1 >= veh.route.length) { // varış
        queue.shift(); veh.distance = veh.traveled + edge.length; this._complete(veh, now); continue;
      }
      const overflow = veh.pos - edge.length, nextEi = veh.route[veh.routeIdx + 1];
      const gate = this._gate(edge, veh.lane), ahead = this._clearAhead(veh.route, veh.routeIdx + 1);
      const control = this.rules ? this._junctionAllows(veh, edge, now, true) : (!gate || gate.gate[gate.slot] <= now);
      const open = control && ahead.gap - overflow >= ENTRY_MIN_GAP;
      if (open) {
        const fromLane = veh.lane, fromIdx = veh.routeIdx;
        queue.shift(); veh.traveled += edge.length; veh.routeIdx++; veh.edge = nextEi; veh.lane = ahead.lane;
        veh.pos = Math.min(overflow, g.edges[nextEi].length);
        veh.waitSince = null; this.queues[nextEi][ahead.lane].push(veh);
        if (gate) gate.gate[gate.slot] = now + this.nodeHeadway;
        if (this.rules) this._afterCross(veh, edge, fromLane, fromIdx, now);
      } else {
        // Çizgide beklenmedik engel: araç anında durdurulur. Gerçekte imkânsız bir fren olduğu için sayılır
        // (tanılama: iyi bir modelde nadir olmalı).
        if (veh.v > HARD_STOP_SPEED) this.stats.hardStops++;
        veh.pos = edge.length; veh.v = 0; if (veh.waitSince === null) veh.waitSince = now;
      }
    }

    // 4) Dinamik rota: kenar süresi tahminini güncelle, zamanı gelen araçları yeniden rotala
    if (this.dynamic) {
      if (now >= this.nextAdapt - 1e-9) { this._adaptEdgeTimes(); this.nextAdapt += 1; }
      for (const qs of this.queues) for (const q of qs) for (const veh of q) if (now >= veh.nextReroute) this._reroute(veh, now);
    }

    // 5) Ölçüm (yalnızca ölçüm penceresinde) ve kilitlenme tespiti
    const inWindow = now > this.warmup && now <= this.warmup + this.measure + 1e-9;
    for (const qs of this.queues) for (const q of qs) for (const veh of q) { count++; speedSum += veh.v; if (veh.v < 0.1) stopped++; }
    if (inWindow) { this.stats.speedSum += speedSum; this.stats.vehicleTicks += count; this.stats.stoppedTicks += stopped; }
    if (count > 0 && speedSum < 1e-6) this.stoppedStreak += dt; else this.stoppedStreak = 0;
    if (this.stoppedStreak >= GRIDLOCK_SECONDS) this.stats.gridlock = true;
    this.t = now; this.tick++;
  }

  _complete(veh, now) {
    this.stats.completedAll++;
    if (now > this.warmup && now <= this.warmup + this.measure + 1e-9) {
      const travel = now - veh.entered, s = this.stats;
      s.completed++; s.sumTravel += travel; s.sumFree += veh.freeFlow; s.sumDistance += veh.distance;
      s.delayRatioSum += travel / Math.max(veh.freeFlow, 1e-9);
    }
  }

  run() { while (!this.finished) this.step(); return this.summary(); }

  summary() {
    const s = this.stats;
    return {
      seed: this.seed, rate: this.rate, warmup: this.warmup, measure: this.measure,
      arrivals: s.arrivals, unroutable: s.unroutable, entered: s.entered,
      completedInWindow: s.completed, completedTotal: s.completedAll,
      meanTravelTimeS: s.completed ? s.sumTravel / s.completed : null,
      meanFreeFlowTimeS: s.completed ? s.sumFree / s.completed : null,
      meanDelayRatio: s.completed ? s.delayRatioSum / s.completed : null,
      meanSpeedMs: s.vehicleTicks ? s.speedSum / s.vehicleTicks : null,
      meanSpeedKmh: s.vehicleTicks ? (s.speedSum / s.vehicleTicks) * 3.6 : null,
      tripMeanSpeedMs: s.sumTravel ? s.sumDistance / s.sumTravel : null,
      stoppedShare: s.vehicleTicks ? s.stoppedTicks / s.vehicleTicks : null,
      meanQueueDelayS: s.queued ? s.sumQueue / s.queued : 0,
      backlogAtEnd: this.backlog.length, inNetworkAtEnd: this.vehicleCount,
      overlapEvents: s.overlaps, gridlock: s.gridlock, hardStops: s.hardStops, junctionControl: this.junctionCfg.control,
      routing: this.routingCfg.routing, reroutes: s.reroutes,
      externalTripShare: s.arrivals ? s.external / s.arrivals : 0, throughTripShare: s.arrivals ? s.through / s.arrivals : 0,
    };
  }

  // Çizim için araç durumu: [x, y, yön(rad), hız] — x,y aracın ön tamponu, graf orijinine göre metre ofseti.
  // Konum kenarın [a, L − a] aralığına sıkıştırılır (a = DRAW_INSET); bekleyen araçlar kavşak merkezinde değil
  // dur çizgisinde görünür. Konum yol orta çizgisindedir; şeridin yanal kayması lateralOffsets() ile ayrı verilir.
  // Model durumu ve ölçümler bundan etkilenmez.
  positions(target) {
    const n = this.vehicleCount, data = target && target.length >= n * 4 ? target : new Float32Array(n * 4);
    let i = 0;
    for (let ei = 0; ei < this.queues.length; ei++) {
      const e = this.graph.edges[ei], a = Math.min(DRAW_INSET_M, e.length * DRAW_INSET_SHARE), k = (e.length - 2 * a) / e.length;
      const qs = this.queues[ei];
      for (let l = 0; l < qs.length; l++) {
        for (const veh of qs[l]) {
          const pt = pointAlong(e.pts, e.cum, a + Math.min(veh.pos, e.length) * k);
          data[i++] = pt.x; data[i++] = pt.y; data[i++] = pt.heading; data[i++] = veh.v;
        }
      }
    }
    return { count: n, data };
  }

  // positions() ile aynı sırada, araçların orta çizgiye göre sağa yanal kayması (m; tek yönlüde ortalı, çift yönlüde sağ yarı)
  lateralOffsets(target) {
    const n = this.vehicleCount, out = target && target.length >= n ? target : new Float32Array(n);
    let i = 0;
    for (let ei = 0; ei < this.queues.length; ei++) {
      const qs = this.queues[ei];
      for (let l = 0; l < qs.length; l++) { const off = laneOffset(l, qs.length, this.twoWay[ei]); for (let j = 0; j < qs[l].length; j++) out[i++] = off; }
    }
    return out;
  }

  // Kenar başına şerit grubunun ortası (yoğunluk boyaması için)
  edgeOffsets() { return this.graph.edges.map((e, ei) => groupOffset(this.queues[ei].length, this.twoWay[ei])); }

  // positions() ile aynı sırada araç kimlikleri (arayüzde aracı takip etmek için)
  vehicleIds() {
    const ids = new Int32Array(this.vehicleCount);
    let i = 0;
    for (const qs of this.queues) for (const q of qs) for (const veh of q) ids[i++] = veh.id;
    return ids;
  }
}

export function runSimulation(graph, weights, options) {
  return new Simulation(graph, weights, options).run();
}
