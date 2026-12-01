// Fizik adımı yük testi: ağda 100 / 300 / 500 araç varken tek 0,1 sn adımın süresini ölçer.
// Çizimden bağımsızdır (çizim hızı ana iş parçacığında ayrıca ölçülür).
import { buildRoadGraph } from './roadGraph.js';
import { graphOptions } from './simController.js';
import { simulationOptions } from './profiles.js';
import { nodeWeights } from './demand.js';
import { Simulation } from './engine.js';

self.onmessage = ({ data }) => {
  try {
    const graph = buildRoadGraph(data.roads, graphOptions(data));
    if (graph.nodes.length < 2) throw new Error('Yol ağı yok.');
    const { weights } = nodeWeights(graph, data.buildings, {});
    const results = [];
    for (const target of data.targets) {
      const sim = new Simulation(graph, weights, { ...simulationOptions(data), rate: 6, seed: 202601, warmup: 0, measure: 1e9 });
      const t0 = performance.now();
      while (sim.vehicleCount < target && sim.t < 900 && performance.now() - t0 < 20000) sim.step();
      const reached = sim.vehicleCount;
      const steps = 200, s0 = performance.now();
      for (let i = 0; i < steps; i++) sim.step();
      const msPerStep = (performance.now() - s0) / steps;
      results.push({ target, reached, msPerStep, realtimeFactor: 100 / Math.max(msPerStep, 1e-6) });
      self.postMessage({ type: 'progress', results: [...results] });
    }
    self.postMessage({ type: 'done', results });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
