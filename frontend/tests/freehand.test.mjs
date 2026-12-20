// Sürükleyerek çizilen yolun sadeleştirilmesi
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawZone, joinStrokes, outsideFlags, simplifyPath, undoStroke } from '../src/app/freehand.js';

const at = (x, y) => [28.95 + x / (111320 * Math.cos(41.03 * Math.PI / 180)), 41.03 + y / 111320];

test('titreyen düz çizgi iki uca iner, köşe korunur', () => {
  const shaky = Array.from({ length: 50 }, (_, i) => at(i * 2, (i % 2) * 0.6));
  assert.equal(simplifyPath(shaky, 2).length, 2);
  const corner = [...Array.from({ length: 21 }, (_, i) => at(i * 5, 0)), ...Array.from({ length: 20 }, (_, i) => at(100, (i + 1) * 5))];
  const s = simplifyPath(corner, 2);
  assert.equal(s.length, 3);
  assert.deepEqual(s[1], at(100, 0));
  assert.deepEqual(s[0], corner[0]);
  assert.deepEqual(s.at(-1), corner.at(-1));
});

test('parçalar uç uca eklenir', () => {
  assert.equal(joinStrokes([[at(0, 0), at(5, 0)], [at(10, 0)]]).length, 3);
});

test('geri al: tek hamlelik çizimde son düz parça, kısa çizgide tüm çizgi silinir', () => {
  // L biçimi tek hamle: geri al köşeye döner
  const L = [...Array.from({ length: 21 }, (_, i) => at(i * 5, 0)), ...Array.from({ length: 20 }, (_, i) => at(100, (i + 1) * 5))];
  const [after] = undoStroke([L]);
  assert.deepEqual(after.at(-1), at(100, 0));
  // Düz tek parça kalınca o çizgi tamamen gider; önceki çizgi kalır
  const two = undoStroke([[at(0, 0), at(5, 0)], after]);
  assert.equal(two.length, 1);
  assert.deepEqual(undoStroke([]), []);
});

test('çizilebilir bölge: seçili alan, yoksa analiz kutusu; dışına taşan noktalar işaretlenir', () => {
  const ring = [at(0, 0), at(100, 0), at(100, 100), at(0, 100), at(0, 0)];
  assert.equal(drawZone({ ring }, null), ring);
  const box = drawZone(null, { bounds: { west: 1, east: 2, south: 3, north: 4 } });
  assert.deepEqual(box[0], [1, 4]);
  assert.equal(drawZone(null, {}), null);
  // içeride, sınırın 3 m dışı (kesilen yolun ucu: içeride sayılır), 30 m dışı
  assert.deepEqual(outsideFlags([at(50, 50), at(103, 50), at(130, 50)], ring), [false, false, true]);
  assert.deepEqual(outsideFlags([at(500, 500)], null), [false], 'bölge bilinmiyorsa engellenmez');
});
