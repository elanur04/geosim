// 150 koşuluk deney aracı: plan, kilit, kaldığı yerden devam ve birebir tekrar.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { buildArms, diffKeys, osmOnly, planRuns, readRuns, runKey, runOne } from '../scripts/run-experiment.mjs';
import { SEEDS } from '../src/simulation/rng.js';

const LON0 = 28.86, LAT0 = 40.98, DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const roads = [];
// S2 için kısayol yeri: ortadaki üç yatay yolun x = 100–200 parçası yok (kapalı blok; (100,200)–(200,200) arası 500 m)
for (let i = 0; i < 5; i++) {
  const cols = (list) => roads.push(road(`h${i}${list[0]}`, list.map((c) => [c * 100, i * 100]), list.map((c) => i * 10 + c)));
  if (i >= 1 && i <= 3) { cols([0, 1]); cols([2, 3, 4]); } else cols([0, 1, 2, 3, 4]);
  roads.push(road(`v${i}`, [0, 1, 2, 3, 4].map((r) => [i * 100, r * 100]), [0, 1, 2, 3, 4].map((r) => r * 10 + i)));
}
roads.push(road('disari', [[400, 0], [900, 0]], [4, 99])); // pencere dışına taşan yol kırpılmalı
const building = (id, x, y, props) => ({ type: 'Feature', id, properties: { type: 'building', ...props },
  geometry: { type: 'Polygon', coordinates: [[at(x - 12, y - 12), at(x + 12, y - 12), at(x + 12, y + 12), at(x - 12, y + 12), at(x - 12, y - 12)]] } });
const buildings = [building('o1', 50, 50, { source: 'osm', geometry_source: 'overpass', floors: 5 }), building('m1', 250, 250, { source: 'osm', geometry_source: 'mapbox_vector' }),
  building('a1', 350, 350, { source: 'ai' }), building('uzak', 800, 800, { source: 'osm', geometry_source: 'overpass' })];
const ring = [at(-50, -50), at(450, -50), at(450, 450), at(-50, 450), at(-50, -50)];
const dir = mkdtempSync(join(tmpdir(), 'geosim-deney-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const out = join(dir, 'out'), osm = join(dir, 'osm.geojson'), ringPath = join(dir, 'ring.json');
const saveOsm = (b) => writeFileSync(osm, JSON.stringify({ features: [...roads, ...b] }));
saveOsm(buildings); writeFileSync(ringPath, JSON.stringify(ring));
const cli = (...extra) => spawnSync(process.execPath, [resolve('scripts/run-experiment.mjs'), '--osm', osm, '--ring', ringPath, '--out', out, '--seeds', '1', ...extra], { encoding: 'utf8' });

test('plan: 10 tohumla 150 koşu (90 + 30 + 30); alan kırpılır, kollar yalnız taleple ayrılır', () => {
  const setup = buildArms({ roads, buildings, ring });
  const list = planRuns(setup, SEEDS);
  const n = (arm) => list.filter((r) => r.arm === arm).length;
  assert.deepEqual([list.length, n('main'), n('hybrid'), n('floors_one')], [150, 90, 30, 30]);
  assert.equal(new Set(list.map(runKey)).size, 150);
  assert.deepEqual(setup.area.buildings.map((b) => b.id), ['o1', 'm1', 'a1']);
  assert.equal(setup.area.clippedRoads, 1);
  assert.deepEqual(osmOnly(buildings).map((b) => b.id), ['o1', 'uzak']);
  assert.deepEqual(setup.arms.map((a) => a.demand.buildings), [1, 3, 1]); // ana ve kat kolu yalnız OSM, yan kol hibrit
  // Mapbox / yapay zekâ binaları ana kolun talebini ve S1 / S2 seçimini değiştirmez
  const osmSetup = buildArms({ roads, buildings: osmOnly(buildings), ring });
  assert.deepEqual(setup.arms[0].weights, osmSetup.arms[0].weights);
  assert.deepEqual([setup.scenarios.S1.closure.id, setup.scenarios.S2.connector], [osmSetup.scenarios.S1.closure.id, osmSetup.scenarios.S2.connector]);
  assert.equal(setup.graph.report.entryGateways, 0); // araştırma profili: dış kapı yok
  const r = runOne(setup, { arm: 'main', scenario: 'S0', density: 'low', seed: SEEDS[0] });
  assert.deepEqual([r.routing, r.junctionControl, r.externalTripShare, r.reroutes], ['static', 'simple', 0, 0]);
  // Bitmeyenler: toplam tutarlı, ağda geçen süre ayrı
  assert.equal(r.completedTotal + r.inNetworkAtEnd + r.backlogAtEnd + r.unroutable, r.arrivals);
  assert.ok(Math.abs(r.completionRate - r.completedTotal / (r.arrivals - r.unroutable)) < 1e-12);
  assert.ok(r.inNetworkAtEnd === 0 ? r.meanUnfinishedInNetworkS === null : r.meanUnfinishedInNetworkS > 0);
});

test('komut satırı: koşar, yarıda kalınca devam eder, birebir doğrular, değişen girdiyi reddeder', () => {
  let r = cli();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DENEME/);
  const runsPath = join(out, 'runs.jsonl'), first = readFileSync(runsPath, 'utf8'), summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'));
  assert.equal(summary.runs, 15);
  assert.equal(summary.kind, 'pilot');
  assert.match(readFileSync(join(out, 'runs.csv'), 'utf8'), /completionRate/);
  // Elektrik kesintisi: 9 tam satır + yarım satır
  writeFileSync(runsPath, first.split('\n').slice(0, 9).join('\n') + '\n');
  appendFileSync(runsPath, '{"planHash":"yar');
  r = cli();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /9 koşu hazır, 6 koşu kaldı/);
  assert.equal(readFileSync(runsPath, 'utf8'), first);
  assert.equal(JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8')).runs_sha256, summary.runs_sha256);
  r = cli('--verify');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /birebir aynı/);
  // Sonuç elle değiştirilirse doğrulama yakalar
  writeFileSync(runsPath, first.replace(/"meanTravelTimeS":[\d.]+/, '"meanTravelTimeS":1'));
  assert.equal(cli('--verify').status, 1);
  writeFileSync(runsPath, first);
  // Girdi değişti: aynı klasörde devam edilmez
  saveOsm([...buildings, building('yeni', 150, 150, { source: 'ai' })]);
  r = cli();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /plan farklı/);
  assert.match(r.stderr, /inputs/);
  assert.equal(readFileSync(runsPath, 'utf8'), first);
  saveOsm(buildings);
  // Asıl deney arşivsiz / eksik tohumla başlatılamaz
  r = cli('--final');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Asıl deney başlatılamaz/);
});

test('bozuk ya da yinelenen koşu dosyası reddedilir', () => {
  const p = join(dir, 'x.jsonl'), line = JSON.stringify({ planHash: 'h', arm: 'main', scenario: 'S0', density: 'low', seed: 1 });
  writeFileSync(p, `${line}\n${line}\n`);
  assert.throws(() => readRuns(p, 'h'), /iki kez/);
  writeFileSync(p, `bozuk\n${line}\n`);
  assert.throws(() => readRuns(p, 'h'), /bozuk/);
  writeFileSync(p, `${line}\n`);
  assert.throws(() => readRuns(p, 'baska'), /başka bir plana/);
  assert.deepEqual(diffKeys({ a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 } }), ['a.c']);
});
