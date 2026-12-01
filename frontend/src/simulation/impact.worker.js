// Yol kapatma etki ölçümü ayrı bir Worker'da çalışır: 60 koşu sürerken harita ve canlı simülasyon donmaz.
import { buildRoadGraph } from './roadGraph.js';
import { graphOptions } from './simController.js';
import { simulationOptions } from './profiles.js';
import { nodeWeights } from './demand.js';
import { buildScenarios } from './scenarios.js';
import { measureClosureImpact } from './impact.js';

self.onmessage = ({ data }) => {
  try {
    const graph = buildRoadGraph(data.roads, graphOptions(data)); // canlı simülasyonla aynı ağ kuralları
    if (graph.nodes.length < 2 || !graph.edges.length) throw new Error('Sürülebilir yol ağı oluşturulamadı.');
    const { weights } = nodeWeights(graph, data.buildings, { floorsMode: data.floorsMode ?? 'median' });
    const simOptions = simulationOptions(data);
    const sc = buildScenarios(graph, weights, { closeAt: data.closeAt ?? undefined, closeWayId: data.closeWayId ?? undefined, closureRank: data.closureRank ?? 0,
      buildings: data.buildings, externalShare: simOptions.externalShare });
    if (!sc.S1) throw new Error('Bu yol kapatılırsa bazı yerlere hiç ulaşılamıyor (ağ bölünüyor); etki ölçülemez. Başka bir yol seçin.');
    const result = measureClosureImpact({ s0: sc.S0, s1: sc.S1, weights, closure: sc.S1.closure, densities: data.densities, seeds: data.seeds, simOptions,
      onRun: (p) => self.postMessage({ type: 'progress', ...p }) });
    self.postMessage({ type: 'done', result: { ...result, closure: { ...sc.S1.closure, paths: undefined } } });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
