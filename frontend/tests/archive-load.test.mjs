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

test('arşiv kaydı, canlı analizle aynı tarama bilgilerini taşır', async () => {
  const full = { ...manifest, image_size: [2560, 2560], tile_size: 640, tile_overlap: 128, tiles: 49, errors: {},
    request: { latitude: 41, longitude: 28, zoom: 17, confidence: 0.25, include_ai: true, model_provider: 'x' } };
  const { meta } = await loadArchivedRun('http://x', full, fetcher(body));
  assert.deepEqual([meta.ai_scan_scale, meta.tile_size, meta.tile_overlap, meta.tiles, meta.failed_tiles], [2, 640, 128, 49, 0]);
  assert.deepEqual([meta.center, meta.zoom, meta.confidence, meta.osm_input_complete, meta.roboflow_error], [{ lat: 41, lon: 28 }, 17, 0.25, true, null]);
  // Uydu görüntüsü alınamamış kayıt, tamamlanmış gibi görünmez
  const failed = await loadArchivedRun('http://x', { ...full, image_size: null, tiles: 0, errors: { roboflow_error: 'HTTP 401' } }, fetcher(body));
  assert.deepEqual([failed.meta.ai_scan_scale, failed.meta.roboflow_error], [1, 'HTTP 401']);
});

test('değiştirilmiş dosya açılmaz', async () => {
  await assert.rejects(loadArchivedRun('http://x', manifest, fetcher(`${body} `)), /uyuşmuyor/);
  await assert.rejects(loadArchivedRun('http://x', { id: 'run1', artifacts: {} }, fetcher(body)), /harita dosyası yok/);
});
