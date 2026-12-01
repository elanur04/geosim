import test from 'node:test';
import assert from 'node:assert/strict';
import { boxSize, clipRing, insertVertex, normalizeRings, removeVertex, ringAngle, rotatedBox, rotateRings, selfIntersects, slideEdge } from '../src/components/map/referenceGeometry.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('sürüklenen kutu her yönde ve açıda dik açılıdır', () => {
  for (const angle of [0, 0.2, -0.5]) for (const end of [[50, 30], [-50, 30], [-50, -30]]) {
    const b = rotatedBox([0, 0], end, angle);
    near((b[1][0] - b[0][0]) * (b[3][0] - b[0][0]) + (b[1][1] - b[0][1]) * (b[3][1] - b[0][1]), 0);
    assert.deepEqual(b[2], end);
    assert.equal(boxSize(b).length, 2);
  }
});

test('kenar kaydırma yalnız dik bileşeni kullanır; döndürme açıyı taşır', () => {
  const box = [[[0, 0], [10, 0], [10, 10], [0, 10]]];
  assert.deepEqual(slideEdge(box, 1, 5, 99)[0], [[0, 0], [15, 0], [15, 10], [0, 10]]);
  near(ringAngle(rotateRings(box, [5, 5], 0.2)[0]), 0.2);
  near(ringAngle(rotateRings([[[0, 0], [10, 0], [10, 30], [0, 30]]], [5, 15], -0.2)[0]), -0.2);
});

test('görüntü dışı kırpılır; tümü dışarıda veya kendini kesen çizim reddedilir', () => {
  assert.deepEqual(clipRing([[-5, 2], [5, 2], [5, 8], [-5, 8]], 10, 10).map(p => p[0]).sort(), [0, 0, 5, 5]);
  assert.equal(normalizeRings([[[20, 20], [30, 20], [30, 30]]], 10, 10), null);
  assert.ok(selfIntersects([[0, 0], [10, 10], [10, 0], [0, 10]]));
  assert.equal(normalizeRings([[[0, 0], [10, 10], [10, 0], [0, 10]]], 10, 10), null);
});

test('köşe ekleme ve silme', () => {
  const box = [[[0, 0], [10, 0], [10, 10], [0, 10]]];
  assert.deepEqual(insertVertex(box, 3)[0].at(-1), [0, 5]);
  assert.equal(removeVertex(box, 0)[0].length, 3);
  assert.equal(removeVertex([box[0].slice(0, 3)], 0)[0].length, 3);
});
