// 2×2 km simülasyon alanı: kare halka ve analiz kutusu boyutu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { squareRingKm, ringAreaKm2, zoomForKm } from '../src/app/geometry.js';

test('squareRingKm: 2×2 km kare ≈ 4 km² ve istenen merkezde', () => {
  const ring = squareRingKm([28.95, 41.03], 2);
  assert.ok(Math.abs(ringAreaKm2(ring) - 4) < 0.02, `alan ${ringAreaKm2(ring)}`);
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 28.95) < 1e-9);
  assert.ok(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 41.03) < 1e-9);
});

test('zoomForKm: analiz kutusu 2 km’den küçük kalmaz ve en çok ~%8 büyür (Türkiye enlemleri)', () => {
  for (const lat of [36.5, 39.9, 41.63, 42]) {
    const z = zoomForKm(lat, 2), w = 1280 * 40075017 * Math.cos(lat * Math.PI / 180) / (512 * 2 ** z); // yatay kenar (m)
    assert.ok(w >= 1999 && w <= 2000 * 1.08, `lat ${lat} z ${z}: ${w.toFixed(0)} m`);
  }
});
