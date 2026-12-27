// Ana trafik deneyi: 150 koşu (90 ana [yalnız OSM] + 30 hibrit + 30 kat = 1), araştırma profiliyle, tek komut.
//   node scripts/run-experiment.mjs --run ../backend/data/analysis_runs/<id> --out ../output/deney-t2 [--final] [--close way] [--close-rank 0-2] [--link-rank 0-2]
//   node scripts/run-experiment.mjs --out ../output/deney-t2 --run ... --verify      örnek koşuları yeniden çalıştırıp karşılaştırır
//   Deneme: --osm yollar.geojson [--hybrid binalar.geojson] --ring halka.json --seeds 2
//
// --final verilmezse çıktı "deneme" (pilot) olarak işaretlenir ve rapora girmez. Koşular runs.jsonl dosyasına tek tek
// yazılır; yarıda kalırsa aynı komut kaldığı yerden sürer. plan.json girdilerin, kodun ve ayarların özetini kilitler:
// biri değişmişse aynı klasörde devam edilmez.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';
import { RESEARCH_PROFILE, simulationOptions } from '../src/simulation/profiles.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { buildScenarios } from '../src/simulation/scenarios.js';
import { DENSITIES, Simulation } from '../src/simulation/engine.js';
import { IDM_DEFAULTS } from '../src/simulation/idm.js';
import { SEEDS } from '../src/simulation/rng.js';
import { clipCollectionToArea, ringBounds } from '../src/app/geometry.js';
import { originalOsmBuildings } from '../src/app/buildingSource.js';
import { runsToCsv } from '../src/app/batchStats.js';

export const WARMUP_S = 60, MEASURE_S = 300;
const HERE = dirname(fileURLToPath(import.meta.url));
const sha = (data) => createHash('sha256').update(data).digest('hex');
// Satır sonu (CRLF/LF) farkı kod değişikliği sayılmaz
const shaText = (path) => sha(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));

export function codeHashes() {
  const sim = resolve(HERE, '../src/simulation'), out = {};
  // Yalnız fiziği / talebi / ağı belirleyen dosyalar (arayüz köprüleri ve Worker'lar değil)
  for (const f of readdirSync(sim).sort()) if (f.endsWith('.js') && !/worker|^use/.test(f)) out[`simulation/${f}`] = shaText(join(sim, f));
  for (const f of ['geometry.js', 'laneGeometry.js']) out[`app/${f}`] = shaText(resolve(HERE, '../src/app', f));
  return out;
}

// Özgün OSM binaları (ana kol): arayüzdeki deneyle aynı kural
export const osmOnly = originalOsmBuildings;

// Deney kolları: ağ ve senaryolar ana kolda (yalnız özgün OSM binaları, kat medyanı) bir kez belirlenir ve dondurulur.
// Hibrit kol (OSM + Mapbox eki + yapay zekâ) yalnız S0'da koşulan duyarlılık karşılaştırmasıdır; ana sonucu etkilemez.
// closureRank / connectorRank: S1 / S2 için önerilen ilk üç adaydan hangisi (0 = birinci)
export function buildArms({ roads, buildings, ring, closeWayId, closureRank = 0, connectorRank = 0 }) {
  const area = clipCollectionToArea([...buildings, ...roads], ring);
  const graph = buildRoadGraph(area.roads, graphOptions({ profile: 'research' }));
  if (graph.nodes.length < 2) throw new Error('Sürülebilir yol ağı oluşturulamadı.');
  const weights = (list, floorsMode) => nodeWeights(graph, list, { floorsMode });
  const osm = osmOnly(area.buildings);
  const main = weights(osm, 'median'), hybrid = weights(area.buildings, 'median'), floors = weights(osm, 'one');
  const scenarios = buildScenarios(graph, main.weights, { closeWayId, closureRank, connectorRank, buildings: osm, externalShare: RESEARCH_PROFILE.externalShare });
  const info = (d) => ({ ...d, weights: undefined });
  return {
    area, graph, scenarios,
    arms: [
      { arm: 'main', weights: main.weights, demand: info(main), scenarios: ['S0', 'S1', 'S2'] },
      { arm: 'hybrid', weights: hybrid.weights, demand: info(hybrid), scenarios: ['S0'] },
      { arm: 'floors_one', weights: floors.weights, demand: info(floors), scenarios: ['S0'] },
    ],
  };
}

export function runOne(setup, { arm, scenario, density, seed }) {
  const a = setup.arms.find((x) => x.arm === arm), sc = setup.scenarios[scenario];
  return { arm, scenario, density, ...new Simulation(sc.graph, a.weights, { ...simulationOptions({ profile: 'research' }),
    demandGraph: sc.demandGraph ?? sc.graph, rate: DENSITIES[density], seed, warmup: WARMUP_S, measure: MEASURE_S }).run() };
}

export function planRuns(setup, seeds) {
  const list = [];
  for (const a of setup.arms) for (const scenario of a.scenarios) {
    if (!setup.scenarios[scenario]) throw new Error(`${scenario} bu ağda kurulamadı (güvenli kapatma / bağlantı yok).`);
    for (const density of Object.keys(DENSITIES)) for (const seed of seeds) list.push({ arm: a.arm, scenario, density, seed });
  }
  return list;
}

export const runKey = (r) => `${r.arm}|${r.scenario}|${r.density}|${r.seed}`;

// Yarım kalmış son satır (elektrik/kapanma) atılır; ortadaki bozuk satır hatadır.
export function readRuns(path, planHash) {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean), out = [];
  lines.forEach((line, i) => {
    try { out.push(JSON.parse(line)); }
    catch (e) { if (i !== lines.length - 1) throw new Error(`runs.jsonl satır ${i + 1} bozuk`, { cause: e }); }
  });
  if (out.some((r) => r.planHash !== planHash)) throw new Error('runs.jsonl başka bir plana ait koşular içeriyor.');
  if (new Set(out.map(runKey)).size !== out.length) throw new Error('runs.jsonl aynı koşuyu iki kez içeriyor.');
  return out;
}

export function diffKeys(a, b, prefix = '') {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]), out = [];
  for (const k of keys) {
    const x = a?.[k], y = b?.[k];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) out.push(...diffKeys(x, y, `${prefix}${k}.`));
    else out.push(prefix + k);
  }
  return out;
}

const features = (path) => JSON.parse(readFileSync(path, 'utf8')).features;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) throw new Error(`Beklenmeyen değer: ${argv[i]}`);
    const k = argv[i].slice(2);
    if (['final', 'verify'].includes(k)) args[k] = true; else args[k] = argv[++i];
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out || (!args.run && !(args.osm && args.ring))) throw new Error('Gerekli: --out klasör ve (--run analiz_klasörü ya da --osm + --ring)');
  const osmPath = args.osm ?? join(args.run, 'osm.geojson');
  const hybridPath = args.hybrid ?? (args.run ? join(args.run, 'hybrid.geojson') : osmPath);
  const manifest = args.run ? JSON.parse(readFileSync(join(args.run, 'manifest.json'), 'utf8')) : null;
  const ring = args.ring ? JSON.parse(readFileSync(args.ring, 'utf8')) : manifest.bounds.polygon;
  const seeds = SEEDS.slice(0, Number(args.seeds ?? SEEDS.length));
  if (args.final) {
    const bad = [];
    if (!manifest) bad.push('--run (arşivlenmiş analiz) gerekli');
    else {
      if (manifest.status !== 'complete') bad.push('analiz kaydı eksik');
      if (manifest.osm_layer_source !== 'original_osm') bad.push('özgün OSM katmanı değil');
      for (const [name, path] of [['osm.geojson', osmPath], ['hybrid.geojson', hybridPath]]) {
        if (sha(readFileSync(path)) !== manifest.artifacts[name]?.sha256) bad.push(`${name} arşivdeki dosyayla aynı değil`);
      }
    }
    if (args.ring) bad.push('--ring kullanılamaz (pencere sınırı kullanılır)');
    if (seeds.length !== 10) bad.push('10 tohum gerekli');
    if (bad.length) throw new Error(`Asıl deney başlatılamaz: ${bad.join('; ')}`);
  }
  const setup = buildArms({ ring, closeWayId: args.close, closureRank: Number(args['close-rank'] ?? 0), connectorRank: Number(args['link-rank'] ?? 0),
    roads: features(osmPath).filter((f) => f.properties?.type === 'road'), buildings: features(hybridPath).filter((f) => f.properties?.type === 'building') });
  const list = planRuns(setup, seeds);
  const plan = {
    schema: 2, main_source: 'original_osm', kind: args.final ? 'final' : 'pilot', window: ringBounds(ring), ring,
    source: manifest && { run_id: manifest.id, model_id: manifest.model_id, confidence: manifest.request?.confidence, osm_timestamp: manifest.osm_timestamp, osm_layer_source: manifest.osm_layer_source },
    inputs: { osm_sha256: sha(readFileSync(osmPath)), hybrid_sha256: sha(readFileSync(hybridPath)) },
    code: codeHashes(), node: process.version,
    model: { profile: RESEARCH_PROFILE, idm: IDM_DEFAULTS, densities: DENSITIES, seeds, warmup_s: WARMUP_S, measure_s: MEASURE_S },
    // Haritadaki çizgiler (paths) planı şişirmesin diye özetten çıkarılır; kenar kimlikleri kapatmayı tam tanımlar
    scenarios: { S1: { ...setup.scenarios.S1.closure, paths: undefined }, S2: setup.scenarios.S2.connector },
    graph: setup.graph.report, area: { buildings: setup.area.buildings.length, roads: setup.area.roads.length, clipped_roads: setup.area.clippedRoads },
    demand: Object.fromEntries(setup.arms.map((a) => [a.arm, a.demand])), runs: list.length,
  };
  const body = JSON.stringify(plan), planHash = sha(body);
  mkdirSync(args.out, { recursive: true });
  const planPath = join(args.out, 'plan.json'), runsPath = join(args.out, 'runs.jsonl');
  if (existsSync(planPath)) {
    const old = JSON.parse(readFileSync(planPath, 'utf8'));
    if (old.plan_hash !== planHash) throw new Error(`Bu klasördeki plan farklı; devam edilmedi. Değişen: ${diffKeys(old.plan, JSON.parse(body)).join(', ')}. Yeni deney için başka --out verin.`);
  } else {
    if (args.verify) throw new Error('Doğrulanacak plan yok.');
    writeFileSync(planPath, JSON.stringify({ plan_hash: planHash, created_at: new Date().toISOString(), plan }, null, 2));
  }
  console.log(`${plan.kind === 'final' ? 'ASIL DENEY' : 'DENEME (rapora girmez)'} · plan ${planHash.slice(0, 12)} · ${list.length} koşu · ${setup.graph.nodes.length} düğüm · yol payı ${setup.graph.report.largestLengthShare.toFixed(2)}`);

  const done = readRuns(runsPath, planHash), have = new Map(done.map((r) => [runKey(r), r]));
  if (args.verify) {
    // Eşit aralıklı 10 koşu yeniden çalıştırılır; sonuç bit bit aynı olmalı
    const step = Math.max(1, Math.floor(list.length / 10));
    const sample = list.filter((_, i) => i % step === 0).filter((r) => have.has(runKey(r)));
    if (!sample.length) throw new Error('Doğrulanacak koşu yok.');
    const bad = sample.filter((r) => JSON.stringify({ planHash, ...runOne(setup, r) }) !== JSON.stringify(have.get(runKey(r))));
    console.log(bad.length ? `FARKLI: ${bad.map(runKey).join(', ')}` : `${sample.length} koşu yeniden çalıştırıldı: birebir aynı.`);
    process.exitCode = bad.length ? 1 : 0;
    return;
  }
  // Önceki yarım satırın üstüne eklenmesin diye dosya temiz satırlarla yeniden yazılır
  if (done.length) writeFileSync(runsPath, done.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const todo = list.filter((r) => !have.has(runKey(r)));
  if (done.length) console.log(`${done.length} koşu hazır, ${todo.length} koşu kaldı.`);
  todo.forEach((r, i) => {
    const result = { planHash, ...runOne(setup, r) };
    appendFileSync(runsPath, JSON.stringify(result) + '\n');
    have.set(runKey(r), JSON.parse(JSON.stringify(result)));
    if ((i + 1) % 15 === 0 || i + 1 === todo.length) console.log(`${i + 1} / ${todo.length}`);
  });
  const runs = list.map((r) => have.get(runKey(r)));
  writeFileSync(join(args.out, 'runs.csv'), '﻿' + runsToCsv(runs.map((r) => ({ ...r, mode: plan.kind, configHash: planHash }))));
  writeFileSync(join(args.out, 'summary.json'), JSON.stringify({ plan_hash: planHash, kind: plan.kind, runs: runs.length, expected: list.length,
    complete: runs.length === list.length, gridlock_runs: runs.filter((r) => r.gridlock).length, overlap_events: runs.reduce((s, r) => s + r.overlapEvents, 0),
    runs_sha256: sha(runs.map((r) => JSON.stringify(r)).join('\n')), finished_at: new Date().toISOString() }, null, 2));
  console.log(`Bitti: ${join(args.out, 'runs.csv')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
