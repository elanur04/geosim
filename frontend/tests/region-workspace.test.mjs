import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React, { act, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import useRegionWorkspace from '../src/components/map/useRegionWorkspace.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root, dom, state;
const originalFetch = globalThis.fetch;
const initial = () => ({ type: 'FeatureCollection', meta: { bounds: { west: 32, south: 41, east: 33, north: 42 } }, features: [
  { type: 'Feature', id: 'building', properties: { type: 'building', review_status: 'reviewed' },
    geometry: { type: 'Polygon', coordinates: [[[32.1, 41.1], [32.2, 41.1], [32.2, 41.2], [32.1, 41.1]]] } },
  { type: 'Feature', id: 'road', properties: { type: 'road', review_status: 'unreviewed', osm_nodes: [1, 2] },
    geometry: { type: 'LineString', coordinates: [[32.1, 41.1], [32.2, 41.2]] } },
] });

async function mount() {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  function Harness() {
    const [geoJson, setGeoJson] = useState(initial);
    const [roads, setRoadsGeoJson] = useState(null);
    const [view, setViewState] = useState({});
    const [error, setError] = useState('');
    const [, setActiveRegionName] = useState('');
    const cancelAnalysis = useCallback(() => {}, []);
    const editor = useRegionWorkspace({ geoJson, setGeoJson, setRoadsGeoJson, setViewState, setError,
      setActiveRegionName, cancelAnalysis, backendUrl: 'http://localhost:8000' });
    state = { ...editor, collection: geoJson, roads, view, error };
    return null;
  }
  root = createRoot(document.getElementById('root'));
  await act(() => root.render(React.createElement(Harness)));
}

afterEach(async () => {
  if (root) await act(() => root.unmount());
  dom?.window.close(); root = null; dom = null; globalThis.fetch = originalFetch;
});

test('draw building and road by dragging, synchronize layers and undo', async () => {
  await mount();
  await act(() => state.beginDrawing('building'));
  // Tıklama artık köşe eklemez; bina basılı tutup sürüklenen dikdörtgendir
  await act(() => state.onMapClick({ coordinate: [32.3, 41.3] }));
  assert.equal(state.points.length, 0);
  await act(() => state.onDragStart({ coordinate: [32.3, 41.3], x: 0, y: 0 }));
  await act(() => state.onDrag({ coordinate: [32.35, 41.35], x: 50, y: 50 }));
  await act(() => state.onDragEnd({ coordinate: [32.4, 41.4], x: 100, y: 100 }));
  const added = state.collection.features.at(-1);
  assert.equal(added.properties.type, 'building');
  assert.equal(added.geometry.coordinates[0].length, 5);
  assert.deepEqual(added.geometry.coordinates[0][0], added.geometry.coordinates[0].at(-1));
  assert.equal(state.mode, 'select');
  assert.equal(state.dirty, true);
  await act(() => state.undo());
  assert.equal(state.collection.features.length, 2);
  assert.equal(state.dirty, false);
  await act(() => state.beginDrawing('road'));
  await act(() => state.onDragStart({ coordinate: [32.3, 41.3], x: 0, y: 0 }));
  for (let k = 1; k <= 10; k++) await act(() => state.onDrag({ coordinate: [32.3 + k * 0.01, 41.3 + k * 0.01], x: k * 10, y: k * 10 }));
  await act(() => state.onDragEnd({ coordinate: [32.4, 41.4], x: 100, y: 100 }));
  assert.equal(state.roads.features.length, 2);
  // Düz sürüklenen çizgi iki uca sadeleşir
  assert.equal(state.roads.features.at(-1).geometry.coordinates.length, 2);
});

test('too small drag does not add a building', async () => {
  await mount();
  await act(() => state.beginDrawing('building'));
  await act(() => state.onDragStart({ coordinate: [32.3, 41.3], x: 0, y: 0 }));
  await act(() => state.onDragEnd({ coordinate: [32.300001, 41.300001], x: 1, y: 1 }));
  assert.equal(state.collection.features.length, 2);
});

test('dragging a vertex moves it and keeps the ring closed', async () => {
  await mount();
  await act(() => state.onMapClick({ object: { id: 'building' } }));
  await act(() => state.onDragStart({ object: { vertexPath: [0, 0] }, coordinate: [32.1, 41.1], x: 0, y: 0 }));
  await act(() => state.onDrag({ coordinate: [32.105, 41.105], x: 5, y: 5 }));
  assert.ok(state.dragPreview);
  await act(() => state.onDragEnd({ coordinate: [32.11, 41.11], x: 10, y: 10 }));
  const ring = state.selected.geometry.coordinates[0];
  assert.deepEqual(ring[0], [32.11, 41.11]);
  assert.deepEqual(ring.at(-1), ring[0]);
  assert.equal(state.dragPreview, null);
});

test('moving a polygon vertex preserves ring closure and resets review', async () => {
  await mount();
  await act(() => state.onMapClick({ object: { id: 'building' } }));
  await act(() => state.onMapClick({ object: { vertexPath: [0, 0] } }));
  await act(() => state.onMapClick({ coordinate: [32.11, 41.11] }));
  const f = state.selected, ring = f.geometry.coordinates[0];
  assert.deepEqual(ring[0], [32.11, 41.11]);
  assert.deepEqual(ring.at(-1), ring[0]);
  assert.equal(f.properties.review_status, 'unreviewed');
  assert.equal(f.properties.geometry_source, 'manual');
});

test('whole object movement retains shape and removes obsolete OSM nodes', async () => {
  await mount();
  await act(() => state.onMapClick({ object: { id: 'road' } }));
  await act(() => state.beginMove());
  await act(() => state.onMapClick({ coordinate: [32.5, 41.5] }));
  const pts = state.selected.geometry.coordinates;
  assert.ok(Math.abs(pts[1][0] - pts[0][0] - 0.1) < 1e-10);
  assert.equal((pts[0][0] + pts[1][0]) / 2, 32.5);
  assert.equal(state.selected.properties.osm_nodes, undefined);
});

test('delete updates road layer and undo restores it', async () => {
  await mount();
  await act(() => state.onMapClick({ object: { id: 'road' } }));
  await act(() => state.removeSelected());
  assert.equal(state.collection.features.length, 1);
  assert.equal(state.roads.features.length, 0);
  await act(() => state.undo());
  assert.equal(state.roads.features.length, 1);
});

test('save conflict retains unsaved corrections', async () => {
  await mount();
  await act(() => state.onMapClick({ object: { id: 'building' } }));
  await act(() => state.patchSelected({ name: 'Corrected building' }));
  globalThis.fetch = async () => ({ ok: false, json: async () => ({ detail: 'Version conflict' }) });
  await act(() => state.save());
  assert.equal(state.dirty, true);
  assert.equal(state.error, 'Version conflict');
  assert.equal(state.selected.properties.name, 'Corrected building');
});

test('saved region opens without analyze request and mutations clear coverage approval', async () => {
  await mount();
  const calls = [];
  globalThis.fetch = async url => { calls.push(url); return { ok: true, json: async () => ({ id: 'bartin', name: 'Bartin', revision: 1,
    collection: initial(), quality: { coverage_reviewed: true } }) }; };
  await act(() => state.openRegion('bartin'));
  assert.deepEqual(calls, ['http://localhost:8000/api/regions/bartin']);
  assert.equal(state.coverageReviewed, true);
  await act(() => state.onMapClick({ object: { id: 'road' } }));
  await act(() => state.patchSelected({ width: 4 }));
  assert.equal(state.coverageReviewed, false);
  await act(() => state.openRegion('bartin'));
  assert.equal(calls.length, 1, 'dirty work must not be replaced');
});

test('saveNew stores a selected area as a new named region and makes it active', async () => {
  await mount();
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push({ url, method: init.method, body });
    return { ok: true, json: async () => ({ id: url.split('/').pop(), name: body.name, revision: 1, updated_at: '2026-11-19T00:00:00Z',
      collection: body.collection, quality: { coverage_reviewed: false } }) };
  };
  const collection = { ...initial(), meta: { bounds: { west: 32, south: 41, east: 33, north: 42 }, area_ring: [[32, 42], [33, 42], [33, 41], [32, 41], [32, 42]] } };
  let saved;
  await act(async () => { saved = await state.saveNew('  Yeni mahalle  ', collection); });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'PUT');
  assert.match(sent[0].url, /\/api\/regions\/study_/);
  assert.equal(sent[0].body.revision, 0);
  assert.equal(sent[0].body.name, 'Yeni mahalle');
  assert.equal(saved.name, 'Yeni mahalle');
  assert.equal(state.region.name, 'Yeni mahalle');
  assert.deepEqual(state.region.collection.meta.area_ring, collection.meta.area_ring);
  assert.equal(state.dirty, false);
});

test('saveNew refuses an empty name without calling the backend', async () => {
  await mount();
  let called = false;
  globalThis.fetch = async () => { called = true; return { ok: true, json: async () => ({}) }; };
  let saved;
  await act(async () => { saved = await state.saveNew('   ', initial()); });
  assert.equal(saved, null);
  assert.equal(called, false);
  assert.match(state.error, /ad/);
});

test('kayıtlı alan açılınca önceki alana ait kopyalar temizlenir; açılamazsa hiçbir şey silinmez', async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  const opened = [], noop = () => {};
  function Harness() {
    const [geoJson, setGeoJson] = useState(initial), [, setRoads] = useState(null);
    state = useRegionWorkspace({ geoJson, setGeoJson, setRoadsGeoJson: setRoads, setViewState: noop, setError: noop, setActiveRegionName: noop, cancelAnalysis: noop,
      backendUrl: 'http://localhost:8000', onOpen: r => opened.push(r.id) });
    return null;
  }
  root = createRoot(document.getElementById('root'));
  await act(() => root.render(React.createElement(Harness)));
  const data = { id: 'b', name: 'B', revision: 2, quality: { coverage_reviewed: false }, collection: initial() };
  globalThis.fetch = async url => (url.endsWith('/b') ? { ok: true, json: async () => data } : { ok: false, json: async () => ({ detail: 'yok' }) });
  let result;
  await act(async () => { result = await state.openRegion('silinmiş'); });
  assert.equal(result, null); assert.deepEqual(opened, []);
  await act(async () => { result = await state.openRegion('b'); }); // önce kayıtlı bir alan açık değildi
  assert.equal(result.id, 'b'); assert.deepEqual(opened, ['b']); assert.equal(state.region.id, 'b');
});
