// Senaryo üretimi (S0 mevcut ağ, S1 yol kapatma, S2 yeni bağlantı) ve toplu deney çalıştırma.
//
// S1 ve S2 için seçim kuralları deterministiktir.
// Elle seçim için closeEdges / addConnector doğrudan kullanılabilir.
import { Simulation, DENSITIES } from './engine.js';
import { SEEDS, mulberry32, deriveSeed } from './rng.js';
import { makeSampler, makeOdSampler } from './demand.js';
import { shortestRoute } from './routing.js';
import { closeEdges, addConnector } from './roadGraph.js';

// S0'daki talep örneğinde en çok kullanılan yol (wayId) — S1 için kapatma adayı.
// Varsayılan olarak ağı bölen kapatma üretilmez (QA-26); keşifsel kopukluk için allowDisconnect: true gerekir.
export function proposeClosure(graph, weights, { samples = 400, seed = SEEDS[0], externalShare, allowDisconnect = false } = {}) {
  const od = makeOdSampler(graph, weights, { externalShare }), rng = mulberry32(deriveSeed(seed, 7)), use = new Map();
  for (let i = 0; i < samples; i++) {
    const pair = od.sample(rng(), rng());
    if (!pair) continue;
    const r = shortestRoute(graph, pair[0], pair[1]);
    if (r) for (const ei of r.edges) { const w = graph.edges[ei].wayId; use.set(w, (use.get(w) || 0) + 1); }
  }
  const ranked = [...use.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  // Hiçbir kaynak/hedef çiftini koparmayan en çok kullanılan yol seçilir; böylece S0'da yapılabilen her
  // yolculuk S1'de de (dolanarak) yapılabilir ve iki senaryo aynı yolculuk kümesi üzerinden karşılaştırılır.
  for (const [wayId, count] of ranked) {
    if (reachabilityPreserved(graph, closeEdges(graph, new Set([wayId])))) return { wayId, routeShare: count / samples, disconnects: false };
  }
  if (!allowDisconnect) return null;
  return ranked.length ? { wayId: ranked[0][0], routeShare: ranked[0][1] / samples, disconnects: true } : null;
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

// S2 için: kuş uçuşu 80–400 m olan, ağ üzerinden en dolambaçlı (ağırlıklı) düğüm çifti.
export function proposeConnector(graph, weights, { minM = 80, maxM = 400, pairs = 600, seed = SEEDS[0] } = {}) {
  const sample = makeSampler(weights), rng = mulberry32(deriveSeed(seed, 11));
  let best = null;
  for (let i = 0; i < pairs; i++) {
    const a = sample(rng()), b = sample(rng());
    if (a === b) continue;
    const euclid = Math.hypot(graph.nodes[a].x - graph.nodes[b].x, graph.nodes[a].y - graph.nodes[b].y);
    if (euclid < minM || euclid > maxM) continue;
    const r = shortestRoute(graph, a, b);
    if (!r) continue;
    const networkM = r.edges.reduce((s, ei) => s + graph.edges[ei].length, 0);
    const score = (networkM / euclid) * Math.sqrt(weights[a] * weights[b]);
    if (!best || score > best.score) best = { from: a, to: b, euclidM: euclid, networkM, detour: networkM / euclid, score };
  }
  return best && { ...best,
    fromLonLat: [graph.nodes[best.from].lon, graph.nodes[best.from].lat],
    toLonLat: [graph.nodes[best.to].lon, graph.nodes[best.to].lat] };
}

export function buildScenarios(graph, weights, { closeWayId, connector, externalShare, allowDisconnect = false } = {}) {
  // demandGraph: talep her senaryoda S0 ağına göre üretilir (ortak yolculuk kümesi)
  const scenarios = { S0: { graph, demandGraph: graph, description: 'Mevcut ağ' } };
  const closure = closeWayId
    ? (() => {
        const reduced = closeEdges(graph, new Set([closeWayId]));
        return { wayId: closeWayId, disconnects: !reachabilityPreserved(graph, reduced) };
      })()
    : proposeClosure(graph, weights, { externalShare, allowDisconnect });
  if (closure && (allowDisconnect || !closure.disconnects || closeWayId)) {
    scenarios.S1 = { graph: closeEdges(graph, new Set([closure.wayId])), demandGraph: graph, description: `Yol kapatma (${closure.wayId})`, closure };
  }
  const link = connector ?? proposeConnector(graph, weights);
  if (link) {
    try { scenarios.S2 = { graph: addConnector(graph, link.fromLonLat, link.toLonLat), demandGraph: graph, description: 'Yeni bağlantı yolu', connector: link }; }
    catch { /* uygun bağlantı bulunamadı */ }
  }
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
