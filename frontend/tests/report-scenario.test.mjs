// Rapora giren harita ve öncesi/sonrası satırları
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { armComparison, beforeAfter, mapSvg, scenarioGeometry } from '../src/app/reportScenario.js';
import { PALETTE, hexOf } from '../src/app/palette.js';

const building = { geometry: { type: 'Polygon', coordinates: [[[28.95, 41.03], [28.951, 41.03], [28.951, 41.031], [28.95, 41.03]]] } };
const road = { geometry: { type: 'LineString', coordinates: [[28.95, 41.03], [28.952, 41.032]] } };

test('harita SVG metni bina, yol ve senaryo çizgisini içerir', () => {
  assert.equal(mapSvg([], []), '');
  const before = mapSvg([building], [road]);
  assert.ok(before.startsWith('<svg') && before.includes('<polygon') && !before.includes(hexOf(PALETTE.closure)) && !before.includes('NaN'));
  assert.ok(mapSvg([building], [road], { closure: [road.geometry.coordinates] }).includes(hexOf(PALETTE.closure)));
  assert.ok(mapSvg([building], [road], { connector: road.geometry.coordinates }).includes(hexOf(PALETTE.newRoad)), 'yeni yol raporda da ekrandaki renkle');
});

test('senaryo geometrisi yalnız kurulan senaryoları verir', () => {
  assert.deepEqual(scenarioGeometry(null, undefined), []);
  const list = scenarioGeometry(null, { S1: { closure: { name: 'A Sok.', paths: [[[1, 2], [3, 4]]] } }, S2: { connector: { fromLonLat: [1, 1], toLonLat: [2, 2] } } });
  assert.deepEqual(list.map((s) => s.key), ['S1', 'S2']);
  assert.deepEqual(list[1].connector, [[1, 1], [2, 2]]);
});

test('öncesi/sonrası aynı tohumları eşleştirir', () => {
  const run = (scenario, seed, t) => ({ scenario, seed, density: 'low', meanTravelTimeS: t, meanSpeedKmh: 20, completionRate: 0.8 });
  const rows = beforeAfter([run('S0', 1, 100), run('S0', 2, 110), run('S1', 1, 108), run('S1', 2, 120)], 'S1');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].travel, { before: 105, after: 114 });
  assert.equal(rows[0].diff.mean, 9);
  assert.deepEqual(beforeAfter([run('S0', 1, 100)], 'S2'), []);
});

test('duyarlılık: kolun S0 koşuları ana S0 ile tohum tohum eşleştirilir', () => {
  const run = (scenario, seed, t) => ({ scenario, density: 'low', seed, meanTravelTimeS: t });
  const main = [run('S0', 1, 100), run('S0', 2, 110), run('S1', 1, 500)];
  const [row] = armComparison(main, [run('S0', 1, 104), run('S0', 2, 116), run('S0', 3, 999)]);
  assert.equal(row.diff.n, 2);
  assert.equal(row.diff.mean, 5);
  assert.deepEqual(armComparison([], [run('S0', 1, 104)]), []);
});

test('renk sistemi: CSS değişkenleri ile harita renkleri aynı', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  const v = (name) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))[1].toLowerCase();
  assert.equal(v('gs-accent'), hexOf(PALETTE.accent));
  assert.equal(v('gs-closure'), hexOf(PALETTE.closure));
  assert.equal(v('gs-good'), hexOf(PALETTE.good));
  assert.equal(v('gs-warn'), hexOf(PALETTE.warn));
  assert.equal(v('gs-bad'), hexOf(PALETTE.bad));
});
