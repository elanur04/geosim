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
      connector: data.connector ?? undefined, buildings: data.buildings, externalShare: simOptions.externalShare, auto: false });
    const target = ['S2', 'S3'].includes(data.target) ? data.target : 'S1';
    if (target === 'S2' && !sc.S2) throw new Error('Yeni yol kurulamadığı için etkisi ölçülemez. Yolu yeniden çizin.');
    if (target === 'S1' && !sc.S1) throw new Error('Bu yol kapatılırsa bazı yerlere hiç ulaşılamıyor (ağ bölünüyor); etki ölçülemez. Başka bir yol seçin.');
    if (target === 'S3' && !sc.S3) throw new Error('Kapatma ve yeni yol birlikte kurulamadı; değişiklik listesindeki uyarılara bakın.');
    const { closure = null, connector = null } = sc[target];
    // Birlikte ölçümde kapatmanın ve yeni yolun payı ayrı ayrı da ölçülür
    const parts = target === 'S3' ? Object.fromEntries(['S1', 'S2'].filter((k) => sc[k]).map((k) => [k, sc[k]])) : {};
    const result = measureClosureImpact({ s0: sc.S0, s1: sc[target], weights, closure, connector, parts, densities: data.densities, seeds: data.seeds, simOptions,
      onRun: (p) => self.postMessage({ type: 'progress', ...p }) });
    self.postMessage({ type: 'done', result: { ...result, target, closure: null } });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
