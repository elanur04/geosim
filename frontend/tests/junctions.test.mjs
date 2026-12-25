// Kavşak denetimi: sınıflandırma, sinyal programı ve kuralların motorda uygulanması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { Simulation, SIGNAL_LEAD_M } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';
import { classifyJunctions, signalState, relation, turnOf, angleDiff, cycleFor, JUNCTION_DEFAULTS } from '../src/simulation/junctions.js';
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
  const ctl = classifyJunctions(g, { tlsGuess: true, signalMode: 'fixed' }).controls[0];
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

test('uyarlamalı (actuated) sinyal: kırmızıda geçiş yok, erken boşalmada faz değiştirir ve değişmezleri korur', () => {
  const g = cross({ highway: 'primary', lanes: '4', signal_nodes: [0] }, { highway: 'secondary', lanes: '2' });
  for (const seed of SEEDS.slice(0, 2)) {
    const sim = new Simulation(g, new Float64Array(g.nodes.length), {
      rate: 1.0, seed, warmup: 30, measure: 300, signalMode: 'actuated', minGreen: 8, maxGreen: 30, gapOut: 3.0,
    });
    const log = recordCrossings(sim);
    const phasesSeen = new Set();
    while (!sim.finished) {
      sim.step();
      phasesSeen.add(sim.jx.controls[0].dyn.phase);
      if (sim.tick % 10 === 0) checkInvariants(sim, `actuated ${seed}`);
    }
    assert.ok(log.length > 80, `geçiş ${log.length}`);
    assert.equal(phasesSeen.size, 2, 'uyarlamalı sinyal her iki faza da geçmeli');
    for (const c of log) {
      assert.notEqual(c.state, 'R', `araç ${c.veh} kırmızıda geçti (t=${c.t})`);
      if (c.state === 'Y') assert.ok(c.v > 3, `araç ${c.veh} sarıda duruştan kalktı`);
    }
    const s = sim.summary();
    assert.equal(s.gridlock, false);
    assert.ok(s.hardStops <= 3, `ani durma ${s.hardStops}`);
  }
});

test('yeşil dalga (greenWave): ardışık sinyalli kavşaklar yol süresi kadar ofsetlenir', () => {
  // 0 m ve 300 m konumlarında iki ışıklı kavşak, hız 10 m/sn → travelS = 30 sn
  const g = buildRoadGraph([
    road('a0', [[-200, 0], [0, 0]], { highway: 'primary', lanes: '4', maxspeed: '36', signal_nodes: [10] }, [1, 10]),
    road('a1', [[0, 0], [300, 0]], { highway: 'primary', lanes: '4', maxspeed: '36', signal_nodes: [10, 20] }, [10, 20]),
    road('a2', [[300, 0], [500, 0]], { highway: 'primary', lanes: '4', maxspeed: '36', signal_nodes: [20] }, [20, 2]),
    road('c1s', [[0, -150], [0, 0]], { highway: 'secondary', lanes: '2' }, [3, 10]),
    road('c1n', [[0, 0], [0, 150]], { highway: 'secondary', lanes: '2' }, [10, 4]),
    road('c2s', [[300, -150], [300, 0]], { highway: 'secondary', lanes: '2' }, [5, 20]),
    road('c2n', [[300, 0], [300, 150]], { highway: 'secondary', lanes: '2' }, [20, 6]),
  ], { boundary: RING(500), speedMode: 'osm' });
  const jx = classifyJunctions(g, { signalMode: 'greenWave', cycle: 90 });
  const sigs = jx.controls.filter((c) => c.type === 'signal');
  assert.equal(sigs.length, 2);
  // İki kavşağın faz 0 açılış farkı ~30 sn olmalı (t_v = t_u + 30)
  const openTime = (ctl) => (((-ctl.offset) % ctl.cycle) + ctl.cycle) % ctl.cycle;
  const diff = (((openTime(sigs[1]) - openTime(sigs[0])) % 90) + 90) % 90;
  assert.ok(Math.abs(diff - 30) < 0.5 || Math.abs(diff - 60) < 0.5, `ofset farkı ${diff}`);
});

test('korunmalı sola dönüş (protectedLeft) ve manuel kavşak geçersiz kılma (signalOverrides)', () => {
  // Her iki ana yönde yön başına 2 şerit (lanes=4) → korunmalı sola dönüş fazı üretilmeli
  const g = cross({ highway: 'primary', lanes: '4', signal_nodes: [0] }, { highway: 'secondary', lanes: '4' });
  const jxProt = classifyJunctions(g, { protectedLeft: true, signalMode: 'fixed' });
  const ctl = jxProt.controls.find((c) => c.type === 'signal');
  assert.equal(ctl.phases.length, 4);
  assert.equal(ctl.phases[0].moves, 'left');
  assert.equal(ctl.phases[1].moves, 'through');
  const a0 = ctl.phases[0].approaches[0];
  // Faz 0 yeşilken sola dönüş G, düz gidiş R olmalı
  const tPhase0 = (((0.5 - ctl.offset) % ctl.cycle) + ctl.cycle) % ctl.cycle;
  assert.equal(signalState(ctl, a0, tPhase0, 'left'), 'G');
  assert.equal(signalState(ctl, a0, tPhase0, 'straight'), 'R');

  // Küçük eşit kavşağa manuel ışık ekle, OSM ışıklı kavşaktan kaldır
  const small = cross({}, {});
  const jxBase = classifyJunctions(small);
  assert.equal(jxBase.counts.signal, 0);
  const key = jxBase.controls[0].key;
  const jxAdded = classifyJunctions(small, { signalMode: 'fixed', signalOverrides: { [key]: 'signal' } });
  assert.equal(jxAdded.counts.signal, 1);
  assert.equal(jxAdded.counts.signalManual, 1);
  const jxRemoved = classifyJunctions(g, { signalOverrides: { [ctl.key]: 'unsignalized' } });
  assert.equal(jxRemoved.counts.signal, 0);
  const jxDisabled = classifyJunctions(g, { signalPolicy: 'none' });
  assert.equal(jxDisabled.counts.signal, 0);
});

test('sinyal: kırmızı bekleyiş sınırlı; kesişen fazlardan geçişler temizleme süresi kadar ayrık', () => {
  const g = cross({ highway: 'secondary', lanes: '2', signal_nodes: [0] }, { highway: 'secondary', lanes: '2' });
  for (const signalMode of ['fixed', 'actuated']) {
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.0, seed: SEEDS[0], warmup: 30, measure: 600, signalMode });
    const ctl = sim.jx.controls.find((c) => c.type === 'signal');
    assert.ok(ctl.allRed >= JUNCTION_DEFAULTS.allRed && ctl.allRed <= JUNCTION_DEFAULTS.allRedMax, `tüm-kırmızı ${ctl.allRed}`);
    const crossings = [], orig = sim._afterCross.bind(sim);
    sim._afterCross = (veh, edge, lane, idx, now) => {
      const ec = sim.jx.edgeControl[edge.index];
      if (ec && ec !== 'internal') crossings.push({ t: now, a: ec.approach });
      orig(veh, edge, lane, idx, now);
    };
    const run = ctl.approaches.map(() => 0); let maxRed = 0;
    while (!sim.finished) {
      sim.step();
      ctl.approaches.forEach((_, k) => { if (signalState(ctl, k, sim.t) === 'R') { run[k] += sim.dt; maxRed = Math.max(maxRed, run[k]); } else run[k] = 0; });
    }
    assert.ok(maxRed <= 40, `${signalMode}: kırmızı ${maxRed.toFixed(0)} sn`);
    for (let i = 1; i < crossings.length; i++) for (let j = i - 1; j >= 0 && crossings[i].t - crossings[j].t < 2; j--) {
      const rel = relation(ctl.approaches[crossings[i].a].heading, ctl.approaches[crossings[j].a].heading);
      assert.ok(rel !== 'left' && rel !== 'right', `${signalMode}: dik yaklaşımlardan ${(crossings[i].t - crossings[j].t).toFixed(1)} sn arayla geçiş`);
    }
  }
});

// Çizimdeki araç gövdeleri (ön tampon + yön) kavşakta üst üste biniyor mu? Farklı kenarlardaki araç çiftlerinin merkez uzaklığı
function bodyOverlaps(sim) {
  const { count, data } = sim.positions(), L = sim.idm.length, ids = sim.vehicleIds(), off = sim.lateralOffsets(), edgeOf = new Map();
  sim.queues.forEach((qs, ei) => qs.forEach((q) => q.forEach((v) => edgeOf.set(v.id, ei))));
  const c = [];
  for (let i = 0; i < count; i++) { const h = data[i * 4 + 2]; c.push([data[i * 4] - Math.cos(h) * L / 2 + Math.sin(h) * off[i], data[i * 4 + 1] - Math.sin(h) * L / 2 - Math.cos(h) * off[i], ids[i]]); }
  let n = 0;
  for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
    if (edgeOf.get(c[i][2]) === edgeOf.get(c[j][2])) continue;
    if (Math.hypot(c[i][0] - c[j][0], c[i][1] - c[j][1]) < 2.4) n++;
  }
  return n;
}

test('sinyalli kavşak: dönen ve kesişen araçların gövdeleri üst üste binmez', () => {
  const g = cross({ highway: 'secondary', lanes: '2', signal_nodes: [0] }, { highway: 'secondary', lanes: '2' });
  for (const signalMode of ['fixed', 'actuated']) for (const seed of SEEDS.slice(0, 3)) {
    const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.4, seed, warmup: 30, measure: 500, signalMode });
    let overlaps = 0;
    while (!sim.finished) { sim.step(); if (sim.tick % 5 === 0) overlaps += bodyOverlaps(sim); }
    assert.equal(overlaps, 0, `${signalMode}/${seed}: ${overlaps} kare üst üste binme`);
  }
});

test('dönüş sinyali: dur çizgisine 15 m kala dönüş yönüne yanar, uzaktaki ve düz giden araç yanmaz', () => {
  const g = cross({ highway: 'secondary', lanes: '2', signal_nodes: [0] }, { highway: 'secondary', lanes: '2' });
  const sim = new Simulation(g, new Float64Array(g.nodes.length), { rate: 1.2, seed: SEEDS[0], warmup: 30, measure: 400 });
  const seen = { 0: 0, 1: 0, 2: 0 }, wrong = [], early = [];
  let nearChecked = 0;
  while (!sim.finished) {
    sim.step();
    if (sim.tick % 5) continue;
    const b = sim.turnSignals(), ids = sim.vehicleIds();
    for (let i = 0; i < ids.length; i++) seen[b[i]]++;
    for (let ei = 0; ei < sim.queues.length; ei++) sim.queues[ei].forEach((q, l) => q.forEach((v) => {
      const got = b[ids.indexOf(v.id)];
      const { remain, onCurve } = sim._drawProgress(v, ei, l);
      // SIGNAL_LEAD_M'den uzak ve kavşak eğrisinde olmayan araç sinyal vermez
      if (remain > SIGNAL_LEAD_M + 1e-9 && !onCurve) { if (got) early.push([v.id, +remain.toFixed(2), got]); return; }
      if (onCurve || v.routeIdx + 1 >= v.route.length) return;
      const ec = sim.jx.edgeControl[v.edge];
      if (!ec || ec === 'internal') return;
      const t = sim._movement(v.route, v.routeIdx, ec.control, ec.approach)?.turn;
      const want = t === 'left' || t === 'uturn' ? 1 : t === 'right' ? 2 : 0;
      nearChecked++;
      if (want !== got) wrong.push([v.id, t, got]);
    }));
  }
  assert.equal(SIGNAL_LEAD_M, 15);
  assert.ok(seen[1] > 0 && seen[2] > 0 && seen[0] > 0, JSON.stringify(seen));
  assert.ok(nearChecked > 20, `dur çizgisine yakın kontrol edilen araç: ${nearChecked}`);
  assert.equal(early.length, 0, `erken yanan: ${JSON.stringify(early.slice(0, 3))}`);
  assert.equal(wrong.length, 0, JSON.stringify(wrong.slice(0, 3)));
});

test('döngü süresi faz sayısıyla uzar: 2 faz temel döngü, her ek faz +15 sn, üst sınır 120', () => {
  assert.equal(cycleFor(2, 60), 60);
  assert.equal(cycleFor(3, 60), 75);
  assert.equal(cycleFor(4, 60), 90);
  assert.equal(cycleFor(12, 60), 120);
});
