// Referans çizim ekranı: sürükleyerek çizim, otomatik kayıt ve yedekten geri yükleme (jsdom, sahte sunucu).
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { autosaveDelay, draftIsNewer, sameBuildings } from '../src/components/map/referenceDraft.js';
import { referenceCollection } from '../src/components/map/referenceCoordinates.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let server, React, createRoot, Annotator, root, dom, puts, stored;
const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
const manifest = { id: 'run1', image_size: [1000, 1000], captured_at: '2026-11-24T10:00:00Z', model_provider: 'roboflow',
  bounds: { west: 28.7, south: 40.97, east: 28.71, north: 40.98 }, artifacts: { 'image.png': { sha256: 'x' } } };
const square = (id, x, y, s = 100) => ({ id, rings: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s]]] });
const sleep = ms => new Promise(r => originalTimeout(r, ms));
const { act } = await import('react');

before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error',
    // Açık geliştirme sunucusunun önbelleğine dokunma
    cacheDir: join(tmpdir(), 'geosim-vite-test'), optimizeDeps: { noDiscovery: true, include: [] } });
  ({ default: Annotator } = await server.ssrLoadModule('/src/components/map/ReferenceAnnotator.jsx'));
  React = (await import('react')).default;
  ({ createRoot } = await import('react-dom/client'));
});
after(async () => { await server?.close(); });
afterEach(async () => {
  if (root) await act(() => root.unmount());
  root = null; dom?.window.close(); globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout;
});

async function mount({ saved = null, draft = null, meta = {} } = {}) {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  for (const k of ['window', 'document', 'localStorage', 'HTMLElement', 'SVGElement']) globalThis[k] = k === 'window' ? dom.window : dom.window[k];
  if (draft) localStorage.setItem('geosim.refDraft.run1', JSON.stringify(draft));
  puts = [];
  stored = saved && { revision: 3, updated_at: '2026-11-25T11:31:12Z', collection: referenceCollection(saved, manifest, false, { dataset_role: 'development', window_id: 'D1', ...meta }) };
  globalThis.fetch = async (url, opts) => {
    if (opts?.method === 'PUT') {
      const body = JSON.parse(opts.body);
      puts.push(body);
      if (body.revision !== (stored?.revision ?? 0)) return { ok: false, status: 409, json: async () => ({ detail: 'çakışma' }) };
      stored = { revision: body.revision + 1, updated_at: new Date().toISOString(), collection: body.collection };
      return { ok: true, status: 200, json: async () => stored };
    }
    return stored ? { ok: true, status: 200, json: async () => stored } : { ok: false, status: 404, json: async () => ({}) };
  };
  // Otomatik kayıt beklemesi testte kısaltılır
  globalThis.setTimeout = (fn, ms, ...a) => originalTimeout(fn, ms >= 500 ? 30 : ms, ...a);
  root = createRoot(document.getElementById('root'));
  await act(async () => { root.render(React.createElement(Annotator, { manifest, backendUrl: '' })); });
  await act(() => sleep(10));
  const svg = document.querySelector('svg[aria-label^="Sabit"]');
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000 });
  svg.setPointerCapture = () => {};
  return svg;
}
const fire = (el, type, x, y, extra = {}) => act(async () => {
  const ev = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...extra });
  ev.pointerId = 1; el.dispatchEvent(ev);
});
const drag = async (el, svg, a, b, extra) => { await fire(el, 'pointerdown', ...a, extra); await fire(svg, 'pointermove', ...b, extra); await fire(svg, 'pointerup', ...b, extra); };
const paths = () => [...document.querySelectorAll('svg[aria-label^="Sabit"] > path')];
const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith(text));
const click = el => act(async () => { el.click(); });

test('sürükleyince bina çizilir, tutamaçla ayarlanır, silinir ve geri alınır', async () => {
  const svg = await mount();
  await drag(svg, svg, [100, 100], [200, 260]);
  assert.equal(paths().length, 1);
  assert.equal(document.querySelectorAll('[data-handle=vertex]').length, 4);
  await drag(document.querySelectorAll('[data-handle=edge]')[1], svg, [200, 180], [240, 180]);
  assert.match(paths()[0].getAttribute('d'), /240,100/);
  await fire(document.querySelectorAll('[data-handle=edge]')[0], 'dblclick', 170, 100);
  assert.equal(document.querySelectorAll('[data-handle=vertex]').length, 5);
  await fire(document.querySelectorAll('[data-handle=vertex]')[1], 'dblclick', 170, 100);
  assert.equal(document.querySelectorAll('[data-handle=vertex]').length, 4);
  await drag(document.querySelector('[data-handle=rotate]'), svg, [170, 76], [200, 80]);
  assert.doesNotMatch(paths()[0].getAttribute('d'), /240,100/);
  // Bitişik bina: tutamacın üstünden Shift ile
  await drag(document.querySelectorAll('[data-handle=vertex]')[1], svg, [240, 110], [340, 260], { shiftKey: true });
  assert.equal(paths().length, 2);
  await act(async () => { dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Delete' })); });
  assert.equal(paths().length, 1);
  await act(async () => { dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true })); });
  assert.equal(paths().length, 2);
});

test('çizim kendiliğinden kaydolur; kayıt sonrası devam edilince sürüm numarası ilerler', async () => {
  const svg = await mount({ saved: [square('a', 10, 10)] });
  await drag(svg, svg, [300, 300], [400, 400]);
  assert.ok(localStorage.getItem('geosim.refDraft.run1'));
  await act(() => sleep(120));
  assert.equal(puts.length, 1);
  assert.equal(puts[0].revision, 3);
  assert.equal(puts[0].collection.features.length, 2);
  assert.equal(puts[0].collection.meta.window_id, 'D1');
  assert.equal(puts[0].collection.meta.redraw_mean_iou, null); // ölçülmemiş değer 0 yazılmaz
  assert.equal(localStorage.getItem('geosim.refDraft.run1'), null);
  assert.match(document.body.textContent, /Otomatik kaydedildi/);
  await drag(svg, svg, [500, 500], [600, 600]);
  await act(() => sleep(120));
  assert.deepEqual(puts.map(p => p.revision), [3, 4]);
  assert.equal(stored.collection.features.length, 3);
});

test('kayıttan yeni yedek: seçim yapılmadan çizim kilitli, yedek ezilmez; geri yüklenir ve kaydolur', async () => {
  const draft = { buildings: [square('a', 10, 10), square('b', 300, 10), square('c', 600, 10)], savedAt: '2026-11-25T12:04:00Z', review: { dataset_role: 'development', window_id: 'D1' } };
  const svg = await mount({ saved: [square('a', 10, 10)], draft });
  assert.match(document.body.textContent, /3 bina/);
  assert.equal(button('Referansı kaydet').disabled, true);
  await drag(svg, svg, [300, 300], [400, 400]);
  await act(() => sleep(80));
  assert.equal(puts.length, 0);
  assert.equal(JSON.parse(localStorage.getItem('geosim.refDraft.run1')).buildings.length, 3);
  await click(button('Yedeği geri yükle'));
  assert.equal(paths().length, 3);
  await act(() => sleep(120));
  assert.equal(stored.collection.features.length, 3);
});

test('kilitli ilk tur: yedek önerilmez, sürükleme ilk çizimi değiştirmez', async () => {
  const draft = { buildings: [square('a', 10, 10), square('b', 300, 10)], savedAt: '2026-11-25T12:04:00Z' };
  const svg = await mount({ saved: [square('a', 10, 10)], draft, meta: { first_pass_locked_at: '2026-11-25T11:00:00Z', redraw_sample_ids: ['a'] } });
  assert.equal(button('Yedeği geri yükle'), undefined);
  await drag(svg, svg, [300, 300], [400, 400]);
  await act(() => sleep(80));
  assert.equal(paths().length, 1);
  assert.equal(puts.length, 0);
});

test('yedek karşılaştırması ve otomatik kayıt süresi', () => {
  const a = [square('a', 10, 10)];
  assert.ok(sameBuildings(a, [square('a', 10.01, 10)]));
  assert.ok(!sameBuildings(a, [square('a', 12, 10)]));
  assert.ok(!draftIsNewer({ buildings: [square('b', 1, 1)], savedAt: '2026-11-25T10:00:00Z' }, '2026-11-25T11:00:00Z', a));
  assert.ok(!draftIsNewer({ buildings: a, savedAt: '2026-11-25T12:00:00Z' }, '2026-11-25T11:00:00Z', a));
  assert.equal(autosaveDelay(0, 0), 8000);
  assert.equal(autosaveDelay(60000, 0), 500);
});
