import test from 'node:test';
import assert from 'node:assert/strict';
import { NAV_GROUPS, SCREENS, SCREEN_COUNT, crumbOf } from '../src/app/screens.js';

test('ekran kaydı: menüdeki her ekranın simgesi, adı, başlığı ve açıklaması var', () => {
  const tabs = Object.keys(SCREENS).map(Number).filter(id => SCREENS[id].tabOf); // sekme olan ekranın menüde ayrı yeri yoktur
  const ids = [...NAV_GROUPS.flatMap(g => g.items), ...tabs];
  for (const id of tabs) assert.ok(NAV_GROUPS.some(g => g.items.includes(SCREENS[id].tabOf)), `sekme ${id} menüdeki bir ekrana bağlı`);
  assert.deepEqual([...ids].sort((a, b) => a - b), Array.from({ length: SCREEN_COUNT }, (_, i) => i + 1), 'her ekran tam bir kez menüde');
  for (const id of ids) {
    const s = SCREENS[id];
    assert.ok(s, `ekran ${id} kayıtlı`);
    assert.ok(s.icon, `ekran ${id} simgesi`);
    assert.ok(s.nav && s.title && s.subtitle, `ekran ${id} metinleri`);
    assert.ok(crumbOf(id), `ekran ${id} üst yol`);
  }
});

test('ekran kaydı: aynı simge iki ekranda tekrar etmez', () => {
  const icons = Object.values(SCREENS).map(s => s.icon);
  assert.equal(new Set(icons).size, icons.length);
});

test('alan adı: hazır konuma 3 km yakınsa onun adı, uzaksa koordinat; kullanıcı adı korunur', async () => {
  const { areaPlaceName } = await import('../src/app/places.js');
  const ringAt = (lon, lat) => [[lon - .002, lat - .002], [lon + .002, lat - .002], [lon + .002, lat + .002], [lon - .002, lat + .002], [lon - .002, lat - .002]];
  assert.equal(areaPlaceName(ringAt(28.9485, 41.0295), 'İstanbul / Balat'), 'İstanbul / Balat');
  assert.equal(areaPlaceName(ringAt(29.0275, 40.9855), 'İstanbul / Balat'), 'İstanbul / Moda');
  assert.match(areaPlaceName(ringAt(32.85, 39.93), 'İstanbul / Balat'), /^Özel alan \(39\.930, 32\.850\)$/);
  assert.equal(areaPlaceName(ringAt(32.85, 39.93), 'Bartın Merkez'), 'Bartın Merkez');
  assert.equal(areaPlaceName(null, 'İstanbul / Balat'), 'İstanbul / Balat');
});
