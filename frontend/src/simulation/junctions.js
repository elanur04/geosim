// Kavşak denetimi: sinyalli kavşak, ana/tali yol önceliği ve eş sınıfta sağdan gelen önceliği.
//
// Sınıflandırma (yalnız en az 3 farklı komşusu olan düğümler; yolun bölündüğü ara düğümler denetimsizdir):
//  - Sinyal grubu: birbirine `tlsJoinM` metreden yakın kavşak düğümleri tek denetim olarak ele alınır
//    (bölünmüş yolların kesişimi 2–4 düğüm üretir; SUMO --tls.join). Grup sinyallidir, eğer
//      · OSM'de bir düğümüne `signalJoinM` içinde trafik ışığı varsa (SUMO --tls.guess-signals), ya da
//      · tahmin açıkken (`signalPolicy: 'guess'` veya `tlsGuess: true`): dışarıdan gelen şeritlerin hızları
//        toplamı ≥ `tlsGuessThresholdKmh` (SUMO --tls.guess.threshold, 250 km/sa), en az 3 yaklaşım var ve
//        otoyol/ana arter (trunk) içermiyor (katlı kavşak). Servis yolları sayılmaz; en az bir yaklaşım
//        tertiary ya da üstü olmalı.
//      · ya da kullanıcı haritadan manuel olarak ışık eklediyse (`signalOverrides`).
//  - Sinyal kontrol modları (`signalMode`):
//      · 'fixed': sabit süreli döngü (şerit sayısına orantılı yeşil + sarı + tüm-kırmızı)
//      · 'actuated': uyarlamalı / gecikme-boşluk tabanlı (SUMO delay_based + gap-out: minGreen–maxGreen)
//      · 'greenWave': ana koridor boyunca ardışık kavşaklarda mesafe/hız ofsetli yeşil dalga
//  - Diğer kavşaklar: yaklaşım sınıfları farklıysa 'priority' (ana yol önceliği), eşitse 'equal'
//    (sağdan gelen önceliği). Sola dönen araç karşıdan gelene yol verir (korunmalı sol fazı hariç).
import { pointAlong } from './geo.js';

export const JUNCTION_DEFAULTS = Object.freeze({
  control: 'rules',          // 'rules' | 'simple' (eski model: düğüm başına şerit kapısı, kural yok)
  signalPolicy: 'osm',       // 'osm' (yalnız OSM) | 'guess' (OSM + tahmin) | 'none' (ışıksız)
  tlsGuess: false,           // geriye uyumluluk: true ise signalPolicy = 'guess' gibi davranır
  signalMode: 'actuated',    // 'fixed' | 'actuated' | 'greenWave'
  protectedLeft: false,      // çok şeritli sinyalli kavşaklarda ayrı korunmalı sola dönüş fazı
  tlsGuessThresholdKmh: 250,
  classGuess: true,          // tahminde yol sınıfı ölçütü de kullanılır (şerit etiketi olmayan verilerde şerit-hız eşiği yetmez)
  signalJoinM: 25,
  tlsJoinM: 20,
  cycle: 60, yellow: 3, allRed: 1, minGreen: 8, maxGreen: 30, gapOut: 3.0, // şehir içi kısa döngü: kırmızı ≲ 35 sn
  allRedMax: 4.0,            // kavşak boyutuna göre hesaplanan tüm-kırmızı (temizleme) süresinin üst sınırı
  followUp: 3.0,             // yol veren yaklaşımda şerit başına ardışık geçiş aralığı (HCM ≈ 2,2–3,5 sn)
  criticalGap: 5.0,          // yol veren aracın kabul ettiği en küçük zaman boşluğu (HCM 4,1–7,1 sn)
  committedGap: 1.5,         // çizgiye hızla gelmiş (durması güvenli olmayan) araç için yeterli boşluk
  conflictClear: 2.0,        // kesişen akıştan araç geçtikten sonra kavşak alanının dolu sayıldığı süre
});

const HEADING_PROBE_M = 10, FEEDER_M = 150, GREEN_WAVE_MAX_DIST_M = 800;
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

export function clusterKey(graph, members) {
  return members.map((i) => String(graph.nodes[i]?.id ?? i)).sort().join('|');
}

// Fazlar: en öncelikli (sınıf, şerit) yaklaşım + onunla aynı yönde/karşılıklı olanlar bir faz; kalanlar için tekrar.
// protectedLeft açıkken, karşılıklı çok şeritli (≥2 şerit) yaklaşımlar için önce korunmalı sola dönüş fazı üretilir.
function buildPhases(approaches, opts = {}) {
  const left = approaches.map((_, i) => i), phases = [];
  while (left.length) {
    left.sort((a, b) => (approaches[b].rank - approaches[a].rank) || (approaches[b].lanes - approaches[a].lanes) || (a - b));
    const lead = left.shift(), members = [lead];
    for (let k = left.length - 1; k >= 0; k--) {
      const rel = relation(approaches[lead].heading, approaches[left[k]].heading);
      if (rel === 'same' || rel === 'opposite') members.push(left.splice(k, 1)[0]);
    }
    members.sort((a, b) => a - b);
    const hasOpposite = members.some((i) => relation(approaches[lead].heading, approaches[i].heading) === 'opposite');
    const allMultiLane = members.every((i) => approaches[i].lanes >= 2);
    if (opts.protectedLeft && hasOpposite && allMultiLane) {
      phases.push({ approaches: members, moves: 'left' });
      phases.push({ approaches: members, moves: 'through' });
    } else {
      phases.push({ approaches: members, moves: 'all' });
    }
  }
  return phases;
}

// Kavşak alanını boşaltmak için gereken tüm-kırmızı süresi: (kesişim genişliği + araç boyu) / geçiş hızı
export function clearanceAllRed(approaches, opts) {
  const lanes = Math.max(1, ...approaches.map((a) => a.lanes));
  const speed = Math.min(11, Math.max(5, ...approaches.map((a) => a.speed || 0)));
  const width = Math.min(30, lanes * 2 * 3.5) + 4.5;
  return Math.min(opts.allRedMax ?? 4, Math.max(opts.allRed, Math.round(width / speed * 2) / 2));
}

// Faz sayısına göre döngü: 2 faz → temel döngü; her ek faz +15 sn (HCM/Webster: faz arttıkça kayıp süre artar,
// döngü uzamazsa her faza çok kısa yeşil kalır ve kırmızı oranı şişer). Üst sınır 120 sn.
export function cycleFor(phaseCount, base) {
  return Math.min(120, base + Math.max(0, phaseCount - 2) * 15);
}

// Yeşil payı talep vekili: faz içindeki en geniş yaklaşımın şerit sayısı (sınıf çarpanı denendi: tali yolun
// kırmızısını %67 → %70'e çıkardığı için kullanılmadı).
function phaseWeight(p, approaches) {
  const maxLanes = Math.max(...p.approaches.map((i) => approaches[i].lanes));
  if (p.moves === 'left') return 1;
  if (p.moves === 'through') return Math.max(1, maxLanes - 1);
  return maxLanes;
}

function signalProgram(phases, approaches, opts, seed) {
  const { yellow, allRed, minGreen } = opts;
  const cycle = cycleFor(phases.length, opts.cycle);
  const leftMin = Math.max(6, Math.round(minGreen * 0.6));
  const lost = phases.length * (yellow + allRed);
  const weights = phases.map((p) => phaseWeight(p, approaches));
  const mins = phases.map((p) => (p.moves === 'left' ? leftMin : minGreen));
  const totalMin = mins.reduce((a, b) => a + b, 0);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const avail = Math.max(totalMin, cycle - lost);
  let t = 0;
  for (let k = 0; k < phases.length; k++) {
    const p = phases[k];
    p.minGreen = mins[k];
    p.green = Math.max(mins[k], avail * weights[k] / totalWeight);
    // Uyarlamalı modda yeşil, sabit programdan en çok %20 uzar; kırmızı bekleyişi şişmesin
    p.maxGreen = Math.max(Math.min(p.green * 1.2, opts.maxGreen ?? 30), mins[k] + 5);
    p.start = t;
    t += p.green + yellow + allRed;
  }
  return { cycle: t, offset: hash01(seed) * t };
}

// Yeşil dalga: aynı ana koridor doğrultusundaki ardışık sinyalli kavşakları mesafe/hız ofsetiyle eşgüdümler
function applyGreenWave(controls, graph, isJunction) {
  const sigs = controls.filter((c) => c.type === 'signal');
  if (sigs.length < 2) return;
  const nodeToCtl = new Map();
  for (const ctl of sigs) for (const i of ctl.nodes) nodeToCtl.set(i, ctl);

  const axisOf = (ctl) => {
    const p = ctl.phases[0];
    const a = ctl.approaches[p.approaches[0]];
    return { heading: a.heading, speed: a.speed || 13.89 };
  };
  const aligned = (h1, h2) => {
    const d = Math.abs(angleDiff(h1, h2));
    return d < 40 || d > 140;
  };

  // Koridor grafı: sinyal kontrolü → komşu sinyal kontrolleri
  const adj = new Map(sigs.map((c) => [c, []]));
  for (const ctl of sigs) {
    const { heading: h0, speed: s0 } = axisOf(ctl);
    for (const startNode of ctl.nodes) {
      for (const ei of graph.out[startNode]) {
        const e = graph.edges[ei];
        if (ctl.nodes.has(e.to)) continue;
        if (!aligned(h0, startHeading(e))) continue;
        let cur = e.to, dist = e.length, prevNode = startNode, curEdge = e;
        const visited = new Set([startNode]);
        while (dist <= GREEN_WAVE_MAX_DIST_M) {
          const targetCtl = nodeToCtl.get(cur);
          if (targetCtl && targetCtl !== ctl) {
            const { heading: h1, speed: s1 } = axisOf(targetCtl);
            if (aligned(h0, h1) && aligned(endHeading(curEdge), h1)) {
              const avgSpeed = Math.max(5, (s0 + s1) / 2);
              adj.get(ctl).push({ next: targetCtl, travelS: dist / avgSpeed });
            }
            break;
          }
          if (isJunction[cur] || visited.has(cur)) break;
          visited.add(cur);
          const nextEdges = graph.out[cur].filter((nei) => graph.edges[nei].to !== prevNode);
          if (nextEdges.length !== 1) break;
          const ne = graph.edges[nextEdges[0]];
          if (!aligned(endHeading(curEdge), startHeading(ne))) break;
          prevNode = cur; curEdge = ne; cur = ne.to; dist += ne.length;
        }
      }
    }
  }

  // En yüksek kapasiteli kavşaklardan başlayarak BFS ile ofset yay
  const ordered = [...sigs].sort((a, b) => {
    const capA = Math.max(...a.approaches.map((x) => x.rank * 10 + x.lanes));
    const capB = Math.max(...b.approaches.map((x) => x.rank * 10 + x.lanes));
    return capB - capA || a.id - b.id;
  });
  const done = new Set();
  for (const root of ordered) {
    if (done.has(root) || !adj.get(root).length) continue;
    root.offset = 0;
    done.add(root);
    const queue = [root];
    while (queue.length) {
      const u = queue.shift();
      for (const { next: v, travelS } of adj.get(u)) {
        if (done.has(v)) continue;
        // t_v = t_u + travelS olduğunda faz 0 açılsın → (t_v + offset_v) ≡ 0 (mod cycle)
        v.offset = (((u.offset - travelS) % v.cycle) + v.cycle) % v.cycle;
        done.add(v);
        queue.push(v);
      }
    }
  }
}

function initDynamicState(ctl, opts) {
  const local = ((ctl.offset % ctl.cycle) + ctl.cycle) % ctl.cycle;
  let phase = 0;
  for (let k = 0; k < ctl.phases.length; k++) {
    if (local >= ctl.phases[k].start) phase = k;
  }
  return {
    phase,
    nextPhase: (phase + 1) % ctl.phases.length,
    stage: 'G', // 'G' | 'Y' | 'AR'
    stageLeft: ctl.phases[phase].minGreen ?? opts.minGreen,
    greenElapsed: 0,
    sinceVeh: 0,
    gapOut: opts.gapOut ?? 3.0,
  };
}

// Uyarlamalı (actuated / delay_based + gap-out) sinyal kontrolü güncellemesi (simülasyon adımında çağrılır)
export function updateActuatedSignals(jx, graph, queues, dt) {
  for (const ctl of jx.controls) {
    if (ctl.type !== 'signal' || !ctl.dyn) continue;
    const dyn = ctl.dyn;
    const curPhase = ctl.phases[dyn.phase];

    const phaseHasDemand = (pIdx, maxDistM, gapWindowS) => {
      const p = ctl.phases[pIdx];
      for (const aIdx of p.approaches) {
        const A = ctl.approaches[aIdx];
        for (const { edge: fe, extra } of A.feeders) {
          const fEdge = graph.edges[fe];
          for (const q of queues[fe]) {
            for (const veh of q) {
              const dist = fEdge.length - veh.pos + extra;
              if (dist > maxDistM) continue;
              // Korunmalı fazda yalnız ilgili dönüş şeridindeki / rotasındaki talebi say
              if (p.moves !== 'all' && veh.routeIdx + 1 < veh.route.length) {
                const nextEi = veh.route[veh.routeIdx + 1];
                const t = turnOf(A.heading, startHeading(graph.edges[nextEi]));
                const isLeft = t === 'left' || t === 'uturn';
                if (p.moves === 'left' && !isLeft) continue;
                if (p.moves === 'through' && isLeft) continue;
              }
              if (veh.v < 2.0 || dist / Math.max(veh.v, 0.5) <= gapWindowS) return true;
            }
          }
        }
      }
      return false;
    };

    if (dyn.stage === 'G') {
      dyn.greenElapsed += dt;
      const activeDemand = phaseHasDemand(dyn.phase, 35, dyn.gapOut);
      dyn.sinceVeh = activeDemand ? 0 : dyn.sinceVeh + dt;

      let nextWaiting = -1;
      for (let off = 1; off < ctl.phases.length; off++) {
        const idx = (dyn.phase + off) % ctl.phases.length;
        if (phaseHasDemand(idx, 55, 8)) { nextWaiting = idx; break; }
      }

      const minG = curPhase.minGreen ?? 10;
      const maxG = curPhase.maxGreen ?? 45;
      const shouldSwitch = nextWaiting >= 0 && dyn.greenElapsed >= minG && (dyn.sinceVeh >= dyn.gapOut || dyn.greenElapsed >= maxG);
      if (shouldSwitch) {
        dyn.stage = 'Y';
        dyn.stageLeft = ctl.yellow;
        dyn.nextPhase = nextWaiting;
      }
    } else if (dyn.stage === 'Y') {
      dyn.stageLeft -= dt;
      if (dyn.stageLeft <= 1e-9) {
        if (ctl.allRed > 0) {
          dyn.stage = 'AR';
          dyn.stageLeft = ctl.allRed;
        } else {
          dyn.phase = dyn.nextPhase;
          dyn.stage = 'G';
          dyn.greenElapsed = 0;
          dyn.sinceVeh = 0;
        }
      }
    } else {
      dyn.stageLeft -= dt;
      if (dyn.stageLeft <= 1e-9) {
        dyn.phase = dyn.nextPhase;
        dyn.stage = 'G';
        dyn.greenElapsed = 0;
        dyn.sinceVeh = 0;
      }
    }
  }
}

// Grafın tüm kavşaklarını sınıflandırır. Dönen yapı:
//   nodes[i]  : null (denetimsiz ara düğüm) | { type: 'signal'|'priority'|'equal', id }
//   controls  : denetim listesi; her biri { type, key, center, nodes:Set, approaches:[...], ... }
//   edgeControl[ei]: kenar sonu bir denetimin yaklaşımıysa { control, approach }; grup içi ara kenarsa 'internal'
export function classifyJunctions(graph, options = {}) {
  const opts = { ...JUNCTION_DEFAULTS, ...options };
  const policy = options.signalPolicy ?? (opts.tlsGuess ? 'guess' : 'osm');
  const enableSignals = policy !== 'none';
  const guessSignals = policy === 'guess';
  const overrides = opts.signalOverrides ?? {};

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
  const centerOf = (members) => {
    let x = 0, y = 0, lon = 0, lat = 0;
    for (const i of members) { x += graph.nodes[i].x; y += graph.nodes[i].y; lon += graph.nodes[i].lon; lat += graph.nodes[i].lat; }
    const k = members.length || 1;
    return { x: x / k, y: y / k, lon: lon / k, lat: lat / k };
  };

  for (const members of clusters.values()) {
    const { set, list } = makeApproaches(members);
    const key = clusterKey(graph, members);
    const override = overrides[key] ?? null;
    const touchesHeavy = members.some((i) => [...graph.inc[i], ...graph.out[i]].some((ei) => heavy(graph.edges[ei].highway)));
    const osmSignal = members.some((i) => graph.nodes[i].signalDistM != null && graph.nodes[i].signalDistM <= opts.signalJoinM);
    const counted = list.filter((a) => !MINOR_FOR_GUESS.has(a.highway));
    const laneSpeedKmh = counted.reduce((s, a) => s + a.lanes * a.speed * 3.6, 0);
    const arterial = counted.some((a) => a.rank >= MIN_SIGNAL_RANK);
    // Sınıf ölçütü: iki ana yol (secondary+) kesişimi ya da primary ile en az tertiary bir yolun kesişimi sinyalli sayılır.
    // Şerit sayısı verisi yokken (Mapbox yedeği, etiketsiz OSM) her yol tek şerit varsayıldığından hız-şerit eşiği bunları kaçırır.
    const major = counted.filter((a) => a.rank >= 4).length, top = counted.some((a) => a.rank >= 5);
    const classBased = opts.classGuess && counted.length >= 3 && (major >= 2 || (top && arterial && counted.filter((a) => a.rank >= 3).length >= 2));
    const guessed = guessSignals && !touchesHeavy && arterial && counted.length >= 3 && (laneSpeedKmh >= opts.tlsGuessThresholdKmh || classBased);

    let wantSignal = false;
    if (override === 'signal') wantSignal = true;
    else if (override === 'unsignalized') wantSignal = false;
    else wantSignal = enableSignals && (osmSignal || guessed);

    let phases = wantSignal ? buildPhases(list, opts) : null;
    if (override === 'signal' && phases && phases.length === 1 && list.length >= 2) {
      // Kullanıcı tek yönde hizalanmış kavşağı zorla sinyalli yaptıysa yaklaşımları böleriz
      phases = [{ approaches: [0], moves: 'all' }, { approaches: list.slice(1).map((_, k) => k + 1), moves: 'all' }];
    }
    if (phases && phases.length >= 2) {
      const source = override === 'signal' ? 'manual' : (osmSignal ? 'osm' : 'guess');
      const allRed = clearanceAllRed(list, opts);
      const ctl = {
        type: 'signal', source, mode: opts.signalMode, override, key, center: centerOf(members),
        nodes: set, approaches: list, approachOf: new Map(), phases,
        yellow: opts.yellow, allRed, id: controls.length, blockedUntil: new Float64Array(list.length), active: [],
      };
      phases.forEach((p, k) => p.approaches.forEach((a) => {
        if (list[a].phase == null || p.moves !== 'left') list[a].phase = k;
        (list[a].phases ??= []).push({ phase: k, moves: p.moves ?? 'all' });
      }));
      Object.assign(ctl, signalProgram(phases, list, { ...opts, allRed }, members[0] * 7919 + (graph.baseNodeCount ?? graph.nodes.length)));
      if (opts.signalMode === 'actuated') ctl.dyn = initDynamicState(ctl, opts);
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
      const ownKey = members.length === 1 ? key : clusterKey(graph, [i]);
      const ctl = {
        type: ranks.size > 1 ? 'priority' : 'equal', key: ownKey, clusterKey: key, override,
        center: centerOf([i]), nodes: new Set([i]), approaches: own, approachOf: new Map(),
        blockedUntil: new Float64Array(own.length), active: [], id: controls.length,
      };
      own.forEach((a, k) => { ctl.approachOf.set(a.edge, k); edgeControl[a.edge] = { control: ctl, approach: k }; });
      nodeCtl[i] = ctl;
      controls.push(ctl);
    }
  }

  if (opts.signalMode === 'greenWave') applyGreenWave(controls, graph, isJunction);

  // Besleyiciler & yol verme işaretleri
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
  const counts = { signal: 0, signalOsm: 0, signalGuess: 0, signalManual: 0, priority: 0, equal: 0 };
  for (const c of controls) {
    counts[c.type]++;
    if (c.type === 'signal') {
      if (c.source === 'osm') counts.signalOsm++;
      else if (c.source === 'guess') counts.signalGuess++;
      else if (c.source === 'manual') counts.signalManual++;
    }
  }
  return { nodes: nodeCtl, controls, edgeControl, counts, options: opts };
}

// İki hareketin (yaklaşım a/b: dönüş ve çıkış kenarı) kavşak alanında kesişip kesişmediği.
// Sağa dönüş yalnız aynı çıkışa birleşirken çakışır; dik yaklaşımların düz/sol hareketleri kesişir;
// karşılıklı yaklaşımlarda sola dönen, düz giden ve sola dönenle çakışır.
export function movementsConflict(ctl, a, mvA, b, mvB) {
  if (a === b) return false;
  if (mvA.exit === mvB.exit) return true;
  const right = (m) => m.turn === 'right', left = (m) => m.turn === 'left' || m.turn === 'uturn';
  if (right(mvA) || right(mvB)) return false;
  const rel = relation(ctl.approaches[a].heading, ctl.approaches[b].heading);
  if (rel === 'left' || rel === 'right') return true;
  if (rel === 'opposite') return left(mvA) || left(mvB); // sola dönen, karşıdan gelen düz ya da sola dönenle de kesişir
  return false;
}

function moveAllows(moves, turn) {
  if (!turn || !moves || moves === 'all') return true;
  const isLeft = turn === 'left' || turn === 'uturn';
  return moves === 'left' ? isLeft : !isLeft;
}

function phaseStateFixed(ctl, phase, t) {
  const local = (((t + ctl.offset - phase.start) % ctl.cycle) + ctl.cycle) % ctl.cycle;
  if (local < phase.green) return { state: 'G', remainingS: phase.green - local };
  if (local < phase.green + ctl.yellow) return { state: 'Y', remainingS: phase.green + ctl.yellow - local };
  return { state: 'R', remainingS: ctl.cycle - local };
}

// Sinyal durumu: 'G' yeşil, 'Y' sarı, 'R' kırmızı (tüm-kırmızı dahil)
export function signalState(ctl, approach, t, turn = null) {
  const a = ctl.approaches[approach];
  if (!a) return 'R';
  if (ctl.dyn) {
    const p = ctl.phases[ctl.dyn.phase];
    if (!p.approaches.includes(approach) || !moveAllows(p.moves, turn)) return 'R';
    return ctl.dyn.stage === 'AR' ? 'R' : ctl.dyn.stage;
  }
  const entries = a.phases ?? [{ phase: a.phase, moves: 'all' }];
  let best = 'R';
  for (const { phase: pIdx, moves } of entries) {
    if (turn && !moveAllows(moves, turn)) continue;
    const { state } = phaseStateFixed(ctl, ctl.phases[pIdx], t);
    if (state === 'G') return 'G';
    if (state === 'Y') best = 'Y';
  }
  return best;
}

// Kavşak inceleme kartı için aktif faz ve kalan süre bilgisi
export function signalDetails(ctl, t) {
  if (ctl.type !== 'signal') return null;
  if (ctl.dyn) {
    const p = ctl.phases[ctl.dyn.phase];
    return {
      phase: ctl.dyn.phase,
      totalPhases: ctl.phases.length,
      state: ctl.dyn.stage === 'AR' ? 'R' : ctl.dyn.stage,
      remainingS: ctl.dyn.stage === 'G'
        ? Math.max(0, (p.maxGreen ?? 45) - ctl.dyn.greenElapsed)
        : Math.max(0, ctl.dyn.stageLeft),
      moves: p.moves ?? 'all',
      mode: ctl.mode,
    };
  }
  for (let k = 0; k < ctl.phases.length; k++) {
    const p = ctl.phases[k];
    const { state, remainingS } = phaseStateFixed(ctl, p, t);
    if (state !== 'R') {
      return { phase: k, totalPhases: ctl.phases.length, state, remainingS, moves: p.moves ?? 'all', mode: ctl.mode };
    }
  }
  // Tüm-kırmızı aralığındayız: bir sonraki fazın açılmasına kalan süre
  let minWait = ctl.cycle;
  for (const p of ctl.phases) {
    const local = (((t + ctl.offset - p.start) % ctl.cycle) + ctl.cycle) % ctl.cycle;
    minWait = Math.min(minWait, ctl.cycle - local);
  }
  return { phase: 0, totalPhases: ctl.phases.length, state: 'R', remainingS: minWait, moves: 'all', mode: ctl.mode };
}
