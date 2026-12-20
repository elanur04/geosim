// Çizim hızı özeti ve ağı doldurma
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeFrames } from '../src/app/fpsStats.js';
import { createSimController } from '../src/simulation/simController.js';

test('özet: FPS, p95 ve hedef; araç sayısı yetmezse geçmez', () => {
  const r = summarizeFrames(Array(100).fill(20), Array(100).fill(500), 500);
  assert.equal(Math.round(r.fps), 50);
  assert.equal(r.p95FrameMs, 20);
  assert.equal(r.passed, true);
  assert.equal(summarizeFrames(Array(100).fill(20), Array(100).fill(200), 500).passed, false);
  assert.equal(summarizeFrames(Array(100).fill(50), Array(100).fill(500), 500).passed, false);
  assert.equal(summarizeFrames([], [], 500), null);
});

test('doldurma: hedef araca ulaşır ve oynatır; sıfırlama normal ayara döner', () => {
  const at = (x, y) => [28.95 + x / (111320 * Math.cos(41.03 * Math.PI / 180)), 41.03 + y / 111320];
  const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
    properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
  const roads = [];
  for (let r = 0; r < 4; r++) roads.push(road(`h${r}`, [0, 1, 2, 3].map((c) => [c * 200, r * 200]), [0, 1, 2, 3].map((c) => r * 10 + c)));
  for (let c = 0; c < 4; c++) roads.push(road(`v${c}`, [0, 1, 2, 3].map((r) => [c * 200, r * 200]), [0, 1, 2, 3].map((r) => r * 10 + c)));
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', roads, buildings: [], rate: 0.25, auto: false });
  ctl.handle({ type: 'fill', target: 60 });
  assert.ok(sent.find((m) => m.type === 'filled').reached >= 60);
  assert.equal(ctl.playing, true);
  sent.length = 0;
  ctl.handle({ type: 'reset' });
  const frame = sent.find((m) => m.type === 'frame');
  assert.equal(frame.count, 0);
  assert.equal(frame.live.measure, 300);
});
