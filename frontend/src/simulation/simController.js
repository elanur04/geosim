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
import { buildScenarios, blockClosureAt } from './scenarios.js';
import { Simulation, DT, DENSITIES } from './engine.js';
import { SEEDS } from './rng.js';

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

export function createSimController(post) {
  let scenarios = null, weights = null, sim = null, playing = false, accumulator = 0;
  let level = null, occupied = null, queues = null, networkVersion = 0, heads = [];
  const cfg = { profile: 'advanced', scenario: 'S0', rate: DENSITIES.medium, seed: SEEDS[0], speed: 1,
    routing: ROUTING_DEFAULTS.routing, externalShare: DEFAULT_EXTERNAL_SHARE, junctionControl: JUNCTION_DEFAULTS.control };

  const rebuild = () => {
    if (!scenarios) return;
    const sc = scenarios[cfg.scenario] ?? scenarios.S0;
    sim = new Simulation(sc.graph, weights, { rate: cfg.rate, seed: cfg.seed, routing: cfg.routing, externalShare: cfg.externalShare,
      junctionControl: cfg.junctionControl, turnSpeeds: cfg.profile !== 'research', demandGraph: sc.demandGraph ?? sc.graph });
    accumulator = 0;
    const edges = sim.graph.edges;
    level = new Float32Array(edges.length).fill(1); occupied = new Uint8Array(edges.length); queues = new Float32Array(edges.length * 4);
    heads = sim.signalHeads();
    // Senaryo ağı (S1 kapatma / S2 bağlantı) farklı kenarlara sahip; çizim için kenar geometrisi her kurulumda gönderilir.
    // Sinyal başları (konum) da burada; anlık renkleri her karede gelir.
    // offsets: kenarın şerit grubu ortasının yanal kayması; lanes: şerit sayısı (yoğunluk boyaması için)
    post({ type: 'network', version: ++networkVersion, origin: sim.graph.origin, edges: edges.map(e => e.pts),
      offsets: sim.edgeOffsets(), lanes: sim.queues.map((qs) => qs.length), signals: heads.map((h) => [h.x, h.y]),
      levels: edges.map((e) => e.level ?? 0), signalLevels: heads.map((h) => h.level) });
    emitFrame();
  };

  const emitFrame = () => {
    if (!sim) return;
    const { count, data } = sim.positions();
    const out = data.slice(0, count * 4);
    const ids = sim.vehicleIds(), offsets = sim.lateralOffsets(), vehicleLevels = sim.vehicleLevels(); // offsets: araç başına şerit kayması (m)
    updateCongestion(level, occupied, sim.edgeVehicles(), sim.graph.edges);
    const levelOut = level.slice(), occupiedOut = occupied.slice(), queueOut = smoothQueues(queues, sim.queueExtents()).slice();
    let speedSum = 0;
    for (let i = 0; i < count; i++) speedSum += out[i * 4 + 3];
    const s = sim.stats, signals = sim.signalStates(heads);
    post({ type: 'frame', t: sim.t, count, data: out, ids, offsets, vehicleLevels, network: networkVersion, level: levelOut, occupied: occupiedOut, queues: queueOut, origin: sim.graph.origin, signals,
      live: { vehicles: count, backlog: sim.backlog.length, meanSpeedKmh: count ? (speedSum / count) * 3.6 : 0,
        // Ölçüm penceresi (ısınmadan sonra) özetleri; arayüz göstergeleri için
        t: sim.t, warmup: sim.warmup, measure: sim.measure,
        arrivals: s.arrivals, entered: s.entered, completedTotal: s.completedAll, completedInWindow: s.completed,
        meanTravelTimeS: s.completed ? s.sumTravel / s.completed : null, gridlock: s.gridlock,
        routing: cfg.routing, reroutes: s.reroutes, externalTrips: s.external, throughTrips: s.through,
        profile: cfg.profile, junctionControl: cfg.junctionControl, hardStops: s.hardStops } },
    [out.buffer, ids.buffer, offsets.buffer, vehicleLevels.buffer, levelOut.buffer, occupiedOut.buffer, queueOut.buffer, signals.buffer]);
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
          junctionControl: msg.junctionControl ?? cfg.junctionControl });
        if (cfg.profile !== 'research' && msg.externalShare == null) cfg.externalShare = DEFAULT_EXTERNAL_SHARE; // önceki profilden kalmasın
        // S1 / S2: önerilen ilk üç adaydan seçilen (closureRank / connectorRank); S2 binaların içinden geçmez
        scenarios = buildScenarios(graph, weights, { closeWayId: msg.closeWayId, closeAt: msg.closeAt, closureRank: msg.closureRank ?? 0, connectorRank: msg.connectorRank ?? 0,
          buildings: msg.buildings, externalShare: cfg.externalShare });
        // Haritada tıklanan yol ağı bölüyorsa S1 kurulmaz; arayüz nedenini gösterebilsin
        let closureRejected = null;
        if (msg.closeAt && !scenarios.S1) {
          const c = blockClosureAt(graph, msg.closeAt.wayId, msg.closeAt.lonLat);
          closureRejected = c ? { name: c.name, highway: c.highway, lengthM: c.lengthM, disconnects: c.disconnects } : { notFound: true };
        }
        post({ type: 'ready', closureRejected, origin: graph.origin, graph: graph.report, demand: { ...demand, weights: undefined },
          junctions: cfg.profile === 'research' ? null : classifyJunctions(graph).counts, profile: cfg.profile,
          scenarios: Object.fromEntries(Object.entries(scenarios).map(([k, v]) => [k, { description: v.description, closure: v.closure, connector: v.connector }])) });
        rebuild(); break;
      }
      case 'configure': {
        msg = cfg.profile === 'research' ? { ...msg, routing: undefined, junctionControl: undefined } : msg; // profil kilitli
        for (const k of ['scenario', 'rate', 'seed', 'speed', 'routing', 'junctionControl']) if (msg[k] !== undefined) cfg[k] = msg[k];
        if (['scenario', 'rate', 'seed', 'routing', 'junctionControl'].some((k) => msg[k] !== undefined)) rebuild();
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
