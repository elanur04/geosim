// Yol kapatmanın etkisi: mevcut ağ (S0) ile kapatılmış ağ (S1) aynı talep ve aynı tohumlarla karşılaştırılır.
// Her yoğunlukta tohum başına S1 − S0 farkı alınır (eşleştirilmiş tasarım) ve ortalaması %95 güven aralığıyla
// verilir. Ayrıca her sokağa giren araç sayısı iki ağda sayılıp karşılaştırılır: trafiğin nereye kaydığı.
import { Simulation, DENSITIES } from './engine.js';
import { SEEDS } from './rng.js';
import { makeProjection } from './geo.js';
import { describe } from './scenarios.js';

const METRICS = ['meanTravelTimeS', 'meanSpeedKmh', 'completionRate', 'meanDelayRatio', 'totalQueueM', 'spillStreets'];
export const SPILL_SHARE = 0.05; // ölçüm süresinin en az bu kadarında dolan sokak "kuyruğu taşan sokak" sayılır

// Yönlü kenar akışlarını sokak parçasına (iki yön toplamı) indirger; anahtar: uç düğümler + yol kimliği
// Yeni yolun bağlandığı yerde bölünen sokağın iki yarısı, S0'daki aynı sokak parçası sayılır
function linkKey(e) { const f = e.splitOf?.from ?? e.from, t = e.splitOf?.to ?? e.to; return `${Math.min(f, t)}|${Math.max(f, t)}|${e.wayId}`; }

// s1: karşılaştırılan ağ (kapatılmış yol ya da yeni bağlantı)
export function measureClosureImpact({ s0, s1, weights, closure = null, densities = DENSITIES, seeds = SEEDS, warmup = 60, measure = 300, simOptions = {}, onRun = null }) {
  const total = Object.keys(densities).length * seeds.length * 2;
  let done = 0;
  const perDensity = {}, flows = {}, queues = {};
  // Sokak parçalarının çizgisi ve S0'daki indisleri (S1'de kapatılan kenarlar yok; kimlikle eşlenir)
  const proj = makeProjection(s0.graph.origin.lon0, s0.graph.origin.lat0);
  const links = new Map();
  const baseKeys = new Set(s0.graph.edges.map(linkKey));
  for (const e of [...s0.graph.edges, ...s1.graph.edges]) { // s1'deki yeni yol da listeye girer
    const k = linkKey(e);
    if (!links.has(k)) links.set(k, { key: k, wayId: e.wayId, name: baseKeys.has(k) ? e.name ?? null : 'Yeni yol', path: e.pts.map(([x, y]) => proj.toLonLat(x, y)) });
  }
  const closedIds = new Set(closure?.edgeIds ?? []);
  for (const [level, rate] of Object.entries(densities)) {
    const rows = { S0: [], S1: [] }, flowSum = { S0: new Map(), S1: new Map() }, queueSum = { S0: new Map(), S1: new Map() };
    const flowRuns = { S0: [], S1: [] }; // tohum başına sokak akışı: farkın tekrarlar arasında tutarlı olup olmadığı için
    for (const seed of seeds) {
      for (const [name, sc] of [['S0', s0], ['S1', s1]]) {
        const sim = new Simulation(sc.graph, weights, { ...simOptions, demandGraph: sc.demandGraph ?? sc.graph, rate, seed, warmup, measure, trackFlows: true, trackQueues: true });
        const summary = sim.run();
        // Sokak parçası başına: iki yönün uzunu (ortalama ve en uzun kuyruk, dolu kaldığı süre payı)
        const q = sim.edgeQueue, run = new Map();
        sc.graph.edges.forEach((e, i) => {
          const k = linkKey(e), prev = run.get(k) ?? { mean: 0, max: 0, spill: 0 };
          run.set(k, { mean: Math.max(prev.mean, q.sum[i] / q.ticks), max: Math.max(prev.max, q.max[i]), spill: Math.max(prev.spill, q.spill[i] / q.ticks) });
        });
        let totalQueueM = 0, spillStreets = 0;
        for (const [k, v] of run) {
          totalQueueM += v.mean; if (v.spill >= SPILL_SHARE) spillStreets++;
          const acc = queueSum[name].get(k) ?? { mean: 0, max: 0, spill: 0 };
          queueSum[name].set(k, { mean: acc.mean + v.mean / seeds.length, max: Math.max(acc.max, v.max), spill: acc.spill + v.spill / seeds.length });
        }
        rows[name].push({ ...summary, totalQueueM, spillStreets });
        const runFlow = new Map(), halves = new Map();
        sc.graph.edges.forEach((e, i) => {
          // Bölünen sokakta aynı araç iki yarıya da girer: yön başına büyük olan yarı sayılır (çift sayım olmasın)
          if (e.splitOf) { const h = halves.get(e.splitOf.id) ?? { k: linkKey(e), v: 0 }; h.v = Math.max(h.v, sim.edgeFlow[i]); halves.set(e.splitOf.id, h); return; }
          const k = linkKey(e); runFlow.set(k, (runFlow.get(k) ?? 0) + sim.edgeFlow[i]);
        });
        for (const { k, v } of halves.values()) runFlow.set(k, (runFlow.get(k) ?? 0) + v);
        for (const [k, v] of runFlow) flowSum[name].set(k, (flowSum[name].get(k) ?? 0) + v);
        flowRuns[name].push(runFlow);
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
      // Eşleştirilmiş fark (aynı tohum): %95 güven aralığı sıfırı içermiyorsa değişim tutarlıdır, rastgele dalgalanma değil
      const d = describe(flowRuns.S0.map((run, i) => ((flowRuns.S1[i].get(l.key) ?? 0) - (run.get(l.key) ?? 0)) * perHour * seeds.length));
      const consistent = d.ci95 ? d.ci95[0] > 0 || d.ci95[1] < 0 : false;
      return { key: l.key, name: l.name, path: l.path, s0: a, s1: b, diff: b - a, ci95: d.ci95, consistent, closed: !flowSum.S1.has(l.key) };
    }).filter((f) => f.s0 > 0 || f.s1 > 0);
    const none = { mean: 0, max: 0, spill: 0 };
    queues[level] = [...links.values()].map((l) => ({ key: l.key, name: l.name, path: l.path, s0: queueSum.S0.get(l.key) ?? none, s1: queueSum.S1.get(l.key) ?? none }))
      .filter((x) => x.s0.max > 0 || x.s1.max > 0);
  }
  // Kapatılan sokaktaki trafik (S0'da) nereye gitti: en çok artan sokaklar (orta yoğunluk ya da ilk düzey)
  const ref = flows.medium ? 'medium' : Object.keys(flows)[0];
  const gainers = (flows[ref] ?? []).filter((f) => !f.closed && f.diff > 0 && f.consistent !== false).sort((x, y) => y.diff - x.diff).slice(0, 5)
    .map(({ name, s0: a, s1: b, diff }) => ({ name, s0: a, s1: b, diff }));
  return { perDensity, flows, queues, gainers, reference: ref, seeds: seeds.length, densities, closedEdges: closedIds.size };
}
