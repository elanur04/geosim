// Arşiv kopyası yalnız sağlama toplamı tutuyorsa açılır
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { loadArchivedRun } from '../src/app/archiveLoad.js';

const body = JSON.stringify({ type: 'FeatureCollection', features: [], meta: { bounds: {} } });
const manifest = { id: 'run1', osm_layer_source: 'original_osm', request: { model_provider: 'x' },
  artifacts: { 'hybrid.geojson': { sha256: createHash('sha256').update(body).digest('hex') } } };
const fetcher = (text) => async (url) => { assert.ok(url.endsWith('/api/analysis-runs/run1/hybrid.geojson')); return { ok: true, arrayBuffer: async () => new TextEncoder().encode(text).buffer }; };

test('doğrulanan arşiv aynı kimlikle açılır', async () => {
  const data = await loadArchivedRun('http://x', manifest, fetcher(body));
  assert.equal(data.meta.analysis_run_id, 'run1');
  assert.equal(data.meta.osm_layer_source, 'original_osm');
  assert.equal(data.meta.from_archive, true);
});

test('değiştirilmiş dosya açılmaz', async () => {
  await assert.rejects(loadArchivedRun('http://x', manifest, fetcher(`${body} `)), /uyuşmuyor/);
  await assert.rejects(loadArchivedRun('http://x', { id: 'run1', artifacts: {} }, fetcher(body)), /harita dosyası yok/);
});
