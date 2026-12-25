// Gerçekçilik denetimi: OSM bölgelerinde gelişmiş profille canlı simülasyonu çalıştırır ve araç davranışındaki
// hataları sayar. Model sonuçlarına dokunmaz; yalnız okur.
//   node scripts/realism-audit.mjs bolge1.geojson bolge2.geojson ... [--seconds 600] [--density medium] [--json out.json]
// Sayılanlar
//  - uturn:        yolun ortasında ya da kavşakta geri dönüş (çıkmaz sokak sonu hariç)
//  - restricted:   OSM dönüş yasağı (no_* / only_*) çiğnenerek yapılan hareket
//  - motorway:     otoyoldan bağlantı yolu dışına çıkış veya bağlantı yolu dışından otoyola giriş
//  - sharp:        geri dönüş sayılmayan ama 135°'den keskin dönüş (geometri hatası belirtisi)
//  - teleport:     çizilen konumun bir adımda hızın izin verdiğinden 3 m'den fazla sıçraması
//  - flip:         araç hareket ederken gövde yönünün bir adımda 60°'den fazla dönmesi
//  - hardStops:    çizgide anında durdurulma (motor sayacı)
//  - stuck:        120 sn'den uzun hiç kımıldamayan araç (kilit belirtisi)
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';
import { nodeWeights } from '../src/simulation/demand.js';
import { Simulation, DENSITIES } from '../src/simulation/engine.js';
import { turnOf, angleDiff, endHeading, startHeading } from '../src/simulation/junctions.js';
import { movementRules } from '../src/simulation/turnRules.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const files = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const SECONDS = Number(opt('seconds', 600)), density = opt('density', 'medium'), seed = Number(opt('seed', 202601));

export function auditRegion(features, { seconds = SECONDS, rate = DENSITIES[density] ?? Number(density), seedValue = seed } = {}) {
  const roads = features.filter((f) => f.properties?.type === 'road');
  const buildings = features.filter((f) => f.properties?.type === 'building');
  const graph = buildRoadGraph(roads, graphOptions({ profile: 'advanced' }));
  const demand = nodeWeights(graph, buildings, { floorsMode: 'median' });
  const sim = new Simulation(graph, demand.weights, { rate, seed: seedValue, warmup: 60, measure: Math.max(60, seconds - 60) });
  const rules = movementRules(graph);
  const inH = Float64Array.from(graph.edges, endHeading), outH = Float64Array.from(graph.edges, startHeading);
  const deadEnd = graph.nodes.map((_, i) => new Set([...graph.out[i].map((e) => graph.edges[e].to), ...graph.inc[i].map((e) => graph.edges[e].from)]).size <= 1);
  const c = { moves: 0, uturn: 0, restricted: 0, motorway: 0, sharp: 0, teleport: 0, flip: 0, stuck: 0, examples: [] };
  const last = new Map(), still = new Map();
  const note = (kind, a, b) => { c[kind]++; if (c.examples.length < 12) c.examples.push({ kind, from: graph.edges[a].name ?? graph.edges[a].highway, to: graph.edges[b].name ?? graph.edges[b].highway, at: [+graph.nodes[graph.edges[a].to].lat.toFixed(5), +graph.nodes[graph.edges[a].to].lon.toFixed(5)] }); };
  while (!sim.finished) {
    sim.step();
    const pos = sim.positions(), ids = sim.vehicleIds();
    const seen = new Set();
    let i = 0;
    for (let ei = 0; ei < sim.queues.length; ei++) for (const q of sim.queues[ei]) for (const veh of q) {
      const x = pos.data[i * 4], y = pos.data[i * 4 + 1], h = pos.data[i * 4 + 2]; i++;
      seen.add(veh.id);
      const p = last.get(veh.id);
      if (p) {
        if (p.edge !== ei) { // kenar değişimi = hareket
          c.moves++;
          const t = turnOf(inH[p.edge], outH[ei]);
          if (t === 'uturn' && !deadEnd[graph.edges[p.edge].to]) note('uturn', p.edge, ei);
          else if (t !== 'uturn' && Math.abs(angleDiff(inH[p.edge], outH[ei])) > 135) note('sharp', p.edge, ei);
          const why = rules.forbidden(p.edge, ei);
          if (why === 'restriction') note('restricted', p.edge, ei);
          if (why === 'motorway') note('motorway', p.edge, ei);
        }
        const step = Math.hypot(x - p.x, y - p.y), allowed = Math.max(p.v, veh.v) * sim.dt + 3;
        if (step > allowed) c.teleport++;
        if (veh.v > 1 && p.v > 1 && Math.abs(angleDiff(p.h, h)) > 60) c.flip++;
      }
      last.set(veh.id, { x, y, h, v: veh.v, edge: ei });
      const s = still.get(veh.id) ?? { t: 0, counted: false };
      s.t = veh.v < 0.05 ? s.t + sim.dt : 0;
      if (s.t > 120 && !s.counted) { s.counted = true; c.stuck++; }
      still.set(veh.id, s);
    }
    for (const id of last.keys()) if (!seen.has(id)) { last.delete(id); still.delete(id); }
    void ids;
  }
  const sum = sim.summary();
  return { graph: { nodes: graph.nodes.length, edges: graph.edges.length, gateways: graph.report.entryGateways, restrictions: rules.count },
    moves: c.moves, uturn: c.uturn, restricted: c.restricted, motorway: c.motorway, sharp: c.sharp, teleport: c.teleport, flip: c.flip,
    hardStops: sum.hardStops, stuck: c.stuck, completion: sum.completionRate, meanSpeedKmh: sum.meanSpeedKmh, delay: sum.meanDelayRatio,
    unroutable: sum.unroutable, arrivals: sum.arrivals, gridlock: sum.gridlock, examples: c.examples };
}

if (files.length) {
  const out = {};
  const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(0)}%`);
  console.log('bölge                 düğüm  hareket  Udön  yasak  otoyol  keskin  ışınl  savrul  aniDur  kilit  tamam  hız  gecikme');
  for (const f of files) {
    const name = basename(f).replace(/\.geojson$/, '');
    const r = auditRegion(JSON.parse(readFileSync(f, 'utf8')).features);
    out[name] = r;
    console.log(`${name.padEnd(20)} ${String(r.graph.nodes).padStart(6)} ${String(r.moves).padStart(8)} ${String(r.uturn).padStart(5)} ${String(r.restricted).padStart(6)} ${String(r.motorway).padStart(7)} ${String(r.sharp).padStart(7)} ${String(r.teleport).padStart(6)} ${String(r.flip).padStart(7)} ${String(r.hardStops).padStart(7)} ${String(r.stuck).padStart(6)} ${pct(r.completion).padStart(6)} ${r.meanSpeedKmh?.toFixed(0).padStart(4)} ${r.delay?.toFixed(2).padStart(7)}`);
  }
  if (opt('json')) writeFileSync(opt('json'), JSON.stringify(out, null, 2));
}
