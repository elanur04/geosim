// Kavşak denetimi: sinyalli kavşak, ana/tali yol önceliği ve eş sınıfta sağdan gelen önceliği.
//
// Sınıflandırma (yalnız en az 3 farklı komşusu olan düğümler; yolun bölündüğü ara düğümler denetimsizdir):
//  - Sinyal grubu: birbirine `tlsJoinM` metreden yakın kavşak düğümleri tek denetim olarak ele alınır
//    (bölünmüş yolların kesişimi 2–4 düğüm üretir; SUMO --tls.join). Grup sinyallidir, eğer
//      · OSM'de bir düğümüne `signalJoinM` içinde trafik ışığı varsa (SUMO --tls.guess-signals), ya da
//      · tahmin açıkken (varsayılan kapalı): dışarıdan gelen şeritlerin hızları toplamı ≥ `tlsGuessThresholdKmh`
//        (SUMO --tls.guess.threshold, 250 km/sa), en az 3 yaklaşım var ve otoyol/ana arter (trunk) içermiyor
//        (bunlar katlı kavşaktır; bağlantı kolları birleşme önceliğiyle işler). Servis yolları (site/otopark
//        girişleri) toplam ve yaklaşım sayısına katılmaz; en az bir yaklaşım tertiary ya da üstü olmalı
//        (yalnız mahalle sokaklarının birleştiği kavşak ışıksız). Bu iki koşul bizim varsayımımızdır.
//    Sabit süreli program: karşılıklı/paralel yaklaşımlar aynı fazda; yeşil süreler fazdaki en geniş
//    yaklaşımın şerit sayısıyla orantılı; her fazdan sonra sarı + tüm-kırmızı. Grup içindeki ara kenarlar
//    denetimsizdir (araç grubun girişinde yeşil aldıysa geçer).
//  - Diğer kavşaklar: yaklaşım sınıfları farklıysa 'priority' (ana yol önceliği), eşitse 'equal'
//    (sağdan gelen önceliği). Sola dönen araç karşıdan gelene yol verir (sinyalde yeşilde de).
import { pointAlong } from './geo.js';

export const JUNCTION_DEFAULTS = Object.freeze({
  control: 'rules',          // 'rules' | 'simple' (eski model: düğüm başına şerit kapısı, kural yok)
  tlsGuess: false,           // ışık yalnız OSM'de işaretliyse konur; true: SUMO benzeri tahmin de eklenir
  tlsGuessThresholdKmh: 250,
  signalJoinM: 25,
  tlsJoinM: 20,
  cycle: 90, yellow: 3, allRed: 1, minGreen: 10,
  followUp: 3.0,             // yol veren yaklaşımda şerit başına ardışık geçiş aralığı (HCM ≈ 2,2–3,5 sn)
  criticalGap: 5.0,          // yol veren aracın kabul ettiği en küçük zaman boşluğu (HCM 4,1–7,1 sn)
  committedGap: 1.5,         // çizgiye hızla gelmiş (durması güvenli olmayan) araç için yeterli boşluk
  conflictClear: 2.0,        // kesişen akıştan araç geçtikten sonra kavşak alanının dolu sayıldığı süre
});

const HEADING_PROBE_M = 10, FEEDER_M = 150;
const MINOR_FOR_GUESS = new Set(['service', 'living_street', 'track']);
const MIN_SIGNAL_RANK = 3; // roadGraph CLASS_RANK: tertiary = 3
const deg = (r) => r * 180 / Math.PI;
// (-180, 180] aralığına indirgenmiş açı farkı (derece)
export function angleDiff(a, b) { let d = deg(b - a) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; }

// Kenarın düğüme girerken (sonundaki) ve düğümden çıkarken (başındaki) yönü
export function endHeading(e) {
  const p = pointAlong(e.pts, e.cum, Math.max(0, e.length - HEADING_PROBE_M)), q = e.pts[e.pts.length - 1];
  const dx = q[0] - p.x, dy = q[1] - p.y;
  return dx || dy ? Math.atan2(dy, dx) : p.heading;
}
export function startHeading(e) {
  const p = e.pts[0], q = pointAlong(e.pts, e.cum, Math.min(e.length, HEADING_PROBE_M));
  const dx = q.x - p[0], dy = q.y - p[1];
  return dx || dy ? Math.atan2(dy, dx) : q.heading;
}

// İki yaklaşım arası ilişki: b'nin a'ya göre konumu (sağdan, soldan, karşıdan, aynı yönden)
export function relation(headingA, headingB) {
  const d = angleDiff(headingA, headingB);
  if (Math.abs(d) < 45) return 'same';
  if (Math.abs(d) > 135) return 'opposite';
  return d > 0 ? 'right' : 'left';
}

// Dönüş yönü: gelen yönden giden yöne açı (sola pozitif)
export function turnOf(inHeading, outHeading) {
  const d = angleDiff(inHeading, outHeading);
  if (Math.abs(d) > 150) return 'uturn';
  if (d > 30) return 'left';
  if (d < -30) return 'right';
  return 'straight';
}

function neighbourCount(graph, i) {
  return new Set([...graph.out[i].map((ei) => graph.edges[ei].to), ...graph.inc[i].map((ei) => graph.edges[ei].from)]).size;
}

function hash01(n) {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Fazlar: en öncelikli (sınıf, şerit) yaklaşım + onunla aynı yönde/karşılıklı olanlar bir faz; kalanlar için tekrar.
function buildPhases(approaches) {
  const left = approaches.map((_, i) => i), phases = [];
  while (left.length) {
    left.sort((a, b) => (approaches[b].rank - approaches[a].rank) || (approaches[b].lanes - approaches[a].lanes) || (a - b));
    const lead = left.shift(), members = [lead];
    for (let k = left.length - 1; k >= 0; k--) {
      const rel = relation(approaches[lead].heading, approaches[left[k]].heading);
      if (rel === 'same' || rel === 'opposite') members.push(left.splice(k, 1)[0]);
    }
    phases.push({ approaches: members.sort((a, b) => a - b) });
  }
  return phases;
}

function signalProgram(phases, approaches, opts, seed) {
  const { cycle, yellow, allRed, minGreen } = opts;
  const lost = phases.length * (yellow + allRed);
  const weights = phases.map((p) => Math.max(...p.approaches.map((i) => approaches[i].lanes)));
  const total = weights.reduce((a, b) => a + b, 0);
  const avail = Math.max(phases.length * minGreen, cycle - lost);
  let t = 0;
  for (let k = 0; k < phases.length; k++) {
    const p = phases[k];
    p.green = Math.max(minGreen, avail * weights[k] / total);
    p.start = t; t += p.green + yellow + allRed;
  }
  return { cycle: t, offset: hash01(seed) * t };
}

// Grafın tüm kavşaklarını sınıflandırır. Dönen yapı:
//   nodes[i]  : null (denetimsiz ara düğüm) | { type: 'signal'|'priority'|'equal', id }
//   controls  : denetim listesi; her biri { type, nodes:Set, approaches:[{edge, heading, rank, lanes, phase}],
//               approachOf: Map(kenar → indeks), phases?, cycle?, offset?, source? }
//   edgeControl[ei]: kenar sonu bir denetimin yaklaşımıysa { control, approach }; grup içi ara kenarsa 'internal'
export function classifyJunctions(graph, options = {}) {
  const opts = { ...JUNCTION_DEFAULTS, ...options };
  const n = graph.nodes.length, isJunction = new Uint8Array(n);
  for (let i = 0; i < n; i++) isJunction[i] = neighbourCount(graph, i) >= 3 ? 1 : 0;

  // 1) Yakın kavşak düğümlerini kümele (union-find)
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const e of graph.edges) {
    if (isJunction[e.from] && isJunction[e.to] && e.length <= opts.tlsJoinM) parent[find(e.from)] = find(e.to);
  }
  const clusters = new Map();
  for (let i = 0; i < n; i++) if (isJunction[i]) { const r = find(i); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(i); }

  const controls = [], nodeCtl = new Array(n).fill(null), edgeControl = new Array(graph.edges.length).fill(null);
  const heavy = (hw) => hw === 'motorway' || hw === 'trunk';
  const makeApproaches = (members) => {
    const set = new Set(members), list = [];
    for (const i of members) for (const ei of graph.inc[i]) {
      const e = graph.edges[ei];
      if (set.has(e.from)) continue;
      list.push({ edge: ei, node: i, heading: endHeading(e), rank: e.rank, lanes: e.lanes | 0 || 1, speed: e.speed, highway: e.highway });
    }
    return { set, list };
  };

  for (const members of clusters.values()) {
    const { set, list } = makeApproaches(members);
    const touchesHeavy = members.some((i) => [...graph.inc[i], ...graph.out[i]].some((ei) => heavy(graph.edges[ei].highway)));
    const osmSignal = members.some((i) => graph.nodes[i].signalDistM != null && graph.nodes[i].signalDistM <= opts.signalJoinM);
    // Servis yolları (site/otopark girişi) tahminde sayılmaz: bir ana yola açılan girişler ışık gerektirmez
    const counted = list.filter((a) => !MINOR_FOR_GUESS.has(a.highway));
    const laneSpeedKmh = counted.reduce((s, a) => s + a.lanes * a.speed * 3.6, 0);
    // En az bir yaklaşım ilçe yolu (tertiary) ya da üstü olmalı: yalnız mahalle sokaklarının birleştiği kavşak
    // (ör. 5 kollu konut kavşağı eşiği şerit sayısıyla aşsa da) ışıksız sayılır
    const arterial = counted.some((a) => a.rank >= MIN_SIGNAL_RANK);
    const guessed = opts.tlsGuess && !touchesHeavy && arterial && counted.length >= 3 && laneSpeedKmh >= opts.tlsGuessThresholdKmh;
    const phases = osmSignal || guessed ? buildPhases(list) : null;
    if (phases && phases.length >= 2) {
      const ctl = { type: 'signal', source: osmSignal ? 'osm' : 'guess', nodes: set, approaches: list, approachOf: new Map(), phases,
        yellow: opts.yellow, allRed: opts.allRed, id: controls.length };
      phases.forEach((p, k) => p.approaches.forEach((a) => { list[a].phase = k; }));
      Object.assign(ctl, signalProgram(phases, list, opts, members[0] * 7919 + graph.nodes.length));
      list.forEach((a, k) => { ctl.approachOf.set(a.edge, k); edgeControl[a.edge] = { control: ctl, approach: k }; });
      for (const i of members) {
        nodeCtl[i] = ctl;
        for (const ei of graph.inc[i]) if (set.has(graph.edges[ei].from)) edgeControl[ei] = 'internal';
      }
      controls.push(ctl);
      continue;
    }
    // Sinyalsiz: her kavşak düğümü kendi önceliğiyle
    for (const i of members) {
      const { list: own } = makeApproaches([i]);
      const ranks = new Set(own.map((a) => a.rank));
      const ctl = { type: ranks.size > 1 ? 'priority' : 'equal', nodes: new Set([i]), approaches: own, approachOf: new Map(),
        blockedUntil: new Float64Array(own.length), id: controls.length };
      own.forEach((a, k) => { ctl.approachOf.set(a.edge, k); edgeControl[a.edge] = { control: ctl, approach: k }; });
      nodeCtl[i] = ctl;
      controls.push(ctl);
    }
  }
  // Besleyiciler: yaklaşan aracı yalnız son kenarda değil, denetimsiz ara düğümler boyunca geriye
  // FEEDER_M metreye kadar ara (kısa kenarlarda hızlı araç bir önceki kenarda olabilir).
  // extra: kenarın sonundan kavşağa kalan ek mesafe.
  // yields: yaklaşım, kesişen bir akışa genel olarak yol veriyor mu (tali yol / sağındaki eş sınıf yol).
  for (const ctl of controls) {
    for (const a of ctl.approaches) {
      a.feeders = [{ edge: a.edge, extra: 0 }];
      let cur = a.edge, extra = graph.edges[a.edge].length;
      while (extra < FEEDER_M) {
        const e = graph.edges[cur], node = e.from;
        if (isJunction[node]) break;
        const preds = graph.inc[node].filter((ei) => graph.edges[ei].from !== e.to);
        if (preds.length !== 1 || preds[0] === a.edge) break;
        a.feeders.push({ edge: preds[0], extra });
        extra += graph.edges[preds[0]].length; cur = preds[0];
      }
      a.yields = ctl.type !== 'signal' && ctl.approaches.some((b) => {
        if (b === a) return false;
        const rel = relation(a.heading, b.heading);
        return (rel === 'left' || rel === 'right') && (b.rank > a.rank || (b.rank === a.rank && rel === 'right'));
      });
    }
  }
  const counts = { signal: 0, signalOsm: 0, priority: 0, equal: 0 };
  for (const c of controls) { counts[c.type]++; if (c.type === 'signal' && c.source === 'osm') counts.signalOsm++; }
  return { nodes: nodeCtl, controls, edgeControl, counts, options: opts };
}

// Sinyal durumu: 'G' yeşil, 'Y' sarı, 'R' kırmızı (tüm-kırmızı dahil)
export function signalState(ctl, approach, t) {
  const p = ctl.phases[ctl.approaches[approach].phase];
  const local = (((t + ctl.offset - p.start) % ctl.cycle) + ctl.cycle) % ctl.cycle;
  if (local < p.green) return 'G';
  if (local < p.green + ctl.yellow) return 'Y';
  return 'R';
}
