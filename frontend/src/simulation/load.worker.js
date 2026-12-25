// Yük testi canlı simülasyondan ayrı Worker'da koşar (harita donmaz). Ağ ve motor ayarları canlı koşuyla aynıdır.
import { buildRoadGraph } from './roadGraph.js';
import { graphOptions } from './simController.js';
import { simulationOptions } from './profiles.js';
import { nodeWeights } from './demand.js';
import { buildScenarios } from './scenarios.js';
import { runLoadTest } from './loadTest.js';

self.onmessage = ({ data }) => {
  try {
    const graph = buildRoadGraph(data.roads, graphOptions(data));
    if (graph.nodes.length < 2 || !graph.edges.length) throw new Error('Sürülebilir yol ağı oluşturulamadı.');
    const { weights } = nodeWeights(graph, data.buildings, { floorsMode: data.floorsMode ?? 'median' });
    const simOptions = simulationOptions(data);
    // Seçili senaryonun ağı (S1 kapatma / S2 yeni yol); talep her zaman mevcut ağdan
    const all = buildScenarios(graph, weights, { closeWayId: data.closeWayId ?? undefined, closeAt: data.closeAt ?? undefined, connector: data.connector ?? undefined,
      auto: false, buildings: data.buildings, externalShare: simOptions.externalShare });
    const sc = all[data.scenario] ?? all.S0;
    const points = runLoadTest(sc.graph, weights, { rates: data.rates, simOptions: { ...simOptions, demandGraph: sc.demandGraph ?? sc.graph, speedFactor: data.speedFactor ?? 1 },
      onPoint: (point, done, total) => self.postMessage({ type: 'point', point, done, total }) });
    self.postMessage({ type: 'done', points });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
