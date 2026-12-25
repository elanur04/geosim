// Yol kapatmanın etkisi: mevcut ağ (S0) ile kapatılmış ağ (S1) aynı talep ve aynı tohumlarla karşılaştırılır.
// Her yoğunlukta tohum başına S1 − S0 farkı alınır (eşleştirilmiş tasarım) ve ortalaması %95 güven aralığıyla
// verilir. Ayrıca her sokağa giren araç sayısı iki ağda sayılıp karşılaştırılır: trafiğin nereye kaydığı.
import { Simulation, DENSITIES } from './engine.js';
import { SEEDS } from './rng.js';
import { makeProjection } from './geo.js';
import { connectorId, describe } from './scenarios.js';

const METRICS = ['meanTravelTimeS', 'meanSpeedKmh', 'completionRate', 'meanDelayRatio', 'totalQueueM', 'spillStreets'];
export const SPILL_SHARE = 0.05; // ölçüm süresinin en az bu kadarında dolan sokak "kuyruğu taşan sokak" sayılır

// Yönlü kenar akışlarını sokak parçasına (iki yön toplamı) indirger; anahtar: uç düğümler + yol kimliği
// Yeni yolun bağlandığı yerde bölünen sokağın iki yarısı, S0'daki aynı sokak parçası sayılır
function linkKey(e) { const f = e.splitOf?.from ?? e.from, t = e.splitOf?.to ?? e.to; return `${Math.min(f, t)}|${Math.max(f, t)}|${e.wayId}`; }

// Eşleştirilmiş ölçütler: her tohumda b − a
function pairMetrics(rowsA, rowsB) {
  return Object.fromEntries(METRICS.map((m) => {
    const a = rowsA.map((r) => r[m]), b = rowsB.map((r) => r[m]);
    return [m, { s0: describe(a), s1: describe(b), diff: describe(a.map((x, i) => (Number.isFinite(x) && Number.isFinite(b[i]) ? b[i] - x : NaN))) }];
  }));
}

// s1: karşılaştırılan ağ (kapatılmış yol, yeni bağlantı ya da ikisi)
// closure / connector: s1'deki değişiklikler; her birinin kendi trafiği (changes) ayrıca yazılır
// parts: { S1, S2 } verilirse yalnız kapatma ve yalnız yeni yol da aynı tohumlarla ölçülür (etki nereden geliyor)
export function measureClosureImpact({ s0, s1, weights, closure = null, connector = null, parts = {}, densities = DENSITIES, seeds = SEEDS, warmup = 60, measure = 300, simOptions = {}, onRun = null }) {
  const partList = Object.entries(parts), nets = [['S0', s0], ['S1', s1], ...partList.map(([k, sc]) => [`yalnız ${k}`, sc])];
  const total = Object.keys(densities).length * seeds.length * nets.length;
  let done = 0;
  const perDensity = {}, flows = {}, queues = {}, changes = {}, partResults = Object.fromEntries(partList.map(([k]) => [k, {}]));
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
    const rows = Object.fromEntries(nets.map(([k]) => [k, []])), flowSum = { S0: new Map(), S1: new Map() }, queueSum = { S0: new Map(), S1: new Map() };
    const flowRuns = { S0: [], S1: [] }; // tohum başına sokak akışı: farkın tekrarlar arasında tutarlı olup olmadığı için
    for (const seed of seeds) {
      for (const [name, sc] of nets) {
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
          if (!queueSum[name]) continue;
          const acc = queueSum[name].get(k) ?? { mean: 0, max: 0, spill: 0 };
          queueSum[name].set(k, { mean: acc.mean + v.mean / seeds.length, max: Math.max(acc.max, v.max), spill: acc.spill + v.spill / seeds.length });
        }
        rows[name].push({ ...summary, totalQueueM, spillStreets });
        done++;
        onRun?.({ done, total, level, seed, scenario: name });
        if (!flowSum[name]) continue; // tek başına ölçülen kısımlarda sokak ayrıntısı tutulmaz
        const runFlow = new Map(), halves = new Map();
        sc.graph.edges.forEach((e, i) => {
          // Bölünen sokakta aynı araç iki yarıya da girer: yön başına büyük olan yarı sayılır (çift sayım olmasın)
          if (e.splitOf) { const h = halves.get(e.splitOf.id) ?? { k: linkKey(e), v: 0 }; h.v = Math.max(h.v, sim.edgeFlow[i]); halves.set(e.splitOf.id, h); return; }
          const k = linkKey(e); runFlow.set(k, (runFlow.get(k) ?? 0) + sim.edgeFlow[i]);
        });
        for (const { k, v } of halves.values()) runFlow.set(k, (runFlow.get(k) ?? 0) + v);
        for (const [k, v] of runFlow) flowSum[name].set(k, (flowSum[name].get(k) ?? 0) + v);
        flowRuns[name].push(runFlow);
      }
    }
    const metrics = pairMetrics(rows.S0, rows.S1);
    for (const [k] of partList) partResults[k][level] = { rate, metrics: pairMetrics(rows.S0, rows[`yalnız ${k}`]) };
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
    // Değişen yolların kendi trafiği: kapatılan sokaktan önce, yeni yoldan sonra saatte geçen araç (en yoğun parçası)
    const busiest = (sum, keep) => Math.max(0, ...[...links.values()].filter(keep).map((l) => (sum.get(l.key) ?? 0) * perHour));
    changes[level] = {
      closures: (closure?.items ?? (closure ? [closure] : [])).map((c, i) => { const ids = new Set(c.edgeIds), keys = new Set(s0.graph.edges.filter((e) => ids.has(e.id)).map(linkKey));
        return { index: c.index ?? i, name: c.name ?? null, lengthM: c.lengthM ?? null, before: busiest(flowSum.S0, (l) => keys.has(l.key)) }; }),
      connectors: (connector?.items ?? (connector ? [connector] : [])).map((c, i) => ({ index: c.index ?? i, lengthM: c.lengthM ?? c.euclidM ?? null, after: busiest(flowSum.S1, (l) => l.wayId === connectorId(c.index ?? i)) })),
    };
    const none = { mean: 0, max: 0, spill: 0 };
    queues[level] = [...links.values()].map((l) => ({ key: l.key, name: l.name, path: l.path, s0: queueSum.S0.get(l.key) ?? none, s1: queueSum.S1.get(l.key) ?? none }))
      .filter((x) => x.s0.max > 0 || x.s1.max > 0);
  }
  // Kapatılan sokaktaki trafik (S0'da) nereye gitti: en çok artan sokaklar (orta yoğunluk ya da ilk düzey)
  const ref = flows.medium ? 'medium' : Object.keys(flows)[0];
  const gainers = (flows[ref] ?? []).filter((f) => !f.closed && f.diff > 0 && f.consistent !== false).sort((x, y) => y.diff - x.diff).slice(0, 5)
    .map(({ name, s0: a, s1: b, diff }) => ({ name, s0: a, s1: b, diff }));
  return { perDensity, flows, queues, changes, parts: partResults, gainers, reference: ref, seeds: seeds.length, densities, closedEdges: closedIds.size };
}

// Karar özeti: değişikliğin (S1 kapatma / S2 yeni yol / S3 ikisi birlikte) seçili yoğunluktaki etkisinin sade dille yorumu.
// Eşikler (varsayım, kalibre edilmemiş): yolculuk süresi %5'ten az ve belirsiz değişirse "etkisi küçük";
// %15'e kadar ya da en çok 2 yeni taşan sokak "dikkatli"; daha büyük artış ya da tamamlanan yolculuk oranında
// 3 puandan çok düşüş "riskli". Yüksek yoğunlukta süre yalnız biten yolculuklardan ölçüldüğü için tamamlanma da bakılır.
export function impactVerdict(d, kind = 'closure') {
  const m = d?.metrics;
  if (!m?.meanTravelTimeS) return null;
  const tt = m.meanTravelTimeS, ci = tt.diff.ci95, sure = !!ci && (ci[0] > 0 || ci[1] < 0);
  const rel = tt.s0.mean ? tt.diff.mean / tt.s0.mean : 0;
  const spill = m.spillStreets?.diff.mean ?? 0, done = (m.completionRate?.diff.mean ?? 0) * 100;
  const pct = `${rel >= 0 ? '+' : '−'}%${Math.abs(rel * 100).toFixed(0)}`;
  if (kind === 'connector') {
    if (sure && rel <= -0.03) return { tone: 'good', title: 'Yeni yol yararlı', text: `Yolculuklar ortalama ${pct} kısalıyor.` };
    if (sure && rel >= 0.03) return { tone: 'bad', title: 'Yeni yol trafiği kötüleştiriyor', text: `Yolculuklar ortalama ${pct} uzuyor (yeni yol trafiği darboğaza çekiyor olabilir).` };
    return { tone: 'flat', title: 'Yeni yolun etkisi küçük', text: 'Yolculuk sürelerinde tutarlı bir değişim yok; bu yol yatırımının trafiğe katkısı sınırlı.' };
  }
  if (kind === 'both') {
    if (sure && rel <= -0.03) return { tone: 'good', title: 'Değişiklikler birlikte yararlı', text: `Yolculuklar ortalama ${pct} kısalıyor.` };
    const bad = (sure && rel > 0.15) || spill > 2 || done < -3;
    if (bad || (sure && rel > 0.05) || spill > 0.5) return { tone: bad ? 'bad' : 'warn', title: bad ? 'Değişiklikler birlikte riskli' : 'Değişiklikler dikkatle uygulanabilir',
      text: `Yolculuk süresi ${sure ? `${pct} değişiyor` : 'tutarlı biçimde değişmiyor'}${spill > 0.5 ? `, ${spill.toFixed(0)} sokakta daha kuyruk kavşağa taşıyor` : ''}${done < -3 ? `, tamamlanan yolculuk ${Math.abs(done).toFixed(0)} puan düşüyor` : ''}. Yeni yollar kapatmaları tam karşılamıyor.` };
    return { tone: 'good', title: 'Birlikte etkisi küçük', text: sure ? `Yolculuk süresi yalnız ${pct} değişiyor.` : 'Yolculuk sürelerinde tutarlı bir değişim yok.' };
  }
  if ((sure && rel > 0.15) || spill > 2 || done < -3) {
    return { tone: 'bad', title: 'Kapatma riskli', text: `Yolculuklar ${pct} uzuyor${spill > 0.5 ? `, ${spill.toFixed(0)} sokakta kuyruk kavşağa taşıyor` : ''}${done < -3 ? `, tamamlanan yolculuk ${Math.abs(done).toFixed(0)} puan düşüyor` : ''}. Kapatma süresi kısa tutulmalı ya da alternatif güzergâh iyileştirilmeli.` };
  }
  if ((sure && rel > 0.05) || spill > 0.5) {
    return { tone: 'warn', title: 'Kapatma dikkatle yapılabilir', text: `Yolculuklar ${pct} uzuyor; çevre sokaklarda yük artıyor. Yoğun saat dışında uygulanması önerilir.` };
  }
  return { tone: 'good', title: 'Kapatmanın etkisi küçük', text: sure ? `Yolculuk süresi yalnız ${pct} değişiyor; ağ bu kapatmayı kaldırabiliyor.` : 'Yolculuk sürelerinde tutarlı bir değişim yok; ağ bu kapatmayı kaldırabiliyor.' };
}
