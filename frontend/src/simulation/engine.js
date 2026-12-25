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
//    Araç kenara girerken, kenarın sonundaki hareketine izin veren şeritler arasından en çok boş yeri olanı
//    seçer (laneChoice: 'turn', varsayılan): kavşakta sağa dönüş en sağ, sola / geri dönüş en sol şeritten,
//    düz gidiş her şeritten; düz yolu olmayan kavşakta şeritler sağ ve sol dönüş arasında bölünür. OSM
//    turn:lanes etiketi kullanılmaz (bu kural varsayımdır). laneChoice: 'free' eski davranıştır (her araç en boş
//    şeridi seçer). Kenar boyunca şerit değiştirme yoktur; yanlış şeritteki araç yeniden rotalamada şeridine
//    uymayan rotayı almaz. Şerit düşümünde (2 → 1) araçlar boşluk buldukça birleşir.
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
//  - Dönüş hızı (turnSpeeds, varsayılan açık; araştırma profilinde kapalı): kavşakta sağa/sola dönen ve geri
//    dönen araç, dönüş noktasına kendi dönüş hızıyla (TURN_SPEEDS) varacak şekilde önceden yavaşlar
//    (IDM ivmesi, sabit yavaşlamalı yaklaşma sınırıyla kesilir; bkz. _turnLimit).
//  Kaynak/hedef ve varış zamanları iki ayrı Mulberry32 akışından gelir; böylece senaryolar aynı
//  talep dizisiyle karşılaştırılır (ortak rastgele sayılar).
import { IDM_DEFAULTS, idmAcceleration } from './idm.js';
import { mulberry32, deriveSeed, exponential } from './rng.js';
import { makeOdSampler, DEFAULT_EXTERNAL_SHARE } from './demand.js';
import { shortestRoute, shortestRouteByTurns } from './routing.js';
import { movementRules } from './turnRules.js';
import { makeProjection, pointAlong } from './geo.js';
import { laneOffset, groupOffset, classWidth, LANE_WIDTH_M } from '../app/laneGeometry.js';
import { JUNCTION_DEFAULTS, movementsConflict, classifyJunctions, signalState, signalDetails, updateActuatedSignals, relation, turnOf, angleDiff, endHeading, startHeading } from './junctions.js';

export const DT = 0.1;
// Araç/sn; arayüz, deney, komut satırı ve varsayılanlar için tek kaynak. T2 (Ataköy) S0 ön koşusuyla, senaryo
// sonuçlarına bakılmadan önceden yazılan kuralla donduruldu (30 Kas 2026): düşük = gecikme oranı ≤ 1,15 olan en
// yüksek hız; yüksek = kilitlenmesiz ve ortalama tamamlanma ≥ %60 olan en yüksek hız; orta = ikisinin ortası.
export const DENSITIES = Object.freeze({ low: 0.25, medium: 0.825, high: 1.4 });
const LOOKAHEAD_M = 150, LOOKAHEAD_EDGES = 6, ENTRY_MIN_GAP = 1.0, GRIDLOCK_SECONDS = 60;
// Dinamik rota varsayılanları. Kenar süresi tahmini 1 sn'de bir güncellenir; α = 1 / ADAPT_WINDOW_S
// (yaklaşık son 30 sn'nin ağırlıklı ortalaması). Duran araçlar sonsuz süre üretmesin diye gözlenen hız
// serbest akış hızının en az %10'u sayılır (kenar süresi en fazla 10 × serbest akış).
export const ROUTING_DEFAULTS = Object.freeze({ routing: 'dynamic', rerouteInterval: 30, perceptionNoise: 0.2, adaptWindow: 30, uTurnPenalty: 60 });
const MIN_SPEED_SHARE = 0.1;
// Bu hızın üstündeyken çizgide zorla durdurulan araç "ani durma" sayılır (m/sn ≈ 11 km/sa)
const HARD_STOP_SPEED = 3;
// Dönüş sinyali: araç haritada dönüş eğrisinin başına (dur çizgisi) bu kadar kala yanar, eğri bitince söner (m)
export const SIGNAL_LEAD_M = 15;
// Yol veren araç, konforlu duruş mesafesine bu kadar metre kala yaklaşan akışı değerlendirmeye başlar
const YIELD_ZONE_M = 15;
// Boşluğu kabul eden sürücü bu süre boyunca kararına bağlı kalır (yalnız çok yakın araca karşı durur)
const ACCEPT_HOLD_S = 3;
const STOP_LINE_MARGIN_M = 0.5;
const PARK_OVERRUN_M = 1; // park eden araç kenar sonunu bu kadar geçince (yavaşça) yolculuğu biter

// (tohum, araç, kenar) -> [0, 1) sabit değer; RNG akışlarını tüketmez, böylece senaryolar aynı talebi görür.
function hash01(a, b, c) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
// Kavşak çizimi (yalnız görselleştirme; model ve ölçümler etkilenmez):
//  - Araç kavşak merkezine kadar sürülmez; dur çizgisi merkezden "kavşaktaki en geniş yolun yarısı + 0,5 m"
//    geridedir (3,5–10 m). Yolun yalnız bölündüğü / büküldüğü ara düğümlerde bu pay 1,5 m'dir.
//  - Kavşağın içi bir dönüş eğrisiyle (kübik Bézier, dairesel yay yaklaşımı) geçilir: araç önceki kenarın dur
//    çizgisinden yeni kenarın başına eğri boyunca gider; şerit kayması eğri boyunca yumuşakça değişir.
const JUNCTION_INSET_MIN = 3.5, JUNCTION_INSET_MAX = 10, BEND_INSET_M = 1.5, DRAW_INSET_SHARE = 0.3, CURVE_SAMPLES = 12;
// Dönüş hızları (m/sn): sağa ≈ 16, sola ≈ 22, geri dönüş ≈ 9 km/sa. Kentsel kavşaklarda gözlenen tipik
// dönüş hızları aralığında seçilmiş varsayımdır (sola dönüş yarıçapı daha büyük olduğundan daha hızlı).
export const TURN_SPEEDS = Object.freeze({ right: 4.5, left: 6.0, uturn: 2.5 });
const TURN_BRAKE_START = 0.5; // × konforlu yavaşlama (b)
// Şerit seçiminde sondaki aracın kaç saniye sonraki konumuna bakılır (dönüşe göre şerit açıkken)
const LANE_LOOK_S = 5;
// Şeridin başındaki araç kenar sonuna bu kadar yakın ve duruyorsa şerit tıkalı sayılır (m)
const BLOCKED_HEAD_M = 10;
// Viraj hızı: yol çizgisindeki kırılma (köşe) ya da kavşak olmayan düğümdeki bükülme, yanal ivme A_LAT'ı aşmayacak
// hızla geçilir: R ≈ (L/2) / tan(θ/2) (L: köşeye komşu kısa parça, en çok BEND_SPAN_M), v = √(A_LAT·R).
// 20°'den yumuşak kırılmalar yok sayılır. Çizimde yön, köşede ani dönmesin diye ±HEADING_SPAN_M aralığından alınır.
const MAX_YAW_DEG_S = 150; // çizimde gövdenin en hızlı dönüşü (°/sn)
const A_LAT = 2.0, BEND_MIN_DEG = 20, BEND_SPAN_M = 20, MIN_BEND_SPEED = 3, HEADING_SPAN_M = 3;
export function bendSpeed(deflectionRad, spanM) {
  const th = Math.abs(deflectionRad);
  if (th < BEND_MIN_DEG * Math.PI / 180) return Infinity;
  const R = (Math.min(spanM, BEND_SPAN_M) / 2) / Math.tan(Math.min(th, 3) / 2);
  return Math.max(MIN_BEND_SPEED, Math.sqrt(A_LAT * Math.max(R, 0.5)));
}

// Kübik Bézier noktası ve türevi (p: dört kontrol noktası, u ∈ [0, 1])
function bezier(p, u) {
  const v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
}
function bezierTangent(p, u) {
  const v = 1 - u, a = 3 * v * v, b = 6 * v * u, c = 3 * u * u;
  return [a * (p[1][0] - p[0][0]) + b * (p[2][0] - p[1][0]) + c * (p[3][0] - p[2][0]),
    a * (p[1][1] - p[0][1]) + b * (p[2][1] - p[1][1]) + c * (p[3][1] - p[2][1])];
}
// Kuyruk boyaması eşikleri (m/sn): araç rengindeki sınıflarla aynı (≈ 7 ve 22 km/sa)
export const QUEUE_SPEED = 2, SLOW_SPEED = 6;

export const SPILL_REACH_M = 8;     // kuyruğun sonu sokağın başına bu kadar yaklaştıysa arkadaki kavşağa taşmış sayılır
export const SPILL_MIN_EDGE_M = 15; // daha kısa parçalarda tek araç sokağı doldurur; taşma sayılmaz

export class Simulation {
  constructor(graph, weights, options = {}) {
    const { rate = DENSITIES.medium, seed = 202601, warmup = 60, measure = 300, dt = DT, nodeHeadway = 2.0,
      idm = IDM_DEFAULTS, externalShare = DEFAULT_EXTERNAL_SHARE, demandGraph = graph } = options;
    this.graph = graph; this.rate = rate; this.seed = seed; this.warmup = warmup; this.measure = measure;
    this.dt = dt; this.nodeHeadway = nodeHeadway; this.idm = { ...IDM_DEFAULTS, ...idm };
    this.routingCfg = { ...ROUTING_DEFAULTS };
    for (const k of Object.keys(ROUTING_DEFAULTS)) if (options[k] !== undefined) this.routingCfg[k] = options[k];
    this.dynamic = this.routingCfg.routing === 'dynamic';
    // Trafik kuralları (turnRules.js): OSM dönüş yasakları, otoyol giriş/çıkışı, yolun ortasında geri dönüş yasağı.
    // Araştırma profili önerideki modeli korur (kapalı).
    this.turnRules = (options.turnRules ?? true) ? movementRules(graph) : null;
    // Talep (kaynak/hedef) temel ağa (S0) göre üretilir: senaryolar aynı yolculuk kümesini görür.
    // Senaryo ağında rotası olmayan yolculuk 'ulaşılamaz' sayılır, başka bir hedefle değiştirilmez.
    this.od = makeOdSampler(demandGraph, weights, { externalShare });
    this.edgeTime = Float64Array.from(graph.edges, (e) => e.freeFlowTime); // güncel kenar süresi tahmini (sn)
    this.nextAdapt = 1;
    this.rngArrival = mulberry32(deriveSeed(seed, 0));
    this.rngOd = mulberry32(deriveSeed(seed, 1));
    // Arzulanan hız çarpanı (İBB kalibrasyonu): kenar hız sınırı × speedFactor. 1 = önerideki model (bit bit aynı).
    this.speedFactor = options.speedFactor ?? 1;
    this.t = 0; this.tick = 0;
    this.nextArrival = exponential(this.rngArrival, rate);
    // kenar -> şerit -> araçlar (öndeki araç 0. indekste)
    this.queues = graph.edges.map((e) => Array.from({ length: Math.max(1, e.lanes | 0) }, () => []));
    this.backlog = [];                                  // ağa girmeyi bekleyen araçlar (FIFO)
    // Kavşak denetimi
    this.junctionCfg = { ...JUNCTION_DEFAULTS };
    for (const k of Object.keys(JUNCTION_DEFAULTS)) if (options[k] !== undefined) this.junctionCfg[k] = options[k];
    if (options.signalOverrides !== undefined) this.junctionCfg.signalOverrides = options.signalOverrides;
    if (options.signalCycle !== undefined) this.junctionCfg.cycle = options.signalCycle;
    if (options.junctionControl !== undefined) this.junctionCfg.control = options.junctionControl;
    this.rules = this.junctionCfg.control === 'rules';
    this.turnSpeeds = options.turnSpeeds ?? true;
    this.laneChoice = options.laneChoice ?? 'turn';
    this.laneTables = new Array(graph.edges.length); // kenar başına hareket → izinli şerit maskesi (ilk kullanımda)
    // Kavşak düğümü: en az 3 farklı komşu (ara düğüm: yol yalnız bölünür / bükülür)
    this.junctionNode = graph.nodes.map((_, i) =>
      new Set([...graph.out[i].map((ei) => graph.edges[ei].to), ...graph.inc[i].map((ei) => graph.edges[ei].from)]).size >= 3);
    if (this.rules || this.turnSpeeds || this.laneChoice === 'turn') {
      this.inHeading = Float64Array.from(graph.edges, endHeading);
      this.outHeading = Float64Array.from(graph.edges, startHeading);
    }
    if (this.rules) {
      this.jx = classifyJunctions(graph, this.junctionCfg);
      this.laneFreeAt = graph.edges.map((e) => new Float64Array(Math.max(1, e.lanes | 0)));
    }
    // Basit model: düğüm -> şerit kapısı başına serbest kalma zamanı; ara düğümlerde ve kurallı modelde null
    this.gates = graph.nodes.map((_, i) => {
      if (this.rules || !this.junctionNode[i]) return null;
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
    // Kenar akışı (isteğe bağlı): ölçüm penceresinde kenara giren araç sayısı; yol kapatmanın trafiği nereye
    // kaydırdığını göstermek için. Modeli ve diğer ölçümleri etkilemez.
    this.edgeFlow = options.trackFlows ? new Float64Array(graph.edges.length) : null;
    // Kuyruk ölçümü (isteğe bağlı): kenar başına kuyruk uzunluğunun zaman toplamı, en büyüğü ve sokağı baştan
    // sona doldurup arkadaki kavşağa taştığı adım sayısı. Yalnız okur; modeli etkilemez.
    this.edgeQueue = options.trackQueues
      ? { sum: new Float64Array(graph.edges.length), max: new Float64Array(graph.edges.length), spill: new Float64Array(graph.edges.length), ticks: 0 }
      : null;
  }

  // Kuyruk: durma çizgisinden geriye doğru kesintisiz yavaş (< QUEUE_SPEED) araç dizisi; uzunluğu en uzun şeritten.
  _sampleQueues() {
    const q = this.edgeQueue;
    q.ticks++;
    for (let ei = 0; ei < this.queues.length; ei++) {
      const len = this.graph.edges[ei].length;
      let longest = 0;
      for (const lane of this.queues[ei]) {
        let tail = len;
        for (const veh of lane) { if (veh.v >= QUEUE_SPEED) break; tail = veh.pos - this.idm.length; }
        longest = Math.max(longest, Math.min(len, len - tail));
      }
      if (!longest) continue;
      q.sum[ei] += longest;
      q.max[ei] = Math.max(q.max[ei], longest);
      if (len >= SPILL_MIN_EDGE_M && len - longest <= SPILL_REACH_M) q.spill[ei]++;
    }
  }

  _countFlow(ei, now) {
    if (this.edgeFlow && now > this.warmup && now <= this.warmup + this.measure + 1e-9) this.edgeFlow[ei]++;
  }

  // Canlı yük değişimi (yalnız canlı izleme): varış hızı koşu durmadan değişir; sonraki varış yeni hıza göre çekilir.
  // Deney koşularında kullanılmaz (ortak rastgele sayı dizisi bozulur).
  setRate(rate) {
    if (!(rate > 0)) return;
    this.rate = rate;
    this.nextArrival = this.t + exponential(this.rngArrival, rate);
  }

  get vehicleCount() { let n = 0; for (const qs of this.queues) for (const q of qs) n += q.length; return n; }
  get finished() { return this.t >= this.warmup + this.measure - 1e-9; }

  // Kenar başına tüm araçlar (şeritler birleştirilmiş); yoğunluk boyaması ve dış araçlar için.
  edgeVehicles() { return this.queues.map((qs) => (qs.length === 1 ? qs[0] : qs.flat())); }
  get lanes() { return this.edgeVehicles(); } // geriye uyumluluk

  _route(o, d) {
    const key = o * this.graph.nodes.length + d;
    if (!this.routeCache.has(key)) this.routeCache.set(key, this._path(o, d));
    return this.routeCache.get(key);
  }

  // En kısa rota; kurallar açıksa kavşakta yalnız izinli hareketlerle (fromEdge: aracın şu an sonunda olduğu kenar)
  _path(o, d, cost = null, fromEdge = null) {
    return this.turnRules ? shortestRouteByTurns(this.graph, o, d, this.turnRules, { cost, fromEdge }) : shortestRoute(this.graph, o, d, cost);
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
      const route = this.dynamic ? (this._path(origin, dest, this._driverCost(id, null)) ?? ref) : ref;
      const gw = this.graph.nodes;
      if (gw[origin].gateway || gw[dest].gateway) this.stats.external++;
      if (gw[origin].gateway && gw[dest].gateway) this.stats.through++;
      // Serbest akış referansı park ederek durmayı da içerir; yoksa boş yolda bile gecikme oranı 1'in üstünde çıkardı
      const parks = this.turnSpeeds && !gw[dest].gateway;
      const lastEdge = this.graph.edges[ref.edges[ref.edges.length - 1]];
      this.backlog.push({ id, origin, dest, route: [...route.edges], routeIdx: 0, lane: 0, pos: 0, v: 0, created, entered: NaN,
        freeFlow: ref.time + (parks ? this._parkExtra(lastEdge.speed * this.speedFactor) : 0), traveled: 0, distance: 0, waitSince: null, edge: route.edges[0],
        nextReroute: Infinity });
    }
  }

  // Park ederek durmanın serbest sürüşe göre ek süresi (sn): tek araç, IDM ile v hızından kenar sonuna yaklaşır
  _parkExtra(v) {
    this._parkCache ??= new Map();
    const key = Math.round(v * 10);
    if (this._parkCache.has(key)) return this._parkCache.get(key);
    const D = 200, p = this.idm;
    let pos = 0, speed = v, t = 0;
    while (pos < D && t < 600) {
      const a = idmAcceleration(speed, v, D - pos + p.s0 + PARK_OVERRUN_M, 0, p), nv = Math.max(0, speed + a * this.dt);
      pos += 0.5 * (speed + nv) * this.dt; speed = nv; t += this.dt;
    }
    const extra = Math.max(0, t - D / Math.max(v, 0.1));
    this._parkCache.set(key, extra);
    return extra;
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

  // Kullanıcının verdiği rota (yalnız canlı izleme): ağdaki vid aracı bulunduğu kenarın sonundan başlayarak
  // waypoints düğümlerinden sırayla geçer, sonuncusunda yolculuğu biter. Duraklar arası serbest akış en kısa yolu.
  // Araç bundan sonra kendi kendine rota değiştirmez ve deney ortalamalarına (süre, gecikme) katılmaz.
  // Dönüş: { ok, reason?, edges? } — reason: gone (araç ağda yok), unreachable (noktaya ulaşılamıyor), here (zaten orada)
  guideVehicle(vid, waypoints) {
    let veh = null;
    for (const qs of this.queues) for (const q of qs) for (const v of q) if (v.id === vid) veh = v;
    if (!veh) return { ok: false, reason: 'gone' };
    const plan = (startEdge) => {
      const out = [];
      let from = this.graph.edges[startEdge].to, last = startEdge;
      for (const w of waypoints) {
        if (w === from) continue;
        const r = this._path(from, w, null, last);
        if (!r) return null;
        out.push(...r.edges); from = w; last = r.edges[r.edges.length - 1];
      }
      return out;
    };
    const cur = veh.route[veh.routeIdx];
    let prefix = [], edges = plan(cur);
    if (!edges) return { ok: false, reason: 'unreachable' };
    if (!edges.length) return { ok: false, reason: 'here' };
    // Araç bulunduğu şeritten yeni rotanın ilk hareketini yapamıyorsa önce eski rotadaki sonraki kenara geçer
    if (!((this._laneMask(cur, edges[0]) >> veh.lane) & 1)) {
      const keep = veh.route[veh.routeIdx + 1];
      if (keep != null) {
        const alt = plan(keep);
        if (!alt) return { ok: false, reason: 'unreachable' };
        prefix = [keep]; edges = alt;
      }
    }
    veh.route.length = veh.routeIdx + 1; veh.route.push(...prefix, ...edges);
    veh.dest = this.graph.edges[veh.route[veh.route.length - 1]].to;
    veh.guided = true; veh.nextReroute = Infinity;
    return { ok: true, edges: veh.route.slice(veh.routeIdx) };
  }

  // Yolda yeniden rotalama: mevcut kenarın sonundaki düğümden hedefe güncel maliyetlerle.
  _reroute(veh, now) {
    if (veh.guided) { veh.nextReroute = Infinity; return; } // kullanıcının verdiği rota korunur
    veh.nextReroute = now + this.routingCfg.rerouteInterval;
    if (veh.routeIdx + 1 >= veh.route.length) return;
    const cur = veh.route[veh.routeIdx], from = this.graph.edges[cur].to;
    if (from === veh.dest) return;
    const r = this._path(from, veh.dest, this._driverCost(veh.id, cur), cur);
    if (!r || !r.edges.length) return;
    const old = veh.route.slice(veh.routeIdx + 1);
    if (old.length === r.edges.length && old.every((ei, i) => ei === r.edges[i])) return;
    // Araç girdiği şeritten yeni rotanın ilk hareketini yapamıyorsa (ör. sağ şeritte, yeni rota sola) eski rota kalır
    if (r.edges[0] !== old[0] && !((this._laneMask(cur, r.edges[0]) >> veh.lane) & 1)) return;
    veh.route.length = veh.routeIdx + 1; veh.route.push(...r.edges);
    this.stats.reroutes++;
  }

  // ── Dönüşe göre şerit ───────────────────────────────────────────────────────────────────

  // ei'den nextEi'ye geçişin hareket sınıfı: geri dönüş her düğümde; sağ/sol yalnız kavşakta (ara düğümde düz)
  _turnClass(ei, nextEi) {
    const t = turnOf(this.inHeading[ei], this.outHeading[nextEi]);
    return t === 'uturn' || this.junctionNode[this.graph.edges[ei].to] ? t : 'straight';
  }

  // Kenarın şerit tablosu: { right, straight, left, uturn } → izinli şeritlerin bit maskesi (şerit 0 en sağ) ve
  // kavşaktaki mevcut hareketler (çizim okları için)
  _laneTable(ei) {
    if (this.laneTables[ei]) return this.laneTables[ei];
    const k = this.queues[ei].length, all = (1 << k) - 1, leftmost = 1 << (k - 1), g = this.graph;
    const moves = new Set();
    if (this.junctionNode[g.edges[ei].to]) for (const o of g.out[g.edges[ei].to]) { const t = this._turnClass(ei, o); if (t !== 'uturn') moves.add(t); }
    let table = { right: all, straight: all, left: all, uturn: all };
    if (k > 1 && moves.size) {
      if (moves.has('straight')) table = { right: 1, straight: all, left: leftmost, uturn: leftmost };
      else if (moves.has('left') && moves.has('right')) {
        // Düz yol yok (T kavşağın gövdesi): sağ yarı sağa, sol yarı sola; tek sayıda şeritte ortadaki ikisine de
        const half = Math.ceil(k / 2), right = (1 << half) - 1, left = all & ~((1 << Math.floor(k / 2)) - 1);
        table = { right, straight: all, left, uturn: leftmost };
      } else table = { right: all, straight: all, left: all, uturn: leftmost };
    }
    this.laneTables[ei] = { ...table, moves };
    return this.laneTables[ei];
  }

  // ei'den nextEi'ye gidecek aracın girebileceği şeritler (bit maskesi); serbest seçimde ya da tek şeritte hepsi
  _laneMask(ei, nextEi) {
    const k = this.queues[ei].length, all = (1 << k) - 1;
    if (k <= 1 || this.laneChoice !== 'turn' || nextEi === undefined) return all;
    return this._laneTable(ei)[this._turnClass(ei, nextEi)] & all || all;
  }

  // Kenara girecek araç için en uygun şerit: izinli şeritlerden kuyruğun sonundaki aracı en ileride olan (boş
  // şerit en iyisi). Dönüşe göre şerit açıkken sürücü şeridin akıp akmadığına da bakar: sondaki aracın birkaç
  // saniye sonraki konumu esas alınır ve başındaki araç dur çizgisinde bekliyorsa (ör. karşı akışa yol veren sola
  // dönen) şerit tıkalı sayılır. Kırmızı ışıkta bütün şeritler aynı ölçüde tıkalıdır. Eşitlikte küçük indeks (sağ
  // şerit) seçilir; sonuç deterministiktir.
  _bestLane(ei, mask = -1) {
    const qs = this.queues[ei], turn = this.laneChoice === 'turn', len = this.graph.edges[ei].length;
    let lane = -1, tail = null, best = -Infinity;
    for (let l = 0; l < qs.length; l++) {
      if (!((mask >> l) & 1)) continue;
      const q = qs[l], last = q.length ? q[q.length - 1] : null;
      if (!last) return { lane: l, tail: null };
      let score = last.pos;
      if (turn) {
        score += last.v * LANE_LOOK_S;
        if (q[0].v < 0.5 && q[0].pos > len - BLOCKED_HEAD_M) score -= len;
      }
      if (!tail || score > best) { lane = l; tail = last; best = score; }
    }
    return lane < 0 ? this._bestLane(ei) : { lane, tail }; // maske boşsa (olmamalı) tüm şeritler
  }

  // Rotanın idx. kenarının başından, rota boyunca ilk aracın arka tamponuna olan net mesafe, o aracın hızı ve
  // idx. kenarda girilecek şerit. Her kenarda aracın o kenarın sonundaki hareketine izinli (en boş) şeridi esas alınır.
  // Kısa kenarlarda öndeki araç bir sonraki kenarda olabilir; yalnız aynı kenara bakmak araçları üst üste bindirir.
  // firstLane ≥ 0: idx. kenara girilecek şerit zorlanır (düz geçişte yaklaşma şeridiyle aynı sıra); önü o şeritten ölçülür.
  _clearAhead(route, idx, firstLane = -1) {
    let dist = 0, entryLane = 0;
    for (let j = idx, n = 0; j < route.length && n < LOOKAHEAD_EDGES && dist < LOOKAHEAD_M; j++, n++) {
      let lane, tail;
      if (j === idx && firstLane >= 0) { const q = this.queues[route[j]][firstLane]; lane = firstLane; tail = q.length ? q[q.length - 1] : null; }
      else ({ lane, tail } = this._bestLane(route[j], this._laneMask(route[j], route[j + 1])));
      if (j === idx) entryLane = lane;
      if (tail) return { gap: dist + tail.pos - this.idm.length, speed: tail.v, lane: entryLane };
      dist += this.graph.edges[route[j]].length;
    }
    return { gap: Infinity, speed: Infinity, lane: entryLane };
  }

  // inEi'den outEi'ye geçişte dönüş hızı (m/sn); dönüş yoksa Infinity. Geri dönüş her düğümde, sağa/sola dönüş
  // yalnız kavşakta (ara düğümdeki bükülme yolun kendi geometrisidir).
  _turnSpeed(inEi, outEi) {
    const turn = turnOf(this.inHeading[inEi], this.outHeading[outEi]);
    if (turn === 'uturn') return TURN_SPEEDS.uturn;
    if (turn !== 'straight' && this.junctionNode[this.graph.edges[inEi].to]) return TURN_SPEEDS[turn];
    // Ara düğümde yolun bükülmesi: viraj hızı (kısa parçalar arasında keskin kırılma yavaş geçilir)
    const g = this.graph, d = (this.outHeading[outEi] - this.inHeading[inEi]);
    return bendSpeed(Math.atan2(Math.sin(d), Math.cos(d)), Math.min(g.edges[inEi].length, g.edges[outEi].length));
  }

  // Kenar içindeki köşeler: [{ at: kenar başından m, v: viraj hızı }] (ilk kullanımda)
  _bends(ei) {
    this._bendCache ??= new Array(this.graph.edges.length);
    if (this._bendCache[ei]) return this._bendCache[ei];
    const { pts, cum } = this.graph.edges[ei], out = [];
    for (let k = 1; k + 1 < pts.length; k++) {
      const h0 = Math.atan2(pts[k][1] - pts[k - 1][1], pts[k][0] - pts[k - 1][0]), h1 = Math.atan2(pts[k + 1][1] - pts[k][1], pts[k + 1][0] - pts[k][0]);
      const v = bendSpeed(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)), Math.min(cum[k] - cum[k - 1], cum[k + 1] - cum[k]));
      if (Number.isFinite(v)) out.push({ at: cum[k], v });
    }
    return (this._bendCache[ei] = out);
  }

  // Kenar içindeki ilk viraja göre ivme sınırı (dönüş hızındaki gibi sabit yavaşlamayla yaklaşma)
  _bendLimit(veh, edge) {
    let lim = Infinity;
    for (const b of this._bends(edge.index)) {
      if (b.at < veh.pos - 1 || veh.v <= b.v) continue;
      const d = b.at - veh.pos;
      if (d > 120) break;
      const need = (veh.v * veh.v - b.v * b.v) / (2 * Math.max(d, 0.5));
      if (need >= TURN_BRAKE_START * this.idm.b) lim = Math.min(lim, -Math.min(need, 2 * this.idm.b));
    }
    return lim;
  }

  // Kuyruk başındaki aracın dönüş için ivme sınırı (m/sn², negatif) ya da Infinity. Sürücü, düğüme dönüş hızıyla
  // varmak için gereken yavaşlama konforlu yavaşlamanın yarısına ulaşınca frenlemeye başlar ve sabit yavaşlamayla
  // düğüme tam dönüş hızında varır (v² = vt² + 2·a·d). Geç fark edilen dönüşte (kısa kenar) en fazla 2·b frenlenir.
  _turnLimit(veh, edge) {
    const nextIdx = veh.routeIdx + 1;
    if (nextIdx >= veh.route.length) return Infinity;
    const vt = this._turnSpeed(edge.index, veh.route[nextIdx]);
    if (veh.v <= vt) return Infinity;
    const need = (veh.v * veh.v - vt * vt) / (2 * Math.max(edge.length - veh.pos, 0.5));
    return need >= TURN_BRAKE_START * this.idm.b ? -Math.min(need, 2 * this.idm.b) : Infinity;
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
          if (!my) continue;
          if (ctl.type === 'signal' && signalState(ctl, b, this.t, my.turn) === 'R') continue;
          if (this._yieldsTo(ctl, a, mv, b, my)) return true;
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
    const mv = this._movement(veh.route, veh.routeIdx, ctl, a);
    if (ctl.type === 'signal') {
      const st = signalState(ctl, a, now, mv?.turn);
      if (st === 'R' || (st === 'Y' && !committed)) return false;
      if (ctl.blockedUntil[a] > now && !committed) return false; // kesişen yaklaşımdan geçen araç kavşakta
      if (this._boxBusy(ctl, a, mv, now)) return false;
    } else if (ctl.blockedUntil[a] > now && !committed) return false;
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
    const mv = this._movement(veh.route, veh.routeIdx, ctl, a);
    if (ctl.type === 'signal') {
      const st = signalState(ctl, a, this.t, mv?.turn);
      if (st === 'R') return true;
      if (st === 'Y') return dist >= stopDist;
      if (ctl.blockedUntil[a] > arrival || this._boxBusy(ctl, a, mv, arrival)) return true;
    } else if (ctl.blockedUntil[a] > arrival) return true;
    if (dist > stopDist + YIELD_ZONE_M) return false; // yol verme kararı çizgiye yaklaşınca verilir
    if (!mv) return false;
    // Boşluk kabul edildiyse karar tutulur; yalnız çok yakın araç (committedGap) kararı bozar
    const accepted = veh.acceptCtl === ctl.id && veh.acceptUntil > this.t;
    const yieldNow = this._mustYield(veh, ctl, a, mv, accepted ? this.junctionCfg.committedGap : this.junctionCfg.criticalGap);
    if (!yieldNow && !accepted) { veh.acceptCtl = ctl.id; veh.acceptUntil = this.t + ACCEPT_HOLD_S; }
    if (yieldNow) veh.acceptCtl = null;
    return yieldNow;
  }

  // Kavşak alanında (ışıklı) hâlâ geçmekte olan ve bu hareketle kesişen bir araç var mı? `at` anında
  _boxBusy(ctl, a, mv, at) {
    if (!mv || !ctl.active?.length) return false;
    for (const m of ctl.active) if (m.approach !== a && m.until > at && movementsConflict(ctl, a, mv, m.approach, m.mv)) return true;
    return false;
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
    // Işıklı kavşakta aracın kavşak alanını işgal süresi: yol uzunluğu (iki kenarın çizim payı + araç boyu) / hız
    const mvNow = ctl.type === 'signal' ? this._movement(veh.route, routeIdx, ctl, a) : null;
    if (mvNow) {
      const dg = this._drawGeom(), span = dg.aE[edge.index] + dg.aS[mvNow.exit] + this.idm.length;
      const turnK = mvNow.turn === 'straight' ? 1 : 1.4, v = Math.max(veh.v, 3);
      ctl.active = (ctl.active ?? []).filter((m) => m.until > now);
      ctl.active.push({ approach: a, mv: mvNow, until: now + span * turnK / v + (veh.v < 3 ? 1.5 : 0.5) });
    }
    if (ctl.type === 'signal') {
      // Işıklı kavşakta da kesişen (dik) yaklaşımlar, araç kavşaktan çıkana dek bekletilir; aynı fazı paylaşanlar hariç
      const mine = new Set((A.phases ?? [{ phase: A.phase }]).map((x) => x.phase));
      ctl.approaches.forEach((B, b) => {
        if (b === a) return;
        const rel = relation(A.heading, B.heading);
        if (rel !== 'left' && rel !== 'right') return;
        if ((B.phases ?? [{ phase: B.phase }]).some((x) => mine.has(x.phase))) return;
        ctl.blockedUntil[b] = Math.max(ctl.blockedUntil[b], now + cfg.conflictClear);
      });
      return;
    }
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
        const e = this.graph.edges[A.edge], a = this._drawGeom().aE[A.edge], k2 = this.queues[A.edge].length;
        const pt = pointAlong(e.pts, e.cum, e.length - a);
        const side = (this.twoWay[A.edge] ? k2 * LANE_WIDTH_M : k2 * LANE_WIDTH_M / 2) + 0.8;
        heads.push({ control: ctl.id, key: ctl.key, approach: k, source: ctl.source, mode: ctl.mode, level: e.level ?? 0,
          x: pt.x + Math.sin(pt.heading) * side, y: pt.y - Math.cos(pt.heading) * side, h: pt.heading });
      });
    }
    return heads;
  }

  // Araç sinyali (çizim): 0 yok, 1 sol, 2 sağ. positions() ile aynı sırada.
  // Çizimde aracın kenar üzerindeki konumu: aynı _drawPoint mantığı. Kenara bir kavşak eğrisiyle girildiyse çizim yolu
  // önce eğri (c.length), sonra düz kısım (inner); araç kenarın sonuna (pos = e.length) vardığında dur çizgisindedir.
  // Dönüş: { remain: dur çizgisine kalan çizim mesafesi (m), onCurve: araç hâlâ girdiği kavşağın eğrisinde mi }
  _drawProgress(veh, ei, l) {
    const dg = this._drawGeom(), e = this.graph.edges[ei], inner = Math.max(0, e.length - dg.aS[ei] - dg.aE[ei]);
    const s = Math.min(Math.max(veh.pos, 0), e.length) / e.length;
    const pi = veh.routeIdx > 0 ? veh.route?.[veh.routeIdx - 1] : undefined;
    const curve = pi !== undefined && this.graph.edges[pi]?.to === e.from ? this._curve(pi, veh.fromLane ?? 0, ei, l).length : 0;
    const D = s * (curve + inner);
    return { remain: curve + inner - D, onCurve: curve > 0 && D < curve };
  }

  // Dönüş sinyali: araç dur çizgisine ≤ SIGNAL_LEAD_M kala dönüş yönüne yanar (kırmızıda çizgide bekleyen dönecek araç
  // dahil), kavşağın dönüş eğrisi boyunca yanık kalır, yeni yola düz girince söner. 1 = sol / geri dönüş, 2 = sağ.
  turnSignals(target) {
    const n = this.vehicleCount, out = target && target.length >= n ? target : new Uint8Array(n);
    const g = this.graph; let i = 0;
    const code = (t) => (t === 'left' || t === 'uturn' ? 1 : t === 'right' ? 2 : 0);
    const turnAt = (route, idx) => {
      const e = g.edges[route[idx]];
      if (!this.junctionNode[e.to]) return 'straight';
      const ec = this.rules ? this.jx.edgeControl[route[idx]] : null;
      if (ec && ec !== 'internal') return this._movement(route, idx, ec.control, ec.approach)?.turn ?? 'straight';
      return turnOf(this.inHeading[route[idx]], this.outHeading[route[idx + 1]]);
    };
    for (let ei = 0; ei < this.queues.length; ei++) {
      const qs = this.queues[ei];
      for (let l = 0; l < qs.length; l++) for (const veh of qs[l]) {
        const { remain, onCurve } = this._drawProgress(veh, ei, l);
        let c = 0;
        if (onCurve) c = code(turnAt(veh.route, veh.routeIdx - 1));
        if (!c && veh.routeIdx + 1 < veh.route.length && remain <= SIGNAL_LEAD_M) c = code(turnAt(veh.route, veh.routeIdx));
        out[i++] = c;
      }
    }
    return out;
  }

  signalStates(heads, target) {
    const out = target && target.length >= heads.length ? target : new Uint8Array(heads.length);
    heads.forEach((h, i) => { const st = signalState(this.jx.controls[h.control], h.approach, this.t); out[i] = st === 'G' ? 2 : st === 'Y' ? 1 : 0; });
    return out;
  }

  // Haritada kavşak seçme / ekleme / inceleme için tüm kavşak özetleri
  junctionSummaries() {
    if (!this.rules || !this.jx) return [];
    return this.jx.controls.map((ctl) => {
      const levels = ctl.approaches.map((a) => this.graph.edges[a.edge].level ?? 0);
      const level = levels.length ? Math.max(...levels) : 0;
      return {
        id: ctl.id, key: ctl.key, clusterKey: ctl.clusterKey ?? ctl.key,
        type: ctl.type, source: ctl.source ?? null, mode: ctl.mode ?? null, override: ctl.override ?? null,
        x: ctl.center.x, y: ctl.center.y, level, approaches: ctl.approaches.length,
        cycle: ctl.cycle ?? null,
        phases: ctl.phases ? ctl.phases.map((p) => ({ green: Math.round(p.green * 10) / 10, moves: p.moves ?? 'all', approaches: p.approaches.length })) : null,
      };
    });
  }

  // Her sinyalli kavşak için canlı faz, durum kodu (0:R, 1:Y, 2:G), kalan süre ve yaklaşım kuyruk sayısı
  signalTiming(target) {
    if (!this.rules || !this.jx) return new Float32Array(0);
    const sigs = this.jx.controls.filter((c) => c.type === 'signal');
    const out = target && target.length >= sigs.length * 4 ? target : new Float32Array(sigs.length * 4);
    sigs.forEach((ctl, idx) => {
      const d = signalDetails(ctl, this.t);
      let queued = 0;
      for (const a of ctl.approaches) {
        for (const q of this.queues[a.edge]) {
          for (const veh of q) if (veh.v < QUEUE_SPEED) queued++;
        }
      }
      const off = idx * 4;
      out[off] = d.phase;
      out[off + 1] = d.state === 'G' ? 2 : d.state === 'Y' ? 1 : 0;
      out[off + 2] = d.remainingS;
      out[off + 3] = queued;
    });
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
      this._countFlow(veh.route[0], now);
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
    if (nextIdx >= veh.route.length) {
      // Hedef: alan sınırındaki kapıdan çıkan araç hızını korur (alanın dışında yoluna devam eder). İçerideki hedefe
      // (bina / otopark) giden araç ise park eder gibi yavaşlar; ekranda tam hızla birden kaybolmaz. Gelişmiş profil.
      if (!this.turnSpeeds || this.graph.nodes[edge.to].gateway) return { gap: Infinity, speed: 0 };
      return { gap: dist + this.idm.s0 + PARK_OVERRUN_M, speed: 0 };
    }
    // Kavşak: kurallı modelde sinyal / yol verme / boşalma aralığı; basit modelde kapı, araç oraya varana kadar
    // da meşgulse. Her iki durumda dur çizgisi durağan engel gibi davranır.
    let stop = null;
    if (this.rules) {
      // Dur çizgisi: IDM durağan engelin s0 kadar gerisinde durur; araç çizginin hemen önünde dursun diye
      // engel s0 − 0,5 m ileriye konur (aksi halde çizgiye varmak için kalkıp yeniden karar vermesi gerekir).
      if (this._junctionObstacle(veh, edge, dist)) stop = { gap: Math.max(dist + this.idm.s0 - STOP_LINE_MARGIN_M, 0), speed: 0 };
    } else {
      const g = this._gate(edge, veh.lane);
      if (g && g.gate[g.slot] > this.t + dist / Math.max(veh.v, 0.5)) stop = { gap: Math.max(dist, 0), speed: 0 };
    }
    const ahead = this._entryAhead(veh, edge.index);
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
    // Kırmızıda / yol vermede dur çizgisi de engeldir; ama çizgiyi yeni geçmiş, arkası hâlâ bu kenarda duran araç
    // (sonraki kenarın dolu kısa bağlantısı) çizgiden daha yakın olabilir: hangisi yakınsa ona göre durulur.
    return stop && stop.gap <= best.gap ? stop : best;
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
          let a = idmAcceleration(veh.v, this.speedFactor === 1 ? edge.speed : edge.speed * this.speedFactor, gap, speed, p);
          if (k === 0 && this.turnSpeeds) a = Math.min(a, this._turnLimit(veh, edge));
          if (this.turnSpeeds) a = Math.min(a, this._bendLimit(veh, edge));
          acc.set(veh.id, a);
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
      const gate = this._gate(edge, veh.lane);
      const ahead = this._entryAhead(veh, ei);
      const control = this.rules ? this._junctionAllows(veh, edge, now, true) : (!gate || gate.gate[gate.slot] <= now);
      const open = control && ahead.gap - overflow >= ENTRY_MIN_GAP;
      if (open) {
        const fromLane = veh.lane, fromIdx = veh.routeIdx;
        queue.shift(); veh.traveled += edge.length; veh.routeIdx++; veh.edge = nextEi; veh.fromLane = fromLane; veh.lane = ahead.lane;
        veh.pos = Math.min(overflow, g.edges[nextEi].length);
        veh.waitSince = null; this.queues[nextEi][ahead.lane].push(veh);
        this._countFlow(nextEi, now);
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
    if (inWindow && this.edgeQueue) this._sampleQueues();
    if (count > 0 && speedSum < 1e-6) this.stoppedStreak += dt; else this.stoppedStreak = 0;
    if (this.stoppedStreak >= GRIDLOCK_SECONDS) this.stats.gridlock = true;
    if (this.rules && this.junctionCfg.signalMode === 'actuated') updateActuatedSignals(this.jx, g, this.queues, dt);
    this.t = now; this.tick++;
  }

  _complete(veh, now) {
    this.stats.completedAll++;
    // Kullanıcının yönlendirdiği araç ortalamalara katılmaz (serbest akış referansı artık geçerli değil)
    if (!veh.guided && now > this.warmup && now <= this.warmup + this.measure + 1e-9) {
      const travel = now - veh.entered, s = this.stats;
      s.completed++; s.sumTravel += travel; s.sumFree += veh.freeFlow; s.sumDistance += veh.distance;
      s.delayRatioSum += travel / Math.max(veh.freeFlow, 1e-9);
    }
  }

  run() { while (!this.finished) this.step(); return this.summary(); }

  summary() {
    const s = this.stats;
    // Ölçüm sonunda yolculuğu bitmemiş araçlar (öneri: tamamlanma oranı ve ağda geçen süreyle ayrıca raporlanır)
    let unfinished = 0, unfinishedTime = 0;
    for (const qs of this.queues) for (const q of qs) for (const veh of q) { unfinished++; unfinishedTime += this.t - veh.entered; }
    const demand = s.arrivals - s.unroutable;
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
      completionRate: demand ? s.completedAll / demand : null, meanUnfinishedInNetworkS: unfinished ? unfinishedTime / unfinished : null,
      backlogAtEnd: this.backlog.length, inNetworkAtEnd: this.vehicleCount,
      overlapEvents: s.overlaps, gridlock: s.gridlock, hardStops: s.hardStops, junctionControl: this.junctionCfg.control,
      routing: this.routingCfg.routing, reroutes: s.reroutes,
      externalTripShare: s.arrivals ? s.external / s.arrivals : 0, throughTripShare: s.arrivals ? s.through / s.arrivals : 0,
      ...(this.speedFactor !== 1 ? { speedFactor: this.speedFactor } : {}),
    };
  }

  // ── Çizim (model durumu ve ölçümler bundan etkilenmez) ─────────────────────────────────────

  // Düğüm çizim payları: kenarın başında (aS) ve sonunda (aE) kavşak / bükülme için ayrılan metre. İlk çağrıda kurulur.
  _drawGeom() {
    if (this._dg) return this._dg;
    const g = this.graph;
    const r = g.nodes.map((_, i) => {
      if (!this.junctionNode[i]) return BEND_INSET_M;
      let w = 0;
      for (const ei of [...g.out[i], ...g.inc[i]]) {
        const e = g.edges[ei];
        w = Math.max(w, classWidth(e.highway, Math.max(1, e.lanes | 0) * (this.twoWay[ei] ? 2 : 1)));
      }
      return Math.min(JUNCTION_INSET_MAX, Math.max(JUNCTION_INSET_MIN, w / 2 + 0.5));
    });
    const aS = Float64Array.from(g.edges, (e) => Math.min(r[e.from], e.length * DRAW_INSET_SHARE));
    const aE = Float64Array.from(g.edges, (e) => Math.min(r[e.to], e.length * DRAW_INSET_SHARE));
    this._dg = { aS, aE, curves: new Map() };
    return this._dg;
  }

  // Önceki kenarın (pi, şerit fl) dur çizgisinden kenarın (ei, şerit l) başına dönüş eğrisi. Eğri yol orta
  // çizgisindedir, şerit kayması o0 → o3 arasında değişir. Geri dönüşte iki uç aynı çizgide olduğundan kayma
  // eğriye gömülür (baked): uçlar şeridin kendisidir, araç karşı şeride yay çizerek geçer.
  _curve(pi, fl, ei, l) {
    const dg = this._drawGeom(), key = `${pi}:${fl}:${ei}:${l}`;
    let c = dg.curves.get(key);
    if (c) return c;
    const g = this.graph, P = g.edges[pi], E = g.edges[ei];
    const a = pointAlong(P.pts, P.cum, P.length - dg.aE[pi]), b = pointAlong(E.pts, E.cum, dg.aS[ei]);
    const o0 = laneOffset(fl, this.queues[pi].length, this.twoWay[pi]), o3 = laneOffset(l, this.queues[ei].length, this.twoWay[ei]);
    const turn = Math.abs(angleDiff(a.heading, b.heading)) * Math.PI / 180, baked = turn > 150 * Math.PI / 180;
    const p0 = baked ? [a.x + Math.sin(a.heading) * o0, a.y - Math.cos(a.heading) * o0] : [a.x, a.y];
    const p3 = baked ? [b.x + Math.sin(b.heading) * o3, b.y - Math.cos(b.heading) * o3] : [b.x, b.y];
    // Dairesel yayın kübik Bézier tutamacı: (4/3)·tan(θ/4)·R, kiriş 2R·sin(θ/2) → tutamaç / kiriş oranı
    const chord = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
    const ratio = turn < 1e-3 ? 1 / 3 : (4 / 3) * Math.tan(turn / 4) / (2 * Math.sin(turn / 2));
    const d = Math.max(chord * ratio, baked ? 1 : 0);
    const p1 = [p0[0] + Math.cos(a.heading) * d, p0[1] + Math.sin(a.heading) * d];
    const p2 = [p3[0] - Math.cos(b.heading) * d, p3[1] - Math.sin(b.heading) * d];
    const pts = [p0, p1, p2, p3], cum = [0];
    let prev = p0;
    for (let k = 1; k <= CURVE_SAMPLES; k++) {
      const q = bezier(pts, k / CURVE_SAMPLES);
      cum.push(cum[k - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1])); prev = q;
    }
    c = { pts, cum, length: cum[CURVE_SAMPLES], o0, o3, baked, h0: a.heading, h3: b.heading };
    dg.curves.set(key, c);
    return c;
  }

  // Aracın çizim noktası (ön tampon, orta çizgi), yönü ve şerit kayması. Kenarın çizilen yolu: (önceki kenardan
  // geliyorsa) dönüş eğrisi + kenarın [aS, L − aE] iç kısmı; aracın kenardaki konumu bu yola orantılı yayılır.
  // Bekleyen araç (konum = L) dur çizgisinde (L − aE) görünür.
  _drawPoint(veh, ei, l, pos = veh.pos) {
    const dg = this._drawGeom(), e = this.graph.edges[ei], aS = dg.aS[ei], inner = Math.max(0, e.length - aS - dg.aE[ei]);
    const s = Math.min(Math.max(pos, 0), e.length) / e.length, off = laneOffset(l, this.queues[ei].length, this.twoWay[ei]);
    const pi = veh.routeIdx > 0 ? veh.route?.[veh.routeIdx - 1] : undefined;
    if (pi !== undefined && this.graph.edges[pi]?.to === e.from) {
      const c = this._curve(pi, veh.fromLane ?? 0, ei, l), D = s * (c.length + inner);
      if (D < c.length) {
        let k = 1;
        while (k < CURVE_SAMPLES && c.cum[k] < D) k++;
        const u = (k - 1 + (D - c.cum[k - 1]) / (c.cum[k] - c.cum[k - 1] || 1)) / CURVE_SAMPLES;
        const [x, y] = bezier(c.pts, u), [dx, dy] = bezierTangent(c.pts, u);
        const heading = Math.hypot(dx, dy) > 1e-9 ? Math.atan2(dy, dx) : (u < 0.5 ? c.h0 : c.h3);
        const o = c.o0 + (c.o3 - c.o0) * u * u * (3 - 2 * u);
        // Gömülü kaymada çizim katmanının ekleyeceği kayma geri alınır (yakın görünümde nokta tam eğri üstünde)
        return c.baked ? { x: x - Math.sin(heading) * o, y: y + Math.cos(heading) * o, heading, off: o, baked: true } : { x, y, heading, off: o };
      }
      const pt = this._smoothAlong(e, aS + D - c.length);
      return { x: pt.x, y: pt.y, heading: pt.heading, off };
    }
    const pt = this._smoothAlong(e, aS + s * inner);
    return { x: pt.x, y: pt.y, heading: pt.heading, off };
  }

  // Kenar üzerinde nokta; yön ±HEADING_SPAN_M arasındaki kirişten (köşede yön ve şerit kayması sıçramasın)
  _smoothAlong(e, d) {
    const pt = pointAlong(e.pts, e.cum, d);
    if (e.pts.length < 3) return pt;
    const a = pointAlong(e.pts, e.cum, d - HEADING_SPAN_M), b = pointAlong(e.pts, e.cum, d + HEADING_SPAN_M);
    return Math.hypot(b.x - a.x, b.y - a.y) > 0.5 ? { x: pt.x, y: pt.y, heading: Math.atan2(b.y - a.y, b.x - a.x) } : pt;
  }

  // Çizim için araç durumu: [x, y, yön(rad), hız] — x,y aracın ön tamponu, graf orijinine göre metre ofseti.
  // Konum yol orta çizgisindedir; şeridin yanal kayması lateralOffsets() ile ayrı verilir (bkz. _drawPoint).
  positions(target) {
    const n = this.vehicleCount, data = target && target.length >= n * 4 ? target : new Float32Array(n * 4);
    // Gövde yönü fiziksel dönüş hızıyla sınırlanır (MAX_YAW_DEG_S): çok kısa bağlantı parçalarında çizim yolu kırık
    // olduğundan yön bir adımda 80°'yi aşabiliyordu (araç "savruluyordu"). Yalnız çizim.
    const prev = this._yaw ?? new Map(), next = new Map(), maxTurn = MAX_YAW_DEG_S * Math.PI / 180;
    let i = 0;
    for (let ei = 0; ei < this.queues.length; ei++) {
      const qs = this.queues[ei];
      for (let l = 0; l < qs.length; l++) {
        for (const veh of qs[l]) {
          const pt = this._drawPoint(veh, ei, l);
          let h = this._bodyHeading(veh, ei, l, pt);
          const p = prev.get(veh.id);
          if (p && this.t > p.t) {
            const lim = maxTurn * (this.t - p.t), d = Math.atan2(Math.sin(h - p.h), Math.cos(h - p.h));
            if (Math.abs(d) > lim) h = p.h + Math.sign(d) * lim;
          } else if (p) h = p.h;
          next.set(veh.id, { h, t: this.t });
          data[i++] = pt.x; data[i++] = pt.y; data[i++] = h; data[i++] = veh.v;
        }
      }
    }
    this._yaw = next;
    return { count: n, data };
  }

  // Düz geçişte ve geri dönüşte çıkış şeridi, yaklaşma şeridiyle aynı sırada seçilir (soldan sola, sağdan sağa).
  // Şeridi en boş olana bırakmak yan yana iki aracın yolunu çaprazlar (biri sol → sağ, öteki sağ → sol) ve gövdeler
  // kavşakta üst üste biner. Sonraki harekete izinli şeritler dışına çıkılmaz; sağ/sol dönüşte serbest seçim kalır.
  // Aracın bir sonraki kenara girerken göreceği önü: frenleme (_leader) ve giriş kararı aynı şeridi esas almalı,
  // yoksa araç başka şeridin boşluğuna göre fren yapıp çizgide anında durdurulur (hardStops).
  _entryAhead(veh, ei) {
    const ahead = this._clearAhead(veh.route, veh.routeIdx + 1), nextEi = veh.route[veh.routeIdx + 1];
    if (!this.rules || this.laneChoice !== 'turn' || !['straight', 'uturn'].includes(this._turnClass(ei, nextEi))) return ahead;
    const want = this._nestLane(veh, nextEi, ahead);
    return want === ahead.lane ? ahead : this._clearAhead(veh.route, veh.routeIdx + 1, want);
  }

  // Dönüş: zorlanacak çıkış şeridi (ahead.lane ile aynıysa değişiklik yok).
  _nestLane(veh, nextEi, ahead) {
    const want = Math.min(veh.lane, this.queues[nextEi].length - 1);
    return !((this._laneMask(nextEi, veh.route[veh.routeIdx + 2]) >> want) & 1) ? ahead.lane : want;
  }

  // Gövde yönü: ön tampondan arka tampona (araç boyu geride) yol üzerindeki noktaya giden doğru. Teğet yön kullanılırsa
  // dönüşte gövde yoldan dışarı savrulur ve yandaki şeritte bekleyen araca girer; arka tamponu yolda tutmak bunu önler.
  // Kenarın başında arka tampon önceki kenarda kalır: eğrinin başlangıç teğeti boyunca düz geriye uzatılır.
  _bodyHeading(veh, ei, l, front) {
    if (front.baked) return front.heading; // geri dönüş yayı: arka tampon yönü kararsız, teğet yön
    const L = this.idm.length, back = veh.pos - L;
    const rear = this._drawPoint(veh, ei, l, Math.max(back, 0));
    if (rear.baked) return front.heading;
    let rx = rear.x, ry = rear.y;
    if (back < 0) { rx -= Math.cos(rear.heading) * -back; ry -= Math.sin(rear.heading) * -back; }
    // Yanal kayma (şerit) uçlarda farklı olabilir: gerçek dünya konumları üzerinden bakılır
    const fx = front.x + Math.sin(front.heading) * front.off, fy = front.y - Math.cos(front.heading) * front.off;
    const bx = rx + Math.sin(rear.heading) * rear.off, by = ry - Math.cos(rear.heading) * rear.off;
    const dx = fx - bx, dy = fy - by;
    if (Math.hypot(dx, dy) < 0.3) return front.heading; // araç çok yavaş/kısa: teğet yön
    // Gövde = arka tampondan ön tampona kiriş: konumla sürekli değişir (teğete geçiş yapılırsa keskin dönüşte yön sıçrar)
    return Math.atan2(dy, dx);
  }

  // positions() ile aynı sırada, araçların orta çizgiye göre sağa yanal kayması (m; tek yönlüde ortalı, çift yönlüde
  // sağ yarı; dönüş eğrisinde iki şerit arasında geçiş)
  lateralOffsets(target) {
    const n = this.vehicleCount, out = target && target.length >= n ? target : new Float32Array(n);
    let i = 0;
    for (let ei = 0; ei < this.queues.length; ei++) {
      const qs = this.queues[ei];
      for (let l = 0; l < qs.length; l++) for (const veh of qs[l]) out[i++] = this._drawPoint(veh, ei, l).off;
    }
    return out;
  }

  // Dur çizgileri: kavşağa giren ve yol vermesi / ışıkta durması gereken yaklaşımlar (kurallı modelde öncelikli
  // ana yol çizgisizdir; basit modelde her kavşak girişi kapılıdır). Çizgi şerit grubunu dik keser.
  // Her biri: x, y (orta çizgide), nx, ny (sağ normal), o1..o2 (yanal kayma aralığı, m), level.
  stopLines() {
    const g = this.graph, dg = this._drawGeom(), out = [];
    g.edges.forEach((e, ei) => {
      if (!this.junctionNode[e.to]) return;
      let kind = 'signal';
      if (this.rules) {
        const ec = this.jx.edgeControl[ei];
        if (!ec || ec === 'internal' || (ec.control.type !== 'signal' && !ec.control.approaches[ec.approach].yields)) return;
        kind = ec.control.type === 'signal' ? 'signal' : 'yield';
      }
      const k = this.queues[ei].length, pt = pointAlong(e.pts, e.cum, Math.min(e.length, e.length - dg.aE[ei] + 0.6));
      const [o1, o2] = this.twoWay[ei] ? [0.15, k * LANE_WIDTH_M] : [-k * LANE_WIDTH_M / 2, k * LANE_WIDTH_M / 2];
      out.push({ x: pt.x, y: pt.y, nx: Math.sin(pt.heading), ny: -Math.cos(pt.heading), o1, o2, level: e.level ?? 0, kind });
    });
    return out;
  }

  // Şerit okları: kavşağa giren çok şeritli yaklaşımlarda her şeridin izinli hareketleri (dönüşe göre şerit açıkken).
  // Her biri: x, y (orta çizgide, dur çizgisinin ~7 m gerisinde), heading, off (şerit kayması), moves, level.
  laneArrows() {
    if (this.laneChoice !== 'turn') return [];
    const g = this.graph, dg = this._drawGeom(), out = [];
    g.edges.forEach((e, ei) => {
      const k = this.queues[ei].length;
      if (k < 2 || !this.junctionNode[e.to] || e.length < 25) return;
      const table = this._laneTable(ei);
      if (!table.moves.size) return;
      const pt = pointAlong(e.pts, e.cum, Math.max(0, e.length - dg.aE[ei] - 7));
      for (let l = 0; l < k; l++) {
        const moves = ['left', 'straight', 'right'].filter((m) => table.moves.has(m) && ((table[m] >> l) & 1));
        if (moves.length) out.push({ x: pt.x, y: pt.y, heading: pt.heading, off: laneOffset(l, k, this.twoWay[ei]), moves, level: e.level ?? 0 });
      }
    });
    return out;
  }

  // Kenar başına şerit grubunun ortası (yoğunluk boyaması için)
  edgeOffsets() { return this.graph.edges.map((e, ei) => groupOffset(this.queues[ei].length, this.twoWay[ei])); }

  // Kuyruk boyaması: kenar başına [kuyruk başı, kuyruk sonu, yavaş başı, yavaş sonu] (çizim mesafesi, kenar başından m).
  // Kuyruk: öndeki araçtan geriye kesintisiz duran/sürünen (< QUEUE_SPEED) araçlar; yavaş: < SLOW_SPEED.
  // Şeritlerden en uzunu alınır. Kuyruk yoksa baş = son. Koordinatlar positions() ile aynı ölçekte (iç pay dahil).
  queueExtents(target) {
    const edges = this.graph.edges, out = target && target.length >= edges.length * 4 ? target : new Float32Array(edges.length * 4);
    const len = this.idm.length, dg = this._drawGeom();
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei], a = dg.aS[ei], b = dg.aE[ei], k = Math.max(0, e.length - a - b) / e.length;
      const draw = (pos) => a + Math.min(Math.max(pos, 0), e.length) * k;
      let qs = Infinity, qe = -Infinity, ss = Infinity, se = -Infinity;
      for (const q of this.queues[ei]) {
        let i = 0;
        // Kuyruk ve yavaş bölge baştaki araçtan başlar; arada hızlı araç varsa orada biter
        while (i < q.length && q[i].v < QUEUE_SPEED) i++;
        if (i) { qs = Math.min(qs, draw(q[i - 1].pos - len)); qe = Math.max(qe, draw(q[0].pos)); }
        let j = 0;
        while (j < q.length && q[j].v < SLOW_SPEED) j++;
        if (j) { ss = Math.min(ss, draw(q[j - 1].pos - len)); se = Math.max(se, draw(q[0].pos)); }
      }
      const end = e.length - b;
      out.set(Number.isFinite(qs) ? [qs, qe] : [end, end], ei * 4);
      out.set(Number.isFinite(ss) ? [ss, se] : [end, end], ei * 4 + 2);
    }
    return out;
  }

  // positions() ile aynı sırada aracın bulunduğu yolun çizim katmanı (köprü / zemin / alt geçit)
  vehicleLevels() {
    const out = new Int8Array(this.vehicleCount);
    let i = 0;
    this.queues.forEach((qs, ei) => { const level = this.graph.edges[ei].level ?? 0; for (const q of qs) for (let j = 0; j < q.length; j++) out[i++] = level; });
    return out;
  }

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
