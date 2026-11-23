import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pairedDifference, scenarioSummary, runsToCsv, travelByDensity } from '../src/app/batchStats.js';

const run = (scenario, density, seed, t) => ({ scenario, density, seed, meanTravelTimeS: t, meanSpeedKmh: 20, entered: 10, completedTotal: 8,
  inNetworkAtEnd: 1, backlogAtEnd: 1, meanQueueDelayS: 2, gridlock: false });

test('eşleştirilmiş fark tohum bazında hesaplanır', () => {
  const runs = [run('S0', 'high', 1, 100), run('S0', 'high', 2, 110), run('S0', 'high', 3, 90),
    run('S1', 'high', 1, 130), run('S1', 'high', 2, 141), run('S1', 'high', 3, 119)];
  const d = pairedDifference(runs, 'S1', 'S0', 'high');
  assert.equal(d.n, 3);
  assert.ok(Math.abs(d.mean - 30) < 1e-9);
  assert.ok(d.ci95[0] < 30 && d.ci95[1] > 30);
  assert.ok(Math.abs(d.relative - 0.3) < 1e-9);
  const s = scenarioSummary(runs);
  assert.equal(s.S0.n, 3); assert.ok(Math.abs(s.S1.completion - 0.8) < 1e-9); assert.equal(s.S0.unfinished, 2);
  assert.equal(travelByDensity(runs).high.S0, 100);
  assert.equal(runsToCsv(runs).split('\n').length, 7);
});

test('pairedDifference: eksik (null) seyahat süresi sıfır sayılmaz, çift dışlanır (QA-08)', () => {
  const runs = [run('S0', 'high', 1, null), run('S1', 'high', 1, 10)];
  const d = pairedDifference(runs, 'S1', 'S0', 'high');
  assert.equal(d.n, 0);
  assert.equal(d.mean, null);
  assert.equal(d.excluded, 1);
});
