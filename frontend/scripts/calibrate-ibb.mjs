// İBB saatlik hızlarına kalibrasyon (İstanbul profili): gelişmiş model (OSM ışıkları, öncelik kuralları, çok şerit,
// dış kapılar, dinamik rota); tüm araçlar otomobil. İki parametre aranır:
//   speedFactor : arzulanan hız = hız sınırı × speedFactor (sürücülerin şehir içinde gerçekte gittiği hız)
//   peakRate    : zirve saatin varış hızı (araç/sn); saat h'nin talebi = peakRate × İBB göreli hacmi(h)
// Uyum ÇİFT saatlerde yapılır, TEK saatler dışarıda tutulup bağımsız doğrulama olarak raporlanır.
//   node scripts/calibrate-ibb.mjs --run ../backend/data/analysis_runs/<id> --ibb src/simulation/data/ibb-t2-atakoy.json
//        --out src/simulation/data/calibration-t2-atakoy.json [--seeds 3] [--sf 0.4,0.5] [--peak 0.5,0.7]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';
import { simulationOptions } from '../src/simulation/profiles.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
import { clipCollectionToArea } from '../src/app/geometry.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
if (!args.run || !args.ibb || !args.out) { console.error('Kullanım: --run analiz --ibb ibb.json --out kalibrasyon.json [--seeds 3]'); process.exit(1); }

const feats = (p) => JSON.parse(readFileSync(join(args.run, p), 'utf8')).features;
const manifest = JSON.parse(readFileSync(join(args.run, 'manifest.json'), 'utf8'));
const ring = manifest.bounds.polygon;
const area = clipCollectionToArea([...feats('hybrid.geojson').filter((f) => f.properties?.type === 'building'), ...feats('osm.geojson').filter((f) => f.properties?.type === 'road')], ring);
const graph = buildRoadGraph(area.roads, graphOptions({ profile: 'advanced', laneMode: 'osm', boundary: ring }));
const weights = nodeWeights(graph, area.buildings, { floorsMode: 'median' }).weights;
const ibb = JSON.parse(readFileSync(args.ibb, 'utf8'));
const seeds = SEEDS.slice(0, Number(args.seeds ?? 3));
const base = { ...simulationOptions({ profile: 'advanced' }), signalPolicy: 'osm' };

const hours = ibb.hours.filter((h) => h.speedMedianKmh != null && h.relativeVolume != null);
const fitHours = hours.filter((h) => h.hour % 2 === 0), testHours = hours.filter((h) => h.hour % 2 === 1);

function simSpeed(speedFactor, rate) {
  const r = seeds.map((seed) => new Simulation(graph, weights, { ...base, speedFactor, rate, seed, warmup: 120, measure: 300 }).run());
  const v = r.map((x) => x.meanSpeedKmh).filter(Number.isFinite);
  return { speed: v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN, completion: r.reduce((a, x) => a + (x.completionRate ?? 0), 0) / r.length, gridlock: r.filter((x) => x.gridlock).length };
}
const evalSet = (sf, peak, list) => list.map((h) => ({ hour: h.hour, observed: h.speedMedianKmh, rate: peak * h.relativeVolume, ...simSpeed(sf, Math.max(peak * h.relativeVolume, 0.01)) }));
const rmse = (rows) => Math.sqrt(rows.reduce((s, r) => s + (r.speed - r.observed) ** 2, 0) / rows.length);
const mape = (rows) => 100 * rows.reduce((s, r) => s + Math.abs(r.speed - r.observed) / r.observed, 0) / rows.length;

// Kaba ızgara, ardından en iyi noktanın çevresinde ince ızgara
const t0 = Date.now();
let best = null;
const tryPoint = (sf, peak) => {
  const rows = evalSet(sf, peak, fitHours), e = rmse(rows);
  if (Number.isFinite(e) && (!best || e < best.e)) best = { sf, peak, e, rows };
};
// Ön deneme: λ = 1 araç/sn hızı ~14 km/sa'e düşürüyor; gözlenen 29–40 km/sa için zirve λ bu aralıkta aranır
// --sf / --peak: en iyi değer aralığın ucuna dayanırsa (ör. yavaş mahalle sokakları) arama aralığı elle verilir
const grid = (v, d) => (v ? v.split(',').map(Number) : d);
for (const sf of grid(args.sf, [0.6, 0.7, 0.8, 0.9, 1.0])) for (const peak of grid(args.peak, [0.15, 0.25, 0.35, 0.5, 0.7, 1.0])) tryPoint(sf, peak);
console.log(`Kaba ızgara: speedFactor ${best.sf}, peakRate ${best.peak}, RMSE ${best.e.toFixed(2)} km/sa (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);
const c = { ...best };
for (const sf of [c.sf - 0.05, c.sf, c.sf + 0.05]) for (const peak of [c.peak * 0.85, c.peak, c.peak * 1.15]) if (sf >= 0.3) tryPoint(+sf.toFixed(3), +peak.toFixed(3));
console.log(`İnce ızgara: speedFactor ${best.sf}, peakRate ${best.peak}, RMSE ${best.e.toFixed(2)} km/sa`);

const test = evalSet(best.sf, best.peak, testHours);
// Karşılaştırma: hız çarpanı 1 (aynı kalibre talep) — hız çarpanının ne kazandırdığı
const uncal = evalSet(1, best.peak, testHours);
const out = {
  createdAt: new Date().toISOString(), run_id: manifest.id, ibbSource: ibb.url, ibbMonths: ibb.months, cells: ibb.cells,
  model: 'gelişmiş profil + OSM ışıkları (tüm araçlar otomobil)', seeds,
  speedFactor: best.sf, peakRate: best.peak,
  fit: { hours: fitHours.map((h) => h.hour), rmseKmh: best.e, mapePct: mape(best.rows), rows: best.rows },
  validation: { hours: testHours.map((h) => h.hour), rmseKmh: rmse(test), mapePct: mape(test), rows: test,
    speedFactor1RmseKmh: rmse(uncal), speedFactor1MapePct: mape(uncal) },
  hourlyRate: Object.fromEntries(hours.map((h) => [h.hour, +(best.peak * h.relativeVolume).toFixed(4)])),
  note: 'Hız: simülasyonda araç-adım ortalaması, İBB\'de GPS örneklerinin ortalaması; tanımlar birebir aynı değildir. Hücre (~1,2 × 0,6 km) pencereyle birebir örtüşmez. Kaba doğrulamadır.',
};
writeFileSync(args.out, JSON.stringify(out, null, 2) + '\n');
console.log(`Doğrulama (tek saatler): RMSE ${out.validation.rmseKmh.toFixed(2)} km/sa, MAPE %${out.validation.mapePct.toFixed(1)} · hız çarpanı 1 ile RMSE ${out.validation.speedFactor1RmseKmh.toFixed(2)}, MAPE %${out.validation.speedFactor1MapePct.toFixed(1)}`);
for (const r of [...best.rows, ...test].sort((a, b) => a.hour - b.hour)) console.log(`${String(r.hour).padStart(2, '0')}:00 ${r.hour % 2 ? 'doğrulama' : 'uyum    '} gözlenen ${r.observed.toFixed(1)}  model ${r.speed.toFixed(1)} km/sa  (oran ${r.rate.toFixed(3)} araç/sn, tamamlanma %${Math.round(r.completion * 100)}, kilit ${r.gridlock})`);
