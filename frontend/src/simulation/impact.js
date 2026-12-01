// Yol kapatmanın etkisi: mevcut ağ (S0) ile kapatılmış ağ (S1) aynı talep ve aynı tohumlarla karşılaştırılır.
// Her yoğunlukta tohum başına S1 − S0 farkı alınır (eşleştirilmiş tasarım) ve ortalaması %95 güven aralığıyla
// verilir. Ayrıca her sokağa giren araç sayısı iki ağda sayılıp karşılaştırılır: trafiğin nereye kaydığı.
import { Simulation, DENSITIES } from './engine.js';
import { SEEDS } from './rng.js';
import { makeProjection } from './geo.js';
import { describe } from './scenarios.js';

const METRICS = ['meanTravelTimeS', 'meanSpeedKmh', 'completionRate', 'meanDelayRatio'];

// Yönlü kenar akışlarını sokak parçasına (iki yön toplamı) indirger; anahtar: uç düğümler + yol kimliği
function linkKey(e) { return `${Math.min(e.from, e.to)}|${Math.max(e.from, e.to)}|${e.wayId}`; }

export function measureClosureImpact({ s0, s1, weights, closure = null, densities = DENSITIES, seeds = SEEDS, warmup = 60, measure = 300, simOptions = {}, onRun = null }) {
  const total = Object.keys(densities).length * seeds.length * 2;
  let done = 0;
  const perDensity = {}, flows = {};
  // Sokak parçalarının çizgisi ve S0'daki indisleri (S1'de kapatılan kenarlar yok; kimlikle eşlenir)
  const proj = makeProjection(s0.graph.origin.lon0, s0.graph.origin.lat0);
  const links = new Map();
  for (const e of s0.graph.edges) {
    const k = linkKey(e);
    if (!links.has(k)) links.set(k, { key: k, wayId: e.wayId, name: e.name ?? null, path: e.pts.map(([x, y]) => proj.toLonLat(x, y)) });
  }
  const closedIds = new Set(closure?.edgeIds ?? []);
  for (const [level, rate] of Object.entries(densities)) {
    const rows = { S0: [], S1: [] }, flowSum = { S0: new Map(), S1: new Map() };
    for (const seed of seeds) {
      for (const [name, sc] of [['S0', s0], ['S1', s1]]) {
        const sim = new Simulation(sc.graph, weights, { ...simOptions, demandGraph: sc.demandGraph ?? sc.graph, rate, seed, warmup, measure, trackFlows: true });
        const summary = sim.run();
        rows[name].push(summary);
        sc.graph.edges.forEach((e, i) => { const k = linkKey(e); flowSum[name].set(k, (flowSum[name].get(k) ?? 0) + sim.edgeFlow[i]); });
        done++;
        onRun?.({ done, total, level, seed, scenario: name });
      }
    }
    const metrics = {};
    for (const m of METRICS) {
      const a = rows.S0.map((r) => r[m]), b = rows.S1.map((r) => r[m]);
      const diff = a.map((x, i) => (Number.isFinite(x) && Number.isFinite(b[i]) ? b[i] - x : NaN));
      metrics[m] = { s0: describe(a), s1: describe(b), diff: describe(diff) };
    }
    perDensity[level] = { rate, metrics, gridlockS1: rows.S1.filter((r) => r.gridlock).length, gridlockS0: rows.S0.filter((r) => r.gridlock).length };
    // Sokak başına saatlik akış (ölçüm penceresi saate ölçeklenir), tohum ortalaması
    const perHour = 3600 / measure / seeds.length;
    flows[level] = [...links.values()].map((l) => {
      const a = (flowSum.S0.get(l.key) ?? 0) * perHour, b = (flowSum.S1.get(l.key) ?? 0) * perHour;
      return { key: l.key, name: l.name, path: l.path, s0: a, s1: b, diff: b - a, closed: !flowSum.S1.has(l.key) };
    }).filter((f) => f.s0 > 0 || f.s1 > 0);
  }
  // Kapatılan sokaktaki trafik (S0'da) nereye gitti: en çok artan sokaklar (orta yoğunluk ya da ilk düzey)
  const ref = flows.medium ? 'medium' : Object.keys(flows)[0];
  const gainers = (flows[ref] ?? []).filter((f) => !f.closed && f.diff > 0).sort((x, y) => y.diff - x.diff).slice(0, 5)
    .map(({ name, s0: a, s1: b, diff }) => ({ name, s0: a, s1: b, diff }));
  return { perDensity, flows, gainers, reference: ref, seeds: seeds.length, densities, closedEdges: closedIds.size };
}
