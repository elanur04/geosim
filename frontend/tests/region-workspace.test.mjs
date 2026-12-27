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
  assert.equal(state.dragPan, false, 'sürükleme haritayı değil dikdörtgeni çizer');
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

const flatView = { bearing: 0, project: ([lon, lat]) => [(lon - 32) * 1e6, (42 - lat) * 1e6] };
const at = (lon, lat, extra = {}) => { const [x, y] = flatView.project([lon, lat]); return { coordinate: [lon, lat], x, y, viewport: flatView, ...extra }; };

test('köşe köşe bina: ilk köşeye tıklayınca kapanır; kendini kesen çizim eklenmez', async () => {
  await mount();
  await act(() => state.beginDrawing('building'));
  // El titremesiyle birkaç piksel kayan ilk tıklama da köşe sayılır
  await act(() => state.onDragStart(at(32.3, 41.3)));
  await act(() => state.onDrag(at(32.300004, 41.3)));
  await act(() => state.onDragEnd(at(32.300004, 41.3)));
  assert.equal(state.points.length, 1);
  assert.equal(state.dragPan, true, 'köşe konduktan sonra harita kaydırılabilir');
  await act(() => state.removeLastPoint());
  for (const p of [[32.3, 41.3], [32.302, 41.3], [32.303, 41.302], [32.301, 41.304]]) await act(() => state.onMapClick(at(...p)));
  assert.equal(state.points.length, 4);
  await act(() => state.onMapClick(at(32.300001, 41.300001)));
  assert.equal(state.mode, 'select');
  assert.equal(state.selected.geometry.coordinates[0].length, 5);
  await act(() => state.beginDrawing('building'));
  for (const p of [[32.3, 41.3], [32.302, 41.302], [32.302, 41.3], [32.3, 41.3015]]) await act(() => state.onMapClick(at(...p)));
  await act(() => state.finishDrawing());
  assert.match(state.error, /kesiyor/);
  assert.equal(state.collection.features.length, 3);
});

test('dikdörtgen çizilir, döndürülünce alanı korunur, kenardan köşe eklenir ve silinir', async () => {
  const { footprintArea, polygonIssues } = await import('../src/app/geometry.js');
  await mount();
  await act(() => state.beginDrawing('building'));
  await act(() => state.onDragStart(at(32.3, 41.3)));
  await act(() => state.onDragEnd(at(32.3004, 41.2997)));
  assert.equal(state.selected.geometry.coordinates[0].length, 5);
  assert.deepEqual(polygonIssues(state.selected.geometry), []);
  const before = state.selected.geometry, area = footprintArea(before);
  await act(() => state.onDragStart(at(32.3002, 41.3002, { object: { rotate: true } })));
  await act(() => state.onDrag(at(32.3004, 41.3001)));
  assert.ok(state.dragPreview);
  await act(() => state.onDragEnd(at(32.3006, 41.29985)));
  assert.notDeepEqual(state.selected.geometry.coordinates, before.coordinates);
  assert.ok(Math.abs(footprintArea(state.selected.geometry) - area) < area * 1e-3);
  const n = state.selected.geometry.coordinates[0].length, ring = state.selected.geometry.coordinates[0];
  const mid = [(ring[0][0] + ring[1][0]) / 2, (ring[0][1] + ring[1][1]) / 2];
  await act(() => state.onDragStart(at(...mid, { object: { insertPath: [0, 1], position: mid } })));
  await act(() => state.onDragEnd(at(mid[0] + 0.00002, mid[1])));
  assert.equal(state.selected.geometry.coordinates[0].length, n + 1);
  await act(() => state.onMapClick({ object: { vertexPath: [0, 0] } }));
  await act(() => state.removeCorner());
  const after = state.selected.geometry.coordinates[0];
  assert.equal(after.length, n);
  assert.deepEqual(after[0], after.at(-1));
});

test('döndürülmüş haritada kutu ekrana göre düz çizilir; neredeyse dik kenar tam dik olur', async () => {
  const { boxRing, squareUp } = await import('../src/app/buildingShapes.js');
  const kx = Math.cos(41 * Math.PI / 180), a = [29, 41], b = [29.001, 41.0002], ring = boxRing(a, b, 30);
  const v = (p, q) => [(q[0] - p[0]) * kx, q[1] - p[1]], [e1, e2] = [v(ring[0], ring[1]), v(ring[1], ring[2])];
  assert.ok(Math.abs(e1[0] * e2[0] + e1[1] * e2[1]) < 1e-3 * Math.hypot(...e1) * Math.hypot(...e2));
  for (const c of [a, b]) assert.ok(ring.some(p => Math.hypot(p[0] - c[0], p[1] - c[1]) < 1e-9), 'kutu basılan ve bırakılan noktadan geçer');
  // Küçük binada merkez ve tutamaç yerinde: 6 × 4 m bina
  const { pivotOf, rotateHandle } = await import('../src/app/buildingShapes.js');
  const small = { type: 'Polygon', coordinates: [boxRing([28.9485, 41.0295], [28.94857, 41.029536])] };
  const c = pivotOf(small), h = rotateHandle(small, 0, 3);
  assert.ok(Math.abs(c[0] - 28.948535) < 1e-8 && Math.abs(c[1] - 41.029518) < 1e-8);
  assert.ok(Math.abs(h.handle[0] - 28.948535) < 1e-8 && Math.abs(h.top[1] - 41.029536) < 1e-8 && h.handle[1] > h.top[1]);
  const s = squareUp([[29, 41], [29.001, 41]], [29.00102, 41.0005]);
  assert.ok(Math.abs(s[0] - 29.001) < 1e-9);
  assert.deepEqual(squareUp([[29, 41], [29.001, 41]], [29.0014, 41.0005]), [29.0014, 41.0005]);
});
