// 3B trafik ışığı: yanan lamba, ışığın gerçek durumuyla aynı olmalı (yön bileşeni durumu ezmemeli)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signalLayers, SIGNAL_COLORS } from '../src/app/trafficLayers.js';

test('3B trafik ışığı: her durumda ve yönde yalnız doğru lamba yanar', () => {
  for (const h of [0, 0.7, Math.PI / 2, 2.5, Math.PI, -1.2]) {
    const network = { version: 1, origin: { lon0: 29, lat0: 41 }, signals: [[0, 0], [20, 0], [40, 0]],
      signalHeadsMeta: [0, 1, 2].map((approach) => ({ approach, h, key: 'k', control: 0 })) };
    const layers = signalLayers(network, { network: 1, t: 0, signals: Uint8Array.of(0, 1, 2) }, 18, null, { solid: true });
    const lamp = layers.find((l) => l.id.startsWith('signal-lamp')), glow = layers.find((l) => l.id.startsWith('signal-glow'));
    for (const approach of [0, 1, 2]) { // i. ışığın durumu i
      const on = lamp.props.data.filter((d) => d.approach === approach && d.active);
      assert.deepEqual(on.map((d) => d.lamp), [approach, approach], `yön ${h}: iki yüzde de lamba ${approach}`);
      for (const d of on) assert.deepEqual(lamp.props.getFillColor(d), SIGNAL_COLORS[approach]);
    }
    assert.equal(glow.props.data.length, 6);
  }
});
