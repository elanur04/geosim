import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPresets, loadPresets, savePresets, addRegionPreset, renamePreset, removePreset } from '../src/app/presets.js';

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('hazır bölgeler: varsayılan, ekleme, ad değiştirme, silme ve kalıcılık', () => {
  const st = memory();
  let list = loadPresets(st);
  assert.deepEqual(list, defaultPresets());
  list = addRegionPreset(list, { id: 'r1', name: 'Avcılar' });
  assert.equal(addRegionPreset(list, { id: 'r1', name: 'Avcılar' }).length, list.length, 'aynı bölge iki kez eklenmez');
  list = renamePreset(list, 'bolge:r1', ' Avcılar Üni ');
  assert.equal(list.at(-1).short, 'Avcılar Üni');
  assert.equal(renamePreset(list, 'bolge:r1', '  ').at(-1).short, 'Avcılar Üni', 'boş ad yok sayılır');
  list = removePreset(list, defaultPresets()[0].id);
  savePresets(list, st);
  assert.deepEqual(loadPresets(st), list);
  st.setItem('geosim.presets.v1', '{bozuk');
  assert.deepEqual(loadPresets(st), defaultPresets());
});
