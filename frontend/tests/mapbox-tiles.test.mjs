import test from 'node:test';
import assert from 'node:assert/strict';
import { DAILY_TILES, createTileLoader, nextMidnight, spendTile, tilesLeft } from '../src/app/mapboxTiles.js';

const DAY = 24 * 3600 * 1000;
const T0 = new Date(2026, 11, 25, 12).getTime();
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const fakeCaches = () => {
  const m = new Map();
  return { m, open: async () => ({ match: async k => m.get(k)?.clone(), put: async (k, r) => { m.set(k, r); }, delete: async k => m.delete(k), keys: async () => [...m.keys()] }) };
};
const setup = (status = 200) => {
  const s = { now: T0, calls: [], store: memory(), caches: fakeCaches() };
  s.load = createTileLoader({ token: 'gizli', caches: s.caches, store: s.store, clock: () => s.now, settleMs: 5,
    fetchFn: async url => { s.calls.push(url); return new Response('karo', { status }); } });
  return s;
};
const tile = { url: 'mapboxsat://styles/v1/a/1/2/3@2x' };

test('Aynı karo 30 gün boyunca ikinci kez istenmez, sonra yenilenir', async () => {
  const s = setup();
  await s.load(tile);
  s.now = T0 + 29 * DAY;
  assert.equal(new TextDecoder().decode((await s.load(tile)).data), 'karo');
  assert.equal(s.calls.length, 1);
  s.now = T0 + 31 * DAY;
  await s.load(tile);
  assert.equal(s.calls.length, 2);
  assert.ok([...s.caches.m.keys()].every(k => !k.includes('gizli')));
});

test('Kamera geçip gidince istek çıkmaz ve paydan düşmez', async () => {
  const s = setup(), c = new AbortController();
  const p = s.load(tile, c);
  c.abort();
  await assert.rejects(p, { name: 'AbortError' });
  assert.equal(s.calls.length, 0);
  assert.equal(tilesLeft(s.store, T0), DAILY_TILES);
});

test('Günlük pay dolunca 429 verilir, ertesi gün yeniden açılır', async () => {
  const s = setup();
  for (let i = 0; i < DAILY_TILES; i++) assert.ok(spendTile(s.store, T0));
  await assert.rejects(s.load(tile), { status: 429 });
  assert.equal(s.calls.length, 0);
  s.now = nextMidnight(T0);
  await s.load(tile);
  assert.equal(s.calls.length, 1);
  assert.ok(DAILY_TILES * 31 < 200000);
});

test('Mapbox reddi durum koduyla iletilir ve saklanmaz', async () => {
  const s = setup(429);
  await assert.rejects(s.load(tile), { status: 429 });
  assert.equal(s.caches.m.size, 0);
});
