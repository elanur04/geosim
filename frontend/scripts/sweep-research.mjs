// Yoğunluk ön koşusu (araştırma profili, yalnız S0): serbest akıştan tıkanıklığa geçiş hangi varış hızında?
// Senaryo etkilerine bakılmaz; düzeyler deneyden önce dondurulur (öneri, İP 4).
//   node scripts/sweep-research.mjs --osm osm.geojson [--hybrid binalar.geojson] --ring halka.json
import { readFileSync } from 'node:fs';
import { buildArms } from './run-experiment.mjs';
import { simulationOptions } from '../src/simulation/profiles.js';
import { Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
const a = Object.fromEntries(process.argv.slice(2).reduce((acc, x, i, all) => (x.startsWith('--') ? [...acc, [x.slice(2), all[i + 1]]] : acc), []));
const f = (p) => JSON.parse(readFileSync(p, 'utf8')).features;
const setup = buildArms({ roads: f(a.osm).filter((x) => x.properties?.type === 'road'), buildings: f(a.hybrid ?? a.osm).filter((x) => x.properties?.type === 'building'), ring: JSON.parse(readFileSync(a.ring, 'utf8')) });
console.log('araç/sn  süre   hız   gecikme  tamamlanma%  ağda  girişte');
for (const rate of (a.rates ?? '0.2,0.4,0.6,0.8,1.0,1.2,1.4,1.6,2.0').split(',').map(Number)) {
  const runs = SEEDS.map((seed) => new Simulation(setup.graph, setup.arms[0].weights, { ...simulationOptions({ profile: 'research' }), rate, seed }).run());
  const m = (k, s = 1) => (s * runs.reduce((t, r) => t + r[k], 0) / runs.length).toFixed(1).padStart(6);
  console.log(String(rate).padEnd(7), m('meanTravelTimeS'), m('meanSpeedKmh'), m('meanDelayRatio'), '  ', m('completionRate', 100), '    ', m('inNetworkAtEnd'), m('backlogAtEnd'));
}
