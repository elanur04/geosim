// Kavşak denetimi: sınıflandırma, sinyal programı ve kuralların motorda uygulanması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
import { classifyJunctions, signalState, relation, turnOf, angleDiff, JUNCTION_DEFAULTS } from '../src/simulation/junctions.js';
import { checkInvariants } from './helpers/invariants.mjs';

const LON0 = 32.34, LAT0 = 41.63;
const DX = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180)), DY = 1 / 111320;
const at = (xm, ym) => [LON0 + xm * DX, LAT0 + ym * DY];
const road = (id, pts, extra = {}, nodes = null) => ({ type: 'Feature', id, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => at(x, y)) },
  properties: { type: 'road', highway: 'residential', oneway: 'no', osm_id: id, ...(nodes ? { osm_nodes: nodes } : {}), ...extra } });
const RING = (r) => [at(-r, -r), at(r, -r), at(r, r), at(-r, r), at(-r, -r)];

// Merkezde (0,0) dört kollu kavşak; kollar sınıra (±200 m) uzanır, uçlar giriş/çıkış kapısı
function cross(ew, ns, extraNodes = {}) {
  return buildRoadGraph([
    road('w', [[-200, 0], [0, 0]], ew, [1, 0]), road('e', [[0, 0], [200, 0]], ew, [0, 2]),
    road('s', [[0, -200], [0, 0]], { ...ns, ...extraNodes }, [3, 0]), road('n', [[0, 0], [0, 200]], ns, [0, 4]),
  ], { boundary: RING(200) });
}
// T kavşak: doğu-batı ana yol, güneyden yan yol
function tee(major, minor) {
  return buildRoadGraph([
    road('w', [[-200, 0], [0, 0]], major, [1, 0]), road('e', [[0, 0], [200, 0]], major, [0, 2]),
    road('s', [[0, -200], [0, 0]], minor, [3, 0]),
  ], { boundary: RING(200) });
}
const centre = (g) => g.nodes.findIndex((n) => n.id === 'n0');
const approachFrom = (g, jx, wayId) => {
  const ei = g.edges.findIndex((e) => e.wayId === wayId && e.to === centre(g));
  return jx.edgeControl[ei].approach;
};

test('açı yardımcıları: göreli konum ve dönüş yönü (y kuzey, sola pozitif)', () => {
  const N = Math.PI / 2, W = Math.PI, E = 0, S = -Math.PI / 2;
  assert.equal(relation(N, W), 'right');      // kuzeye giden için batıya giden araç sağdan (doğudan) gelir
  assert.equal(relation(N, E), 'left');
  assert.equal(relation(N, S), 'opposite');
  assert.equal(relation(N, N + 0.2), 'same');
  assert.equal(turnOf(N, W), 'left');
  assert.equal(turnOf(N, E), 'right');
  assert.equal(turnOf(N, N), 'straight');
  assert.equal(turnOf(N, S), 'uturn');
  assert.ok(Math.abs(angleDiff(Math.PI - 0.1, -Math.PI + 0.1) - 11.459) < 0.01);
});

test('sınıflandırma: geniş kavşak sinyalli (SUMO tahmini), dar yollar sağdan gelen, farklı sınıf ana-tali', () => {
  const big = classifyJunctions(cross({ highway: 'primary', lanes: '4' }, { highway: 'secondary', lanes: '2' }), { tlsGuess: true });
  assert.equal(big.counts.signal, 1);
  const ctl = big.controls.find((c) => c.type === 'signal');
  assert.equal(ctl.source, 'guess');
  assert.equal(ctl.phases.length, 2);
  // Karşılıklı yaklaşımlar aynı fazda; ana yol fazının yeşili daha uzun (2 şerit / 1 şerit)
  for (const p of ctl.phases) assert.equal(p.approaches.length, 2);
  assert.ok(ctl.phases[0].green > ctl.phases[1].green);
  assert.ok(Math.abs(ctl.cycle - JUNCTION_DEFAULTS.cycle) < 1e-9);

  const small = classifyJunctions(cross({}, {}));
  assert.deepEqual([small.counts.signal, small.counts.equal, small.counts.priority], [0, 1, 0]);
  const pr = classifyJunctions(tee({ highway: 'primary', lanes: '2' }, {})); // yön başına 1 şerit: eşik altında
  assert.equal(pr.counts.priority, 1);
  const p = pr.controls[0];
  assert.equal(p.approaches.find((a) => a.highway === 'residential').yields, true);
  assert.ok(p.approaches.filter((a) => a.highway === 'primary').every((a) => !a.yields));
});

test('sınıflandırma: ana arter (trunk) kavşağı, servis yolları ve OSM ışığı', () => {
  const trunk = classifyJunctions(cross({ highway: 'trunk', lanes: '6' }, { highway: 'primary', lanes: '4' }), { tlsGuess: true });
  assert.equal(trunk.counts.signal, 0); // katlı kavşak varsayımı: tahmin edilmez
  const service = classifyJunctions(cross({ highway: 'service', lanes: '6' }, { highway: 'service', lanes: '6' }), { tlsGuess: true });
  assert.equal(service.counts.signal, 0);
  // Yalnız konut sokakları: şerit toplamı eşiği aşsa da (6 × 50 = 300 km/sa) ışıksız
  const residential = classifyJunctions(cross({ lanes: '4' }, { lanes: '2' }), { tlsGuess: true });
  assert.equal(residential.counts.signal, 0);
  assert.equal(classifyJunctions(cross({ lanes: '4' }, { highway: 'tertiary', lanes: '2' }), { tlsGuess: true }).counts.signal, 1);
  // Varsayılan: OSM'de ışık yoksa geniş kavşak da sinyalsiz (uydurma ışık yok)
  assert.equal(classifyJunctions(cross({ highway: 'primary', lanes: '4' }, { highway: 'secondary', lanes: '2' })).counts.signal, 0);
  // Işık kavşaktan 12 m önce (dur çizgisi), tahmin kapalıyken bile sinyal sayılır
  const roads = [road('w', [[-200, 0], [-12, 0], [0, 0]], {}, [1, 50, 0]), road('e', [[0, 0], [200, 0]], {}, [0, 2]),
    road('s', [[0, -200], [0, 0]], {}, [3, 0]), road('n', [[0, 0], [0, 200]], {}, [0, 4])];
  roads[0].properties.signal_nodes = [50];
  const osm = classifyJunctions(buildRoadGraph(roads, { boundary: RING(200) }), { tlsGuess: false });
  assert.equal(osm.counts.signal, 1);
  assert.equal(osm.counts.signalOsm, 1);
});

test('bölünmüş yolların kesişimi tek sinyal grubu: iç kenarda ışık yok', () => {
  // İki çift-şeritli (tek yönlü iki taşıt yolu) yolun kesişimi: 4 düğüm, 10 m arayla
  const one = (id, pts, nodes) => road(id, pts, { highway: 'primary', oneway: 'yes', lanes: '2' }, nodes);
  const g = buildRoadGraph([
    one('eb', [[-200, -5], [-5, -5], [5, -5], [200, -5]], [1, 10, 11, 2]), one('wb', [[200, 5], [5, 5], [-5, 5], [-200, 5]], [3, 12, 13, 4]),
    one('nb', [[5, -200], [5, -5], [5, 5], [5, 200]], [5, 11, 12, 6]), one('sb', [[-5, 200], [-5, 5], [-5, -5], [-5, -200]], [7, 13, 10, 8]),
  ], { boundary: RING(200) });
  const jx = classifyJunctions(g, { tlsGuess: true });
  assert.equal(jx.counts.signal, 1);
  const ctl = jx.controls[0];
  assert.equal(ctl.nodes.size, 4);
  assert.equal(ctl.approaches.length, 4);
  const internal = jx.edgeControl.filter((x) => x === 'internal').length;
  assert.equal(internal, 4);
});

test('sinyal durumu: her an en fazla bir faz yeşil/sarı; sarı ve tüm-kırmızı süreleri doğru', () => {
  const g = cross({ highway: 'primary', lanes: '4' }, { highway: 'secondary', lanes: '2' });
  const ctl = classifyJunctions(g, { tlsGuess: true }).controls[0];
  let greenS = 0, yellowS = 0;
  for (let t = 0; t < ctl.cycle; t += 0.1) {
    const states = ctl.approaches.map((_, k) => signalState(ctl, k, t));
    const active = new Set(ctl.approaches.map((a, k) => (states[k] !== 'R' ? a.phase : null)).filter((x) => x !== null));
    assert.ok(active.size <= 1, `t=${t}`);
    for (const p of ctl.phases) { const st = signalState(ctl, p.approaches[0], t); assert.ok(p.approaches.every((k) => signalState(ctl, k, t) === st)); }
    if (states[ctl.phases[0].approaches[0]] === 'G') greenS += 0.1;
    if (states[ctl.phases[0].approaches[0]] === 'Y') yellowS += 0.1;
  }
  assert.ok(Math.abs(greenS - ctl.phases[0].green) < 0.25);
  assert.ok(Math.abs(yellowS - JUNCTION_DEFAULTS.yellow) < 0.25);
});

// Motor geçişlerini kayda alır: her geçişte yaklaşım, sinyal durumu ve o andaki çakışan yaklaşan araçlar
function recordCrossings(sim) {
  const log = [], orig = sim._afterCross.bind(sim);
  sim._afterCross = (veh, edge, lane, idx, now) => {
    const ec = sim.jx.edgeControl[edge.index];
    if (ec && ec !== 'internal') {
      const { control: ctl, approach } = ec;
      const entry = { veh: veh.id, v: veh.v, t: now, ctl, approach, state: ctl.type === 'signal' ? signalState(ctl, approach, now) : null, others: [],
        accepted: veh.acceptCtl === ctl.id && veh.acceptUntil > now };
      // Diğer yaklaşımlarda kavşağa yaklaşan, çizgide beklemeyen araçların varış süreleri
      ctl.approaches.forEach((B, b) => {
        if (b === approach) return;
        const e = sim.graph.edges[B.edge];
        for (const q of sim.queues[B.edge]) { const y = q[0]; if (!y) continue;
          const dist = e.length - y.pos; if (y.v < 0.5 && dist < 3) continue;
          entry.others.push({ b, tArr: dist / Math.max(y.v, 0.1), ends: y.routeIdx + 1 >= y.route.length }); }
      });
      log.push(entry);
    }
    orig(veh, edge, lane, idx, now);
  };
  return log;
}

test('sinyal: kırmızıda geçiş yok, sarıda yalnız duramayacak hızdaki araç geçer; değişmezler korunur', () => {
  const g = cross({ highway: 'primary', lanes: '4' }, { highway: 'secondary', lanes: '2' });
  for (const seed of SEEDS.slice(0, 3)) {
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.0, seed, warmup: 30, measure: 300 });
    const log = recordCrossings(sim);
    while (!sim.finished) { sim.step(); if (sim.tick % 10 === 0) checkInvariants(sim, `sinyal ${seed}`); }
    assert.ok(log.length > 100, `geçiş ${log.length}`);
    for (const c of log) {
      assert.notEqual(c.state, 'R', `araç ${c.veh} kırmızıda geçti (t=${c.t})`);
      if (c.state === 'Y') assert.ok(c.v > 3, `araç ${c.veh} sarıda duruştan kalktı`);
    }
    const s = sim.summary();
    assert.equal(s.gridlock, false);
    assert.ok(s.hardStops <= 2, `ani durma ${s.hardStops}`);
    assert.ok(s.stoppedShare > 0.05, 'kırmızıda bekleyen araç olmalı');
  }
});

test('öncelik: tali yoldan çıkan araç, ana yolda kritik boşluktan yakın araç varken kavşağa girmez', () => {
  const g = tee({ highway: 'primary', lanes: '2' }, {});
  const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 0.3, seed: SEEDS[1], warmup: 30, measure: 1500 });
  const jx = sim.jx, minor = approachFrom(g, jx, 's');
  const log = recordCrossings(sim);
  sim.run();
  const minorCrossings = log.filter((c) => c.approach === minor);
  assert.ok(minorCrossings.length > 20, `tali geçiş ${minorCrossings.length}`);
  let held = 0;
  for (const c of minorCrossings) {
    // Boşluğu kabul etmiş (taahhütlü) ya da çizgiye hızla gelmiş araç için güvenlik sınırı committedGap,
    // diğerleri için kritik boşluk
    const committed = c.v > 3 || c.accepted;
    if (c.accepted) held++;
    const gap = committed ? JUNCTION_DEFAULTS.committedGap : JUNCTION_DEFAULTS.criticalGap;
    for (const o of c.others) if (!o.ends) assert.ok(o.tArr >= gap - 0.11, `araç ${c.veh}: ana yolda ${o.tArr.toFixed(2)} sn'de araç vardı (taahhüt ${committed})`);
  }
  assert.ok(held > 0, 'boşluk kabulü kullanılmalı');
});

test('öncelik: tali yoldan çıkan yolculuklar belirgin gecikir; ana yol akışı neredeyse etkilenmez', () => {
  const g = tee({ highway: 'primary', lanes: '2' }, {});
  const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 0.3, seed: SEEDS[2], warmup: 30, measure: 1500 });
  const minorOrigin = g.edges.find((e) => e.wayId === 's' && e.to === centre(g)).from;
  const delay = { major: [], minor: [] };
  const orig = sim._complete.bind(sim);
  sim._complete = (veh, now) => { (veh.origin === minorOrigin ? delay.minor : delay.major).push((now - veh.entered) / veh.freeFlow); orig(veh, now); };
  sim.run();
  const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(a.length, 1);
  assert.ok(delay.minor.length > 20 && delay.major.length > 100);
  assert.ok(mean(delay.major) < 1.25, `ana yol gecikme oranı ${mean(delay.major).toFixed(2)}`);
  assert.ok(mean(delay.minor) > mean(delay.major) + 0.1, `tali ${mean(delay.minor).toFixed(2)}, ana ${mean(delay.major).toFixed(2)}`);
});

test('eş sınıf (sağdan gelen): yoğun dört kollu kavşakta kilitlenme yok, tüm kollar boşalır', () => {
  const g = cross({}, {});
  for (const seed of SEEDS.slice(0, 3)) {
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.2, seed, warmup: 30, measure: 400 });
    const log = recordCrossings(sim);
    while (!sim.finished) { sim.step(); if (sim.tick % 10 === 0) checkInvariants(sim, `eş sınıf ${seed}`); }
    const s = sim.summary();
    assert.equal(s.gridlock, false);
    const perApproach = new Map(); for (const c of log) perApproach.set(c.approach, (perApproach.get(c.approach) ?? 0) + 1);
    assert.equal(perApproach.size, 4);
    for (const [, n] of perApproach) assert.ok(n > 20, `kol başına geçiş ${[...perApproach.values()]}`);
  }
});

test('sola dönüş karşıdan gelene yol verir (sinyalde yeşilde ve sinyalsizde)', () => {
  for (const [ew, ns] of [[{ highway: 'primary', lanes: '4' }, { highway: 'secondary', lanes: '2' }], [{}, {}]]) {
    const g = cross(ew, ns);
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { seed: SEEDS[0] });
    const ctl = sim.jx.controls[0], west = approachFrom(g, sim.jx, 'w'), east = approachFrom(g, sim.jx, 'e');
    const north = g.edges.findIndex((e) => e.wayId === 'n' && e.from === centre(g));
    const south = g.edges.findIndex((e) => e.wayId === 's' && e.to !== centre(g));
    const westOut = g.edges.findIndex((e) => e.wayId === 'w' && e.from === centre(g));
    const left = { exit: north, turn: 'left' }, straight = { exit: westOut, turn: 'straight' };
    assert.equal(sim._yieldsTo(ctl, west, left, east, straight), true, `${ctl.type}: sola dönen yol vermeli`);
    assert.equal(sim._yieldsTo(ctl, east, straight, west, left), false, `${ctl.type}: düz giden yol vermemeli`);
    assert.equal(sim._yieldsTo(ctl, west, left, east, { exit: south, turn: 'left' }), false, 'karşılıklı sola dönüşler çakışmaz');
  }
});

test('kurallı ve basit model aynı talebi görür; her ikisi de belirlenimci', () => {
  const g = cross({ highway: 'primary', lanes: '4' }, {});
  const run = (junctionControl) => new Simulation(g, new Float64Array(g.nodes.length), { rate: 0.8, seed: SEEDS[3], warmup: 30, measure: 200, junctionControl }).run();
  const a = run('rules'), b = run('simple');
  assert.equal(a.arrivals, b.arrivals);
  assert.deepEqual(a, run('rules'));
  assert.equal(a.junctionControl, 'rules');
  assert.equal(b.junctionControl, 'simple');
});
