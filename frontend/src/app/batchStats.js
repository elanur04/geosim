// Toplu koşu sonuçlarından karşılaştırma tabloları ve eşleştirilmiş farklar.
import { describe } from '../simulation/scenarios.js';

const mean = xs => {
  const v = xs.filter(Number.isFinite);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

export function filterRuns(runs, { density = 'all', seeds = null } = {}) {
  return runs.filter(r => (density === 'all' || r.density === density) && (!seeds || seeds.includes(r.seed)));
}

// Senaryo başına özet: seyahat, hız, tamamlanma, tamamlanmayan araç, kuyruk gecikmesi
export function scenarioSummary(runs) {
  const by = {};
  for (const r of runs) (by[r.scenario] ??= []).push(r);
  return Object.fromEntries(Object.entries(by).map(([k, rs]) => [k, {
    n: rs.length,
    travel: mean(rs.map(r => r.meanTravelTimeS)),
    speed: mean(rs.map(r => r.meanSpeedKmh)),
    completion: mean(rs.map(r => (r.entered ? r.completedTotal / r.entered : null))),
    unfinished: mean(rs.map(r => r.inNetworkAtEnd + r.backlogAtEnd)),
    queue: mean(rs.map(r => r.meanQueueDelayS)),
    gridlock: rs.filter(r => r.gridlock).length,
  }]));
}

// Yoğunluk × senaryo ortalama seyahat süresi
export function travelByDensity(runs) {
  const out = {};
  for (const r of runs) ((out[r.density] ??= {})[r.scenario] ??= []).push(r.meanTravelTimeS);
  for (const d of Object.keys(out)) for (const s of Object.keys(out[d])) out[d][s] = mean(out[d][s]);
  return out;
}

// Aynı tohumla eşleştirilmiş fark (ör. S1 − S0) ve %95 güven aralığı (t dağılımı)
// İki koldan biri eksik/sonlu değilse çift dışlanır (null sıfır sayılmaz).
export function pairedDifference(runs, a, b, density, metric = 'meanTravelTimeS') {
  const base = new Map(runs.filter(r => r.scenario === b && r.density === density).map(r => [r.seed, r[metric]]));
  const candidates = runs.filter(r => r.scenario === a && r.density === density && base.has(r.seed));
  const diffs = [];
  let excluded = 0;
  for (const r of candidates) {
    const va = r[metric], vb = base.get(r.seed);
    if (Number.isFinite(va) && Number.isFinite(vb)) diffs.push(va - vb);
    else excluded++;
  }
  const baseMean = mean([...base.values()]);
  const d = describe(diffs);
  return { ...d, excluded, relative: d.mean != null && baseMean ? d.mean / baseMean : null };
}

export function runsToCsv(runs) {
  const cols = ['arm', 'mode', 'batchId', 'regionId', 'revision', 'configHash', 'scenario', 'density', 'rate', 'seed', 'warmup', 'measure', 'arrivals', 'unroutable', 'entered', 'completedInWindow',
    'completedTotal', 'meanTravelTimeS', 'meanFreeFlowTimeS', 'meanDelayRatio', 'meanSpeedKmh', 'stoppedShare', 'meanQueueDelayS',
    'completionRate', 'backlogAtEnd', 'inNetworkAtEnd', 'meanUnfinishedInNetworkS', 'gridlock', 'overlapEvents'];
  const esc = v => (v == null ? '' : typeof v === 'number' ? String(v) : `"${String(v).replace(/"/g, '""')}"`);
  return [cols.join(','), ...runs.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
}
