import test from 'node:test';
import assert from 'node:assert/strict';
import { readBasemap, storeBasemap } from '../src/app/basemapMemory.js';

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

test('Mapbox reddi bir gün hatırlanır, yeniden deneyince silinir', () => {
  const store = memory();
  assert.equal(readBasemap(store, 1000), 'mapbox');
  storeBasemap('esri', store, 1000);
  assert.equal(readBasemap(store, 2000), 'esri');
  assert.equal(readBasemap(store, 1000 + 25 * 3600 * 1000), 'mapbox');
  storeBasemap('mapbox', store);
  assert.equal(readBasemap(store, 2000), 'mapbox');
});
