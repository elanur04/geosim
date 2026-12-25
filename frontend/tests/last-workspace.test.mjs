// Uygulama Balat yerine son çalışılan alanla açılır; bozuk kayıt ilk kullanım gibi davranır
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIRST_WORKSPACE, isWorkspace, loadLastWorkspace, saveLastWorkspace } from '../src/app/lastWorkspace.js';
import { placeNameAt } from '../src/app/places.js';

const memory = (init = {}) => { const m = { ...init }; return { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); } }; };

test('son çalışma alanı: kayıtlı alan ve konum geri gelir', () => {
  const s = memory();
  assert.equal(loadLastWorkspace(s), FIRST_WORKSPACE);
  const region = { kind: 'region', id: 'study_1', name: 'avcılar' };
  saveLastWorkspace(region, s); assert.deepEqual(loadLastWorkspace(s), region);
  const place = { kind: 'place', lat: 40.9855, lon: 29.0275, zoom: 17, name: 'İstanbul / Moda', osmOnly: true };
  saveLastWorkspace(place, s); assert.deepEqual(loadLastWorkspace(s), place);
});

test('son çalışma alanı: geçersiz kayıt saklanmaz, bozuk ya da kapalı depolama Balat ile başlatır', () => {
  const s = memory();
  for (const bad of [null, { kind: 'region', name: 'x' }, { kind: 'place', lat: NaN, lon: 1, zoom: 17, name: 'x' }, { kind: 'place', lat: 41, lon: 29, zoom: 17, name: '' }]) { assert.equal(isWorkspace(bad), false); saveLastWorkspace(bad, s); }
  assert.equal(loadLastWorkspace(s), FIRST_WORKSPACE);
  assert.equal(loadLastWorkspace(memory({ 'geosim.lastWorkspace.v1': '{bozuk' })), FIRST_WORKSPACE);
  assert.equal(loadLastWorkspace({ getItem() { throw new Error('kapalı'); } }), FIRST_WORKSPACE);
});

test('ad verilmeden taranan yer önceki bölgenin adını almaz', () => {
  assert.equal(placeNameAt(41.03, 28.949), 'İstanbul / Balat');
  assert.match(placeNameAt(41.63, 32.33), /^Özel alan \(41\.630, 32\.330\)$/);
});
