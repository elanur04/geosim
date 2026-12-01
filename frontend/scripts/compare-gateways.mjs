// Ön deneme: araştırma modeli dış kapısız / kapılı. node scripts/compare-gateways.mjs alan.geojson [tohum]
import { readFileSync } from 'node:fs';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';
import { RESEARCH_PROFILE } from '../src/simulation/profiles.js';
import { nodeWeights, DEFAULT_EXTERNAL_SHARE } from '../src/simulation/demand.js';
import { buildScenarios, runBatch } from '../src/simulation/scenarios.js';
import { SEEDS } from '../src/simulation/rng.js';
const f = JSON.parse(readFileSync(process.argv[2], 'utf8')).features, seeds = SEEDS.slice(0, Number(process.argv[3] ?? 5));
const roads = f.filter((x) => x.properties.type === 'road'), blds = f.filter((x) => x.properties.type === 'building');
for (const gates of [false, true]) {
  const o = gates ? { ...RESEARCH_PROFILE, boundary: 'auto' } : { profile: 'research' };
  const g = buildRoadGraph(roads, graphOptions(o)), w = nodeWeights(g, blds).weights;
  const simOptions = { routing: 'static', junctionControl: 'simple', nodeHeadway: 2, externalShare: gates ? DEFAULT_EXTERNAL_SHARE : 0 };
  const sc = buildScenarios(g, w, { externalShare: simOptions.externalShare });
  const run = () => runBatch(sc, w, { seeds, simOptions }).runs;
  const runs = run(), again = run();
  console.log(gates ? '\nKAPILI' : 'KAPISIZ (öneri)', 'düğüm', g.nodes.length, 'uzunluk payı', g.report.largestLengthShare.toFixed(2), 'S1', sc.S1?.closure?.wayId, 'tekrar birebir:', JSON.stringify(runs) === JSON.stringify(again));
  for (const s of Object.keys(sc)) for (const d of ['low', 'medium', 'high']) {
    const r = runs.filter((x) => x.scenario === s && x.density === d), m = (fn) => r.reduce((a, x) => a + fn(x), 0) / r.length;
    console.log(s, d.padEnd(6), 'süre', m((x) => x.meanTravelTimeS).toFixed(1), 'hız', m((x) => x.meanSpeedKmh).toFixed(1), 'tamamlanan/varış %', (100 * m((x) => x.completedTotal / x.arrivals)).toFixed(0), 'giriş bekleyen', m((x) => x.backlogAtEnd).toFixed(0), 'kilit', r.filter((x) => x.gridlock).length, 'çakışma', m((x) => x.overlapEvents).toFixed(0));
  }
}
