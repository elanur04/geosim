import test from 'node:test';
import assert from 'node:assert/strict';
import { ibbCovers, ibbPlaceFor, ibbSettings } from '../src/app/ibbArea.js';
import { roadClassLabel } from '../src/app/roadLabels.js';

const cells = [{ bounds: { west: 28.8, east: 28.9, south: 40.9, north: 41.0 } }];

test('İBB ölçümü yalnız ölçüm hücresinin içindeki alanı kapsar', () => {
  assert.equal(ibbCovers({ west: 28.84, east: 28.86, south: 40.94, north: 40.96 }, cells), true);
  assert.equal(ibbCovers({ west: 28.94, east: 28.96, south: 41.02, north: 41.04 }, cells), false);
  assert.equal(ibbCovers(null, cells), false);
});

test('Kayıtlı kalibrasyon Balat alanını kapsam dışı sayar', () => {
  assert.equal(ibbCovers({ west: 28.946, east: 28.951, south: 41.028, north: 41.031 }), false);
});

test('Alan kendi bölgesinin İBB ölçümünü alır; kapsam dışında covered false', () => {
  const k = ibbPlaceFor({ west: 28.7771698, east: 28.7840363, south: 40.9921138, north: 40.9972964 });
  assert.deepEqual([k.name, k.covered], ['Küçükçekmece', true]);
  assert.equal(ibbSettings(k, 12).speedFactor, k.cal.speedFactor);
  assert.equal(k.obs.hours.length, 24);
  assert.equal(ibbPlaceFor({ west: 28.8589668, east: 28.8658332, south: 40.9773581, north: 40.9825418 }).name, 'Ataköy');
  assert.equal(ibbPlaceFor(null).covered, false);
});

test('Yol sınıfı Türkçe yazılır, bilinmeyen sınıf olduğu gibi kalır', () => {
  assert.equal(roadClassLabel('residential'), 'Sokak');
  assert.equal(roadClassLabel('bus_guideway'), 'bus guideway');
  assert.equal(roadClassLabel(undefined), 'Yol');
});
