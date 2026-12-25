// Deney koşuları (senaryo × yoğunluk × tohum) canlı simülasyondan ayrı bir Worker'da çalışır;
// böylece 90 koşu sürerken harita ve canlı oynatma donmaz.
import { buildRoadGraph } from './roadGraph.js';
import { graphOptions } from './simController.js';
import { simulationOptions } from './profiles.js';
import { nodeWeights } from './demand.js';
import { buildScenarios, runBatch } from './scenarios.js';

self.onmessage = ({ data }) => {
  try {
    const graph = buildRoadGraph(data.roads, graphOptions(data)); // canlı simülasyonla aynı ağ kuralları
    if (graph.nodes.length < 2 || !graph.edges.length) throw new Error('Sürülebilir yol ağı oluşturulamadı.');
    const demand = nodeWeights(graph, data.buildings, { floorsMode: data.floorsMode ?? 'median' });
    const { weights } = demand;
    const simOptions = simulationOptions(data);
    const all = buildScenarios(graph, weights, { closeWayId: data.closeWayId ?? undefined, closeAt: data.closeAt ?? undefined, closureRank: data.closureRank ?? 0, connectorRank: data.connectorRank ?? 0,
      connector: data.connector ?? undefined, auto: data.auto ?? true, buildings: data.buildings, externalShare: simOptions.externalShare });
    // Ana deney önerideki üç senaryodur; S3 (birlikte) yalnız Etki ölçümünde kullanılır
    const scenarios = Object.fromEntries((data.scenarios ?? ['S0', 'S1', 'S2']).filter(k => all[k]).map(k => [k, all[k]]));
    const total = Object.keys(scenarios).length * Object.keys(data.densities).length * data.seeds.length;
    let done = 0;
    const result = runBatch(scenarios, weights, {
      densities: data.densities, seeds: data.seeds, warmup: data.warmup ?? 60, measure: data.measure ?? 300, simOptions,
      onRun: run => { done++; self.postMessage({ type: 'run', run, done, total }); },
    });
    self.postMessage({
      type: 'done', ...result, total,
      graph: graph.report,
      demand: { ...demand, weights: undefined },
      scenarios: Object.fromEntries(Object.entries(scenarios).map(([k, v]) => [k, {
        description: v.description, closure: v.closure ?? null, connector: v.connector ?? null,
      }])),
    });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
