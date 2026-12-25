import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSimController, graphOptions, smoothQueues, updateCongestion } from '../src/simulation/simController.js';
import { RESEARCH_PROFILE, applyProfile, simulationOptions } from '../src/simulation/profiles.js';
import { SEEDS } from '../src/simulation/rng.js';

const LON0 = 32.34, LAT0 = 41.63;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (x, y) => [LON0 + x * DX, LAT0 + y * DY];
const road = (id, pts, nodes) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, osm_nodes: nodes } });
const roads = () => {
  const out = [];
  for (let i = 0; i < 4; i++) {
    out.push(road(`h${i}`, [0, 1, 2, 3].map((c) => [c * 100, i * 100]), [0, 1, 2, 3].map((c) => i * 10 + c)));
    out.push(road(`v${i}`, [0, 1, 2, 3].map((r) => [i * 100, r * 100]), [0, 1, 2, 3].map((r) => r * 10 + i)));
  }
  // S2 için kısayol yeri: uçları 100 m, yol üzerinden 340 m olan iki çıkmaz sokak
  out.push(road('c1', [[100, 300], [100, 420]], [31, 91]), road('c2', [[200, 300], [200, 420]], [32, 92]));
  return out;
};
const buildings = () => Array.from({ length: 16 }, (_, i) => {
  const [x, y] = [(i % 4) * 100 + 20, Math.floor(i / 4) * 100 + 20];
  return { type: 'Feature', id: `b${i}`, properties: { type: 'building', source: 'osm', geometry_source: 'overpass', floors: 4 },
    geometry: { type: 'Polygon', coordinates: [[at(x - 12, y - 12), at(x + 12, y - 12), at(x + 12, y + 12), at(x - 12, y + 12), at(x - 12, y - 12)]] } };
});

test('Worker denetleyicisi: init -> ready, oynat -> kareler, sıfırla, senaryo ve hata mesajı', () => {
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', roads: roads(), buildings: buildings(), rate: 0.6, seed: SEEDS[0] });
  assert.equal(sent[0].type, 'ready');
  assert.deepEqual(Object.keys(sent[0].scenarios), ['S0', 'S1', 'S2']);
  assert.equal(sent[0].graph.nodes, 18); // 16 ızgara + 2 çıkmaz uç
  // Her kurulumda önce çizim için ağ geometrisi, sonra ilk kare gelir
  assert.equal(sent[1].type, 'network');
  assert.equal(sent[1].edges.length, 52); // 26 çift yönlü yol parçası
  assert.equal(sent[2].type, 'frame');
  assert.equal(sent[2].t, 0);
  assert.equal(sent[2].network, sent[1].version);
  assert.equal(ctl.tick(1), false); // oynatılmıyorsa ilerlemez
  ctl.handle({ type: 'play' });
  for (let i = 0; i < 4; i++) assert.equal(ctl.tick(0.25), true);
  const frame = sent.at(-1);
  assert.ok(Math.abs(frame.t - 1) < 1e-9); // 1 s gerçek zaman = 10 sabit adım
  ctl.handle({ type: 'configure', speed: 1 });
  ctl.tick(60); // uzun duraklama tek karede en fazla 0,25 s ilerletir
  assert.ok(Math.abs(sent.at(-1).t - 1.2) < 1e-9); // 0,25 s sınırı = 2 adım
  ctl.handle({ type: 'reset' }); ctl.handle({ type: 'play' });
  assert.ok(frame.data instanceof Float32Array && frame.data.length === frame.count * 4);
  assert.equal(frame.ids.length, frame.count);
  assert.equal(new Set(frame.ids).size, frame.count); // kimlikler benzersiz
  assert.equal(frame.level.length, 52);
  assert.equal(frame.occupied.length, 52);
  ctl.handle({ type: 'configure', speed: 5 });
  ctl.tick(0.2); // 0,2 s × 5 = 1 s simülasyon
  assert.ok(Math.abs(sent.at(-1).t - 1) < 1e-9);
  ctl.handle({ type: 'configure', scenario: 'S1' });
  assert.equal(sent.at(-1).t, 0); // senaryo değişince yeniden kurulur
  ctl.handle({ type: 'reset' });
  assert.equal(ctl.playing, false);
  const bad = [];
  createSimController((m) => bad.push(m)).handle({ type: 'init', roads: [], buildings: [] });
  assert.equal(bad[0].type, 'error');
});

test('Worker denetleyicisi aynı tohumda aynı kareleri üretir', () => {
  const run = () => {
    const sent = [], ctl = createSimController((m) => sent.push(m));
    ctl.handle({ type: 'init', roads: roads(), buildings: buildings(), rate: 0.6, seed: SEEDS[4] });
    ctl.handle({ type: 'play' });
    for (let i = 0; i < 30; i++) ctl.tick(0.2);
    return Array.from(sent.at(-1).data);
  };
  const a = run();
  assert.ok(a.length > 0);
  assert.deepEqual(a, run());
});

test('Yol yoğunluğu: duran araçlar kenarı sıkışığa çeker, boşalan kenar yavaşça serbest akışa döner', () => {
  const edges = [{ speed: 10 }, { speed: 10 }];
  const level = new Float32Array([1, 1]), occupied = new Uint8Array(2);
  const lanes = [[{ v: 0 }, { v: 0.5 }], []];
  for (let i = 0; i < 20; i++) updateCongestion(level, occupied, lanes, edges);
  assert.ok(level[0] < 0.3, 'kuyruktaki kenar sıkışık sınıfına düşmeli');
  assert.equal(level[1], 1); // aracı olmayan kenar serbest kalır
  assert.deepEqual(Array.from(occupied), [1, 0]);
  updateCongestion(level, occupied, [[], []], edges);
  assert.ok(level[0] < 0.3 && occupied[0] === 0, 'tek karede hemen sönmemeli');
  lanes[0] = [{ v: 10 }];
  updateCongestion(level, occupied, lanes, edges);
  assert.ok(level[0] < 0.6, 'tek hızlı araç yolu anında yeşile çevirmemeli');
});

test('Worker denetleyicisi: sinyal konumları ağ mesajında, durumları her karede; kavşak modeli değiştirilebilir', () => {
  // Merkez satır/sütun yön başına 2 şeritli ana yol: orta kavşakta OSM ışığı var
  const wide = roads().map((r) => (r.id === 'h1' || r.id === 'v1' ? { ...r, properties: { ...r.properties, highway: 'primary', lanes: '4', signal_nodes: [11] } } : r));
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', roads: wide, buildings: buildings(), rate: 0.6, seed: SEEDS[0] });
  const ready = sent.find((m) => m.type === 'ready');
  assert.ok(ready.junctions.signal >= 1, `sinyal ${JSON.stringify(ready.junctions)}`);
  const net = sent.find((m) => m.type === 'network');
  assert.ok(net.signals.length >= 3);
  ctl.handle({ type: 'play' });
  for (let i = 0; i < 200; i++) ctl.tick(0.25);
  const frame = sent.at(-1);
  assert.equal(frame.signals.length, net.signals.length);
  assert.ok([...frame.signals].every((s) => s >= 0 && s <= 2));
  assert.equal(frame.live.junctionControl, 'rules');
  ctl.handle({ type: 'configure', junctionControl: 'simple' });
  const net2 = sent.filter((m) => m.type === 'network').at(-1);
  assert.equal(net2.signals.length, 0); // basit modelde ışık yok
  assert.equal(sent.at(-1).live.junctionControl, 'simple');
});

test('araştırma profili: önerideki değerler uygulanır, seçilen ayarlar profili değiştiremez', () => {
  const asked = { profile: 'research', routing: 'dynamic', laneMode: 'osm', junctionControl: 'rules', externalShare: 0.5, snapToleranceM: 8, boundary: [[0, 0]] };
  const s = applyProfile(asked);
  for (const [k, v] of Object.entries(RESEARCH_PROFILE)) assert.equal(s[k], v, k);
  const g = graphOptions(asked);
  assert.deepEqual([g.boundary, g.snapToleranceM, g.laneMode, g.speedMode], [null, 1.5, 'single', 'fixed']);
  assert.deepEqual(simulationOptions(asked), { routing: 'static', junctionControl: 'simple', externalShare: 0, nodeHeadway: 2, turnSpeeds: false, turnRules: false });
  assert.equal(graphOptions({ boundary: null }).boundary, 'auto'); // gelişmiş profil eskisi gibi

  const wide = roads().map((r) => ({ ...r, properties: { ...r.properties, highway: 'primary', lanes: '4', signal_nodes: [11] } }));
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', ...asked, roads: wide, buildings: buildings(), rate: 0.6, seed: SEEDS[0] });
  const ready = sent.find((m) => m.type === 'ready'), net = sent.find((m) => m.type === 'network');
  assert.equal(ready.graph.entryGateways, 0);
  assert.ok(net.lanes.every((n) => n === 1));
  assert.equal(net.signals.length, 0);
  ctl.handle({ type: 'configure', routing: 'dynamic', junctionControl: 'rules' });
  assert.equal(sent.at(-1).live.junctionControl, 'simple');
  ctl.handle({ type: 'play' });
  for (let i = 0; i < 400; i++) ctl.tick(0.25);
  const live = sent.at(-1).live;
  assert.deepEqual([live.externalTrips, live.reroutes, live.routing], [0, 0, 'static']);
  assert.ok(live.completedTotal > 0);
  // Gelişmiş profile dönünce dış trafik geri gelir
  ctl.handle({ type: 'init', profile: 'advanced', roads: wide, buildings: buildings(), rate: 0.6, seed: SEEDS[0] });
  assert.ok(sent.filter((m) => m.type === 'ready').at(-1).graph.entryGateways >= 0);
});

test('kuyruk boyaması: duran araçlar dur çizgisinden geriye, kuyruk eriyince yavaşça kısalır', () => {
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', roads: roads(), buildings: buildings(), rate: 2, seed: SEEDS[0] });
  ctl.handle({ type: 'play' });
  for (let i = 0; i < 600; i++) ctl.tick(0.25);
  const f = sent.at(-1), net = sent.filter((m) => m.type === 'network').at(-1);
  assert.equal(f.queues.length, net.edges.length * 4);
  let queued = 0;
  for (let i = 0; i < net.edges.length; i++) {
    const [qs, qe, ss, se] = f.queues.slice(i * 4, i * 4 + 4), len = Math.hypot(...[0, 1].map((k) => net.edges[i].at(-1)[k] - net.edges[i][0][k]));
    assert.ok(qs <= qe + 1e-6 && ss <= se + 1e-6 && qe <= len + 1e-3, `kenar ${i}`);
    if (qe - qs > 4) queued++;
  }
  assert.ok(queued > 0, 'yoğun trafikte kuyruk görülmeli');
  // Yumuşatma: kuyruk hemen uzar, yavaşça kısalır, tamamen bitince söner
  const shown = new Float32Array([10, 10, 10, 10]);
  smoothQueues(shown, new Float32Array([2, 10, 2, 10]));
  assert.deepEqual([...shown], [2, 10, 2, 10]);
  smoothQueues(shown, new Float32Array([8, 10, 8, 10]));
  assert.ok(shown[0] > 2 && shown[0] < 3);
  for (let i = 0; i < 80; i++) smoothQueues(shown, new Float32Array([10, 10, 10, 10]));
  assert.equal(shown[0], shown[1]);
});

test('Worker denetleyicisi: dur çizgileri, şerit okları, kavşak özeti ve sinyal ayarları', () => {
  const wide = roads().map((r) => (r.id === 'h1' || r.id === 'v1'
    ? { ...r, properties: { ...r.properties, highway: 'primary', lanes: '4' } }
    : r));
  const sent = [], ctl = createSimController((m) => sent.push(m));
  ctl.handle({ type: 'init', roads: wide, buildings: buildings(), rate: 0.6, seed: SEEDS[0], signalPolicy: 'osm' });
  const netOsm = sent.filter((m) => m.type === 'network').at(-1);
  assert.equal(netOsm.signals.length, 0);
  assert.ok(Array.isArray(netOsm.stopLines) && netOsm.stopLines.length > 0);
  assert.ok(Array.isArray(netOsm.laneArrows) && netOsm.laneArrows.length > 0);
  assert.ok(Array.isArray(netOsm.junctions) && netOsm.junctions.length > 0);

  // Tahmini ışıklar + uyarlamalı mod + korunmalı sol açılır
  ctl.handle({ type: 'configure', signalPolicy: 'guess', signalMode: 'actuated', signalCycle: 60, protectedLeft: true });
  const netGuess = sent.filter((m) => m.type === 'network').at(-1);
  assert.ok(netGuess.signals.length > 0, 'tlsGuess ile sinyaller üretilmeli');
  assert.equal(netGuess.signalHeadsMeta.length, netGuess.signals.length);
  const f = sent.at(-1);
  assert.ok(f.signalTiming instanceof Float32Array && f.signalTiming.length >= 4);
  assert.equal(f.live.signalPolicy, 'guess');
  assert.equal(f.live.signalMode, 'actuated');

  // Manuel kavşak ekleme / kaldırma
  const equalJx = netGuess.junctions.find((j) => j.type !== 'signal');
  assert.ok(equalJx);
  ctl.handle({ type: 'configure', signalOverrides: { [equalJx.clusterKey ?? equalJx.key]: 'signal' } });
  const netManual = sent.filter((m) => m.type === 'network').at(-1);
  assert.ok(netManual.junctionCounts.signalManual >= 1);
});
