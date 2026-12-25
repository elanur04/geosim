// Kayıtlı İBB kalibrasyonunun (hız çarpanı + saatlik talep) BUGÜNKÜ motorla verdiği hızlar. Motor kalibrasyondan sonra
// değiştiyse eski doğrulama hatası geçerli değildir; ekrandaki saatlik grafik bu dosyayı okur. Parametreler değişmez.
//   node scripts/check-calibration.mjs --run ../backend/data/analysis_runs/<id> [--cal ...] [--out ...] [--seeds 2]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';
import { simulationOptions } from '../src/simulation/profiles.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
import { clipCollectionToArea } from '../src/app/geometry.js';
import { codeHashes } from './run-experiment.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
if (!args.run) { console.error('Kullanım: --run analiz [--cal kalibrasyon.json] [--out sonuc.json] [--seeds 2]'); process.exit(1); }
const cal = JSON.parse(readFileSync(args.cal ?? 'src/simulation/data/calibration-t2-atakoy.json', 'utf8'));
const out = args.out ?? 'src/simulation/data/calibration-check-t2-atakoy.json', seeds = SEEDS.slice(0, Number(args.seeds ?? 2));
const feats = (p) => JSON.parse(readFileSync(join(args.run, p), 'utf8')).features;
const ring = JSON.parse(readFileSync(join(args.run, 'manifest.json'), 'utf8')).bounds.polygon;
const area = clipCollectionToArea([...feats('hybrid.geojson').filter((f) => f.properties?.type === 'building'), ...feats('osm.geojson').filter((f) => f.properties?.type === 'road')], ring);
const graph = buildRoadGraph(area.roads, graphOptions({ profile: 'advanced', laneMode: 'osm', boundary: ring }));
const weights = nodeWeights(graph, area.buildings, { floorsMode: 'median' }).weights;
const base = { ...simulationOptions({ profile: 'advanced' }), signalPolicy: 'osm', speedFactor: cal.speedFactor, warmup: 120, measure: 300 };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const fitHours = new Set(cal.fit.hours);
const rows = [...cal.fit.rows, ...cal.validation.rows].sort((a, b) => a.hour - b.hour).map((r) => {
  const runs = seeds.map((seed) => new Simulation(graph, weights, { ...base, rate: Math.max(r.rate, 0.01), seed }).run());
  return { hour: r.hour, use: fitHours.has(r.hour) ? 'fit' : 'validation', observed: r.observed, model: mean(runs.map((x) => x.meanSpeedKmh)), modelAtCalibration: r.speed, completion: mean(runs.map((x) => x.completionRate ?? 0)) };
});
const err = (list) => ({ rmseKmh: Math.sqrt(mean(list.map((r) => (r.model - r.observed) ** 2))), mapePct: 100 * mean(list.map((r) => Math.abs(r.model - r.observed) / r.observed)) });
const result = { createdAt: new Date().toISOString(), calibrationCreatedAt: cal.createdAt, seeds, speedFactor: cal.speedFactor, peakRate: cal.peakRate,
  fit: err(rows.filter((r) => r.use === 'fit')), validation: err(rows.filter((r) => r.use === 'validation')), rows, code: codeHashes() };
writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
console.log(`Doğrulama saatleri: RMSE ${result.validation.rmseKmh.toFixed(2)} km/sa, MAPE %${result.validation.mapePct.toFixed(1)} (kalibrasyon günü: ${cal.validation.rmseKmh.toFixed(2)} km/sa)`);
