// Worker mesaj mantığı (saf JS; Worker olmadan test edilebilir).
// sim.worker.js yalnızca postMessage / zamanlayıcı bağlantısını yapar.
import { buildRoadGraph } from './roadGraph.js';
import { ROUTING_DEFAULTS } from './engine.js';
import { DEFAULT_EXTERNAL_SHARE } from './demand.js';
import { JUNCTION_DEFAULTS, classifyJunctions } from './junctions.js';
import { applyProfile } from './profiles.js';

// Kimliksiz (Mapbox karosu / elle çizilmiş) yollarda çıkmaz ucu en yakın yola bağlama toleransı.
// Karo sınırlarında ve sadeleştirmede yol uçları birkaç metre kopuk kalıyor; 1,5 m ağı onlarca parçaya bölüyordu.
// OSM düğüm kimlikli yollar bundan etkilenmez (yalnız ortak düğümden bağlanır).
export const GRAPH_DEFAULTS = Object.freeze({ snapToleranceM: 8, gatewayM: 25, arterialGatewayM: 60 });

// init mesajından graf seçenekleri: alan sınırı verilmezse yolların kutusu kullanılır.
// Araştırma profilinde sınır null'dır: dış kapı üretilmez.
export function graphOptions(input = {}) {
  const msg = applyProfile(input);
  return { boundary: msg.boundary === undefined || (msg.boundary === null && msg.profile !== 'research') ? 'auto' : msg.boundary, snapToleranceM: msg.snapToleranceM ?? GRAPH_DEFAULTS.snapToleranceM,
    gatewayM: msg.gatewayM ?? GRAPH_DEFAULTS.gatewayM,
    arterialGatewayM: msg.arterialGatewayM ?? GRAPH_DEFAULTS.arterialGatewayM, laneMode: msg.laneMode ?? 'osm', speedMode: msg.speedMode ?? 'fixed' };
}
import { nodeWeights } from './demand.js';
import { buildScenarios } from './scenarios.js';
import { Simulation, DT, DENSITIES, QUEUE_SPEED } from './engine.js';
import { SEEDS } from './rng.js';
import { makeProjection } from './geo.js';

const GUIDE_SNAP_M = 60; // rota noktası en yakın kavşağa / yol ucuna en çok bu kadar uzak olabilir
const MAX_STEPS_PER_TICK = 100; // yavaş kare durumunda bile arayüzü kilitlememek için üst sınır
// Yol yoğunluğu: kenardaki araçların ortalama hızı / serbest akış hızı, karelere göre üstel yumuşatılır
// (tek bir aracın kavşakta kısa duruşu yolu hemen kırmızıya çevirmesin; boşalan yol yavaşça normale döner)
const CONGESTION_RISE = 0.25, CONGESTION_DECAY = 0.05;
// Kuyruk boyaması: uzayan kuyruk hemen, eriyen kuyruk yavaşça gösterilir (titreşmesin)
const QUEUE_SHRINK = 0.12;

// raw: motorun anlık [baş, son, baş, son] değerleri; shown: ekrandaki (yumuşatılmış) değerler. Dışa açık: test.
export function smoothQueues(shown, raw) {
  for (let i = 0; i < raw.length; i += 2) {
    const [rs, re] = [raw[i], raw[i + 1]], ss = shown[i], empty = rs >= re;
    if (!(shown[i + 1] > ss)) { shown[i] = rs; shown[i + 1] = re; continue; } // önceki karede yoktu
    if (empty) { shown[i] = ss + QUEUE_SHRINK * (shown[i + 1] - ss); if (shown[i + 1] - shown[i] < 0.5) shown[i] = shown[i + 1]; continue; }
    shown[i] = rs < ss ? rs : ss + QUEUE_SHRINK * (rs - ss);
    shown[i + 1] = Math.max(re, shown[i + 1] - QUEUE_SHRINK * (shown[i + 1] - re));
  }
  return shown;
}

// Kenar başına hız oranını günceller; dolu kenarları işaretler. Dışa açık: testlerde kullanılır.
export function updateCongestion(level, occupied, lanes, edges) {
  for (let ei = 0; ei < lanes.length; ei++) {
    const lane = lanes[ei];
    if (lane.length) {
      let sum = 0;
      for (const veh of lane) sum += veh.v;
      const ratio = Math.min(1, sum / lane.length / Math.max(edges[ei].speed, 0.1));
      level[ei] += CONGESTION_RISE * (ratio - level[ei]);
      occupied[ei] = 1;
    } else {
      level[ei] += CONGESTION_DECAY * (1 - level[ei]);
      occupied[ei] = 0;
    }
  }
}

// Darboğaz listesi: kenar başına kuyruktaki (QUEUE_SPEED altı) araçlar aynı yolun (wayId) parçalarında toplanır;
// en çok kuyruk olan `limit` yol döner. Yalnız gösterim içindir; ölçümlere girmez.
export function hotspots(sim, limit = 5) {
  const byWay = new Map(), edges = sim.graph.edges;
  sim.queues.forEach((qs, ei) => {
    let queued = 0, n = 0, speed = 0;
    for (const q of qs) for (const veh of q) { n++; speed += veh.v; if (veh.v < QUEUE_SPEED) queued++; }
    if (!queued) return;
    const e = edges[ei], key = e.wayId ?? `e${ei}`;
    let w = byWay.get(key);
    if (!w) byWay.set(key, (w = { key, name: e.name ?? null, highway: e.highway ?? null, queued: 0, vehicles: 0, speedSum: 0, edges: [] }));
    w.queued += queued; w.vehicles += n; w.speedSum += speed; w.edges.push(ei);
  });
  return [...byWay.values()].filter((w) => w.queued >= 2).sort((a, b) => b.queued - a.queued).slice(0, limit)
    .map(({ speedSum, ...w }) => ({ ...w, meanSpeedKmh: w.vehicles ? (speedSum / w.vehicles) * 3.6 : 0 }));
}

export function createSimController(post) {
  let scenarios = null, weights = null, sim = null, playing = false, accumulator = 0;
  let level = null, occupied = null, queues = null, networkVersion = 0, heads = [];
  const cfg = { profile: 'advanced', scenario: 'S0', rate: DENSITIES.medium, seed: SEEDS[0], speed: 1,
    routing: ROUTING_DEFAULTS.routing, externalShare: DEFAULT_EXTERNAL_SHARE, junctionControl: JUNCTION_DEFAULTS.control,
    signalPolicy: JUNCTION_DEFAULTS.signalPolicy, tlsGuess: JUNCTION_DEFAULTS.tlsGuess, signalMode: JUNCTION_DEFAULTS.signalMode,
    signalCycle: JUNCTION_DEFAULTS.cycle, protectedLeft: JUNCTION_DEFAULTS.protectedLeft, signalOverrides: {},
    speedFactor: 1 }; // İBB kalibrasyonunun arzulanan hız çarpanı; araştırma profilinde her zaman 1

  const signalOpts = () => ({
    control: cfg.junctionControl, signalPolicy: cfg.signalPolicy, tlsGuess: cfg.tlsGuess,
    signalMode: cfg.signalMode, cycle: cfg.signalCycle, protectedLeft: cfg.protectedLeft,
    signalOverrides: cfg.signalOverrides,
  });

  const rebuild = (overrides = {}) => {
    if (!scenarios) return;
    const sc = scenarios[cfg.scenario] ?? scenarios.S0;
    sim = new Simulation(sc.graph, weights, { rate: cfg.rate, seed: cfg.seed, routing: cfg.routing, externalShare: cfg.externalShare,
      junctionControl: cfg.junctionControl, signalPolicy: cfg.signalPolicy, tlsGuess: cfg.tlsGuess,
      signalMode: cfg.signalMode, signalCycle: cfg.signalCycle, protectedLeft: cfg.protectedLeft,
      signalOverrides: cfg.signalOverrides, turnSpeeds: cfg.profile !== 'research', turnRules: cfg.profile !== 'research', demandGraph: sc.demandGraph ?? sc.graph,
      speedFactor: cfg.profile === 'research' ? 1 : cfg.speedFactor, ...overrides });
    accumulator = 0;
    const edges = sim.graph.edges;
    level = new Float32Array(edges.length).fill(1); occupied = new Uint8Array(edges.length); queues = new Float32Array(edges.length * 4);
    heads = sim.signalHeads();
    // Senaryo ağı (S1 kapatma / S2 bağlantı) farklı kenarlara sahip; çizim için kenar geometrisi her kurulumda gönderilir.
    // Sinyal başları (konum) da burada; anlık renkleri her karede gelir.
    // offsets: kenarın şerit grubu ortasının yanal kayması; lanes: şerit sayısı (yoğunluk boyaması için)
    post({ type: 'network', version: ++networkVersion, origin: sim.graph.origin, edges: edges.map(e => e.pts),
      offsets: sim.edgeOffsets(), lanes: sim.queues.map((qs) => qs.length), signals: heads.map((h) => [h.x, h.y]),
      signalHeadsMeta: heads.map((h) => ({ control: h.control, key: h.key, approach: h.approach, source: h.source, mode: h.mode, h: h.h })),
      levels: edges.map((e) => e.level ?? 0), signalLevels: heads.map((h) => h.level),
      stopLines: sim.stopLines(), laneArrows: sim.laneArrows(), junctions: sim.junctionSummaries(),
      junctionCounts: sim.rules ? sim.jx?.counts ?? null : null });
    emitFrame();
  };

  const emitFrame = () => {
    if (!sim) return;
    const { count, data } = sim.positions();
    const out = data.slice(0, count * 4);
    const ids = sim.vehicleIds(), offsets = sim.lateralOffsets(), vehicleLevels = sim.vehicleLevels(), blinkers = sim.turnSignals(); // offsets: araç başına şerit kayması (m)
    updateCongestion(level, occupied, sim.edgeVehicles(), sim.graph.edges);
    const levelOut = level.slice(), occupiedOut = occupied.slice(), queueOut = smoothQueues(queues, sim.queueExtents()).slice();
    let speedSum = 0;
    for (let i = 0; i < count; i++) speedSum += out[i * 4 + 3];
    const s = sim.stats, signals = sim.signalStates(heads), signalTiming = sim.signalTiming();
    post({ type: 'frame', t: sim.t, count, data: out, ids, offsets, vehicleLevels, blinkers, network: networkVersion, level: levelOut, occupied: occupiedOut, queues: queueOut, origin: sim.graph.origin, signals, signalTiming,
      live: { vehicles: count, backlog: sim.backlog.length, meanSpeedKmh: count ? (speedSum / count) * 3.6 : 0,
        // Ölçüm penceresi (ısınmadan sonra) özetleri; arayüz göstergeleri için
        t: sim.t, warmup: sim.warmup, measure: sim.measure,
        arrivals: s.arrivals, entered: s.entered, completedTotal: s.completedAll, completedInWindow: s.completed,
        meanTravelTimeS: s.completed ? s.sumTravel / s.completed : null, gridlock: s.gridlock,
        routing: cfg.routing, reroutes: s.reroutes, externalTrips: s.external, throughTrips: s.through,
        profile: cfg.profile, junctionControl: cfg.junctionControl, hardStops: s.hardStops,
        junctionCounts: sim.rules ? sim.jx?.counts ?? null : null,
        signalPolicy: cfg.signalPolicy, signalMode: cfg.signalMode, hotspots: hotspots(sim) } },
    [out.buffer, ids.buffer, offsets.buffer, vehicleLevels.buffer, blinkers.buffer, levelOut.buffer, occupiedOut.buffer, queueOut.buffer, signals.buffer, signalTiming.buffer]);
  };

  function handle(msg) {
    switch (msg.type) {
      case 'init': {
        playing = false;
        msg = applyProfile(msg);
        const graph = buildRoadGraph(msg.roads, graphOptions(msg));
        if (graph.nodes.length < 2 || !graph.edges.length) {
          post({ type: 'error', message: 'Sürülebilir yol ağı oluşturulamadı (yol verisi yok veya bağlantısız).' }); return;
        }
        const demand = nodeWeights(graph, msg.buildings, { floorsMode: msg.floorsMode ?? 'median' });
        weights = demand.weights;
        Object.assign(cfg, { profile: msg.profile ?? 'advanced', scenario: msg.scenario ?? 'S0', rate: msg.rate ?? cfg.rate, seed: msg.seed ?? cfg.seed,
          routing: msg.routing ?? cfg.routing, externalShare: msg.externalShare ?? cfg.externalShare,
          junctionControl: msg.junctionControl ?? cfg.junctionControl,
          signalPolicy: msg.signalPolicy ?? cfg.signalPolicy, tlsGuess: msg.tlsGuess ?? cfg.tlsGuess,
          signalMode: msg.signalMode ?? cfg.signalMode, signalCycle: msg.signalCycle ?? cfg.signalCycle,
          protectedLeft: msg.protectedLeft ?? cfg.protectedLeft, signalOverrides: msg.signalOverrides ?? cfg.signalOverrides,
          speedFactor: msg.speedFactor ?? cfg.speedFactor });
        if (cfg.profile !== 'research' && msg.externalShare == null) cfg.externalShare = DEFAULT_EXTERNAL_SHARE; // önceki profilden kalmasın
        // S1 / S2: önerilen ilk üç adaydan seçilen (closureRank / connectorRank); S2 binaların içinden geçmez
        // auto: false (arayüz): öneri yok; S1 ve S2 yalnız kullanıcının seçtiği kapatma / çizdiği yolla kurulur
        // Uygulanamayan seçimler nedeniyle birlikte arayüze bildirilir
        let rejected = null;
        scenarios = buildScenarios(graph, weights, { closeWayId: msg.closeWayId, closeAt: msg.closeAt, connector: msg.connector, closureRank: msg.closureRank ?? 0, connectorRank: msg.connectorRank ?? 0,
          buildings: msg.buildings, externalShare: cfg.externalShare, auto: msg.auto ?? true, onRejected: (r) => { rejected = r; } });
        // Birlikte (S3) istendi ama kapatma ya da yeni yol kurulamadıysa kurulabilen kısmı gösterilir
        if (cfg.scenario === 'S3' && !scenarios.S3) cfg.scenario = scenarios.S1 ? 'S1' : scenarios.S2 ? 'S2' : 'S0';
        const closureRejected = rejected.closures.find((r) => !r.onlyWithLinks) ?? null, connectorRejected = rejected.connectors[0] ?? null;
        post({ type: 'ready', initId: msg.initId ?? null, scenario: cfg.scenario, closureRejected, connectorRejected, rejected, origin: graph.origin, graph: graph.report, demand: { ...demand, weights: undefined },
          junctions: cfg.profile === 'research' ? null : classifyJunctions(graph, signalOpts()).counts, profile: cfg.profile,
          scenarios: Object.fromEntries(Object.entries(scenarios).map(([k, v]) => [k, { description: v.description, closure: v.closure, connector: v.connector }])) });
        rebuild(); break;
      }
      case 'configure': {
        const locked = ['routing', 'junctionControl', 'signalPolicy', 'tlsGuess', 'signalMode', 'signalCycle', 'protectedLeft', 'signalOverrides', 'speedFactor'];
        if (cfg.profile === 'research') {
          msg = { ...msg };
          for (const k of locked) delete msg[k];
        }
        const rebuildKeys = ['scenario', 'rate', 'seed', 'routing', 'junctionControl', 'signalPolicy', 'tlsGuess', 'signalMode', 'signalCycle', 'protectedLeft', 'signalOverrides', 'speedFactor'];
        for (const k of ['speed', ...rebuildKeys]) if (msg[k] !== undefined) cfg[k] = msg[k];
        if (rebuildKeys.some((k) => msg[k] !== undefined)) rebuild();
        break;
      }
      case 'load': { // trafik yükü: araç geliş hızı koşu durmadan değişir (araçlar ağda kalır)
        if (!(msg.rate > 0)) break;
        cfg.rate = msg.rate;
        sim?.setRate(msg.rate);
        break;
      }
      case 'guide': { // kullanıcının çizdiği rota: tıklanan noktalar en yakın düğümlere bağlanır
        if (!sim) break;
        const proj = makeProjection(sim.graph.origin.lon0, sim.graph.origin.lat0), nodes = sim.graph.nodes;
        const snap = ([lon, lat]) => {
          const [x, y] = proj.toXY(lon, lat);
          let best = -1, bestD = Infinity;
          nodes.forEach((n, i) => { const d = Math.hypot(n.x - x, n.y - y); if (d < bestD) { bestD = d; best = i; } });
          return bestD <= GUIDE_SNAP_M ? best : -1;
        };
        const points = (msg.points ?? []).map(snap);
        if (!points.length || points.some((p) => p < 0)) { post({ type: 'guided', vid: msg.vid, ok: false, reason: 'far' }); break; }
        const r = sim.guideVehicle(msg.vid, points);
        const path = r.ok ? r.edges.flatMap((ei, k) => sim.graph.edges[ei].pts.slice(k ? 1 : 0)).map(([x, y]) => proj.toLonLat(x, y)) : null;
        post({ type: 'guided', vid: msg.vid, ok: r.ok, reason: r.reason ?? null, path });
        break;
      }
      case 'fill': { // çizim yük testi: ağ hedef araç sayısına kadar hızlıca doldurulur, sonra oynatılır
        if (!scenarios) break;
        playing = false;
        rebuild({ rate: 6, warmup: 0, measure: 1e9 });
        const started = Date.now();
        while (sim.vehicleCount < msg.target && sim.t < 900 && Date.now() - started < 20000) sim.step();
        emitFrame();
        playing = true;
        post({ type: 'filled', reached: sim.vehicleCount });
        break;
      }
      case 'play': playing = true; break;
      case 'pause': playing = false; break;
      case 'reset': playing = false; rebuild(); break;
      default: break;
    }
  }

  // elapsedSeconds: gerçek zaman; simülasyon zamanı cfg.speed ile ölçeklenir ve sabit DT adımlarına bölünür.
  function tick(elapsedSeconds) {
    if (!playing || !sim) return false;
    // Birikim adım sayısı cinsinden tutulur: 0,1 s'yi tekrar tekrar çıkarmak kayan nokta hatası biriktirir.
    accumulator += (Math.min(elapsedSeconds, 0.25) * cfg.speed) / DT;
    let steps = Math.min(Math.floor(accumulator + 1e-9), MAX_STEPS_PER_TICK);
    accumulator = steps === MAX_STEPS_PER_TICK ? 0 : accumulator - steps;
    for (let i = 0; i < steps; i++) sim.step();
    if (steps) emitFrame();
    return steps > 0;
  }

  return { handle, tick, get playing() { return playing; } };
}
