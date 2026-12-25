// Yalnız çizim: Worker saniyede ~10 kare gönderir; araçlar iki kare arasında ekran hızında kaydırılır ve
// arkalarında kısa hız izi tutulur. Simülasyon sonuçlarına dokunmaz (motor ve ölçümler aynı kalır).
import { useEffect, useRef, useState } from 'react';

const JUMP_M = 30; // iki kare arasında bundan uzun sıçrama yumuşatılmaz (yeni araç, ışınlanma)
const TAU = Math.PI * 2;

// Açı farkı en kısa yönden: 350° → 10° geçişi 20° döner
function lerpAngle(a, b, t) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
  return a + d * t;
}

// prev → curr arası t (0–1) oranında araç konumları. Yalnız iki karede de olan araçlar kaydırılır.
export function interpolateFrame(prev, curr, t) {
  if (!prev || !curr || t >= 1) return curr;
  const index = new Map();
  for (let j = 0; j < prev.count; j++) index.set(prev.ids[j], j);
  const a = prev.data, b = curr.data, out = new Float32Array(b.length);
  out.set(b);
  for (let i = 0; i < curr.count; i++) {
    const j = index.get(curr.ids[i]);
    if (j == null) continue;
    const x0 = a[j * 4], y0 = a[j * 4 + 1], x1 = b[i * 4], y1 = b[i * 4 + 1];
    if (Math.hypot(x1 - x0, y1 - y0) > JUMP_M) continue;
    out[i * 4] = x0 + (x1 - x0) * t;
    out[i * 4 + 1] = y0 + (y1 - y0) * t;
    out[i * 4 + 2] = lerpAngle(a[j * 4 + 2], b[i * 4 + 2], t);
    out[i * 4 + 3] = a[j * 4 + 3] + (b[i * 4 + 3] - a[j * 4 + 3]) * t;
  }
  let offsets = curr.offsets;
  if (prev.offsets && curr.offsets) { // şerit değiştirme de yumuşak görünsün
    offsets = new Float32Array(curr.offsets);
    for (let i = 0; i < curr.count; i++) {
      const j = index.get(curr.ids[i]);
      if (j != null) offsets[i] = prev.offsets[j] + (curr.offsets[i] - prev.offsets[j]) * t;
    }
  }
  return { ...curr, data: out, offsets, smoothT: t };
}

// Belirme / kaybolma (yalnız çizim): canlı koşuda araç alanın çıkış yolunun sonunda ağdan ayrılır (liveSim.js). Kaybolan
// araç "hayalet" olarak FADE_OUT_S boyunca çizilmeye devam eder: şeridinde en çok GHOST_STOP_M ilerler ve solar. Yeni giren araç FADE_IN_S içinde belirir.
// Hayaletler yalnız çizilen karede bulunur; motor, ölçümler ve canlı grafikler (ham kare) değişmez.
export const FADE_OUT_S = 0.6, FADE_IN_S = 0.6, GHOST_STOP_M = 4, GHOST_PULL_M = 0;
// Kaldırıma yanaşıp duran araç (sağ sinyal + çok düşük hız, bkz. liveSim.js) park etmiş sayılır: PARK_HOLD_S yerinde
// durur, sonra PARK_FADE_S içinde solar. Aynı yere başka araç yanaşıyorsa beklemeden solmaya başlar.
export const PARK_HOLD_S = 5, PARK_FADE_S = 1.5, PARK_SPEED = 1.5, PARK_CLEAR_M = 14;

// prev karesinde olup curr'da olmayan araçlar: son konum, yön, şerit kayması, hız ve katman (başlangıç zamanı: at)
export function collectGhosts(prev, curr, at) {
  if (!prev || !curr) return [];
  const present = new Set(curr.ids);
  const out = [];
  for (let j = 0; j < prev.count; j++) {
    const id = prev.ids[j];
    if (present.has(id)) continue;
    const d = prev.data;
    out.push({ id, x: d[j * 4], y: d[j * 4 + 1], h: d[j * 4 + 2], v: d[j * 4 + 3], off: prev.offsets?.[j] ?? null,
      level: prev.vehicleLevels?.[j] ?? 0, at, hold: prev.blinkers?.[j] === 2 && d[j * 4 + 3] < PARK_SPEED ? PARK_HOLD_S : 0 });
  }
  return out;
}

const ghostLife = g => (g.hold ? g.hold + PARK_FADE_S : FADE_OUT_S);

// Park yerine yeni araç yanaşıyorsa oradaki park etmiş araç erken solar: iki gövde üst üste binmez
export function releaseParked(ghosts, frame, now) {
  for (const g of ghosts) {
    if (!g.hold || now - g.at >= g.hold) continue;
    for (let i = 0; i < frame.count; i++) {
      if (frame.blinkers?.[i] !== 2 || Math.hypot(frame.data[i * 4] - g.x, frame.data[i * 4 + 1] - g.y) > PARK_CLEAR_M || Math.cos(frame.data[i * 4 + 2] - g.h) < 0.7) continue;
      g.hold = Math.max(1e-6, now - g.at); break;
    }
  }
}

// Çizilecek kareye hayaletleri ekler ve her araca saydamlık (alpha: 0–1) verir. now, at: saniye.
// born: kimlik → ilk görüldüğü an (belirme için). Süresi dolan hayaletler listeden çıkarılır (yerinde).
export function applyFades(frame, ghosts, born, now) {
  if (!frame) return frame;
  for (let k = ghosts.length - 1; k >= 0; k--) if (now - ghosts[k].at >= ghostLife(ghosts[k])) ghosts.splice(k, 1);
  let fading = false;
  const n = frame.count, m = ghosts.length, total = n + m;
  const alpha = new Float32Array(total).fill(1);
  for (let i = 0; i < n; i++) {
    const b = born.get(frame.ids[i]);
    if (b != null && now - b < FADE_IN_S) { alpha[i] = Math.max(0.15, (now - b) / FADE_IN_S); fading = true; }
  }
  if (!m && !fading) return frame;
  if (!m) return { ...frame, alpha };
  const data = new Float32Array(total * 4); data.set(frame.data.subarray(0, n * 4));
  const ids = new (frame.ids?.constructor ?? Float64Array)(total); if (frame.ids) ids.set(frame.ids.subarray(0, n));
  const offsets = frame.offsets ? new Float32Array(total) : null; if (offsets) offsets.set(frame.offsets.subarray(0, n));
  const levels = new Int8Array(total); if (frame.vehicleLevels) levels.set(frame.vehicleLevels.subarray(0, n));
  const blinkers = new Uint8Array(total); if (frame.blinkers) blinkers.set(frame.blinkers.subarray(0, n));
  ghosts.forEach((g, k) => {
    const i = n + k;
    if (g.hold) { // park etmiş: yerinde durur, süresi dolunca solar
      data[i * 4] = g.x; data[i * 4 + 1] = g.y; data[i * 4 + 2] = g.h; ids[i] = g.id; levels[i] = g.level;
      if (offsets) offsets[i] = g.off ?? 0;
      alpha[i] = 1 - Math.min(1, Math.max(0, (now - g.at - g.hold) / PARK_FADE_S));
      return;
    }
    const u = Math.min(1, (now - g.at) / FADE_OUT_S);
    // Sabit yavaşlamayla durma: ilerleme v·t·(1 − u/2), GHOST_STOP_M ile sınırlı; yön değişmez
    const ahead = Math.min(GHOST_STOP_M, g.v * FADE_OUT_S * u * (1 - u / 2));
    data[i * 4] = g.x + Math.cos(g.h) * ahead; data[i * 4 + 1] = g.y + Math.sin(g.h) * ahead;
    data[i * 4 + 2] = g.h; data[i * 4 + 3] = g.v * (1 - u);
    ids[i] = g.id; levels[i] = g.level;
    if (offsets) offsets[i] = (g.off ?? 0) + GHOST_PULL_M * u * u * (3 - 2 * u);
    alpha[i] = 1 - u;
  });
  return { ...frame, count: total, data, ids, offsets, vehicleLevels: levels, blinkers, alpha };
}

// İz geçmişi: araç kimliği → son noktalar [x, y, yön, şerit kayması, hız]. Ağdan çıkan araçlar silinir.
export function updateTrails(trails, frame, max) {
  const seen = new Set();
  for (let i = 0; i < frame.count; i++) {
    const id = frame.ids[i], d = frame.data;
    seen.add(id);
    const pt = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2], frame.offsets?.[i] ?? null, d[i * 4 + 3]];
    const list = trails.get(id);
    if (!list) { trails.set(id, [pt]); continue; }
    const last = list[list.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > JUMP_M) list.length = 0;
    list.push(pt);
    if (list.length > max) list.splice(0, list.length - max);
  }
  for (const id of trails.keys()) if (!seen.has(id)) trails.delete(id);
  return trails;
}

// Ekranda çizilecek frame + iz geçmişi. smooth kapalıysa gelen kare aynen kullanılır.
export function useSmoothVehicles(frame, { smooth = true, trailLength = 10 } = {}) {
  const ref = useRef({ prev: null, curr: null, at: 0, interval: 100, trails: new Map(), ghosts: [], born: new Map() });
  const [view, setView] = useState({ frame, trails: ref.current.trails });

  useEffect(() => {
    const r = ref.current;
    if (!frame) { r.prev = r.curr = null; r.trails = new Map(); r.ghosts = []; r.born = new Map(); setView({ frame: null, trails: r.trails }); return undefined; }
    const now = performance.now(), sec = now / 1000;
    const continuous = r.curr && frame.network === r.curr.network && frame.t > r.curr.t && frame.t - r.curr.t < 5;
    if (continuous) {
      // Kare aralığı hareketli ortalamayla izlenir; oynatma hızı değişince kendini ayarlar
      r.interval = Math.min(400, Math.max(30, 0.7 * r.interval + 0.3 * (now - r.at)));
      r.prev = r.curr;
      // Kaybolan araçlar hayalet olur; yeni araçların ilk görüldüğü an tutulur (belirme)
      releaseParked(r.ghosts, frame, sec);
      r.ghosts.push(...collectGhosts(r.curr, frame, sec));
      const had = new Set(r.curr.ids);
      for (let i = 0; i < frame.count; i++) if (!had.has(frame.ids[i])) r.born.set(frame.ids[i], sec);
      for (const [vid, b] of r.born) if (sec - b > FADE_IN_S) r.born.delete(vid);
    } else { r.prev = null; r.trails = new Map(); r.ghosts = []; r.born = new Map(); }
    r.curr = frame; r.at = now;
    updateTrails(r.trails, frame, trailLength);
    if (!smooth || !r.prev) { setView({ frame, trails: r.trails }); return undefined; }
    // Kalabalıkta ara kare sayısı azaltılır (≈30/sn): 500 araçta çizim yükü FPS hedefini düşürmesin
    const minGap = frame.count > 300 ? 30 : 0;
    let id, drawn = 0;
    const loop = () => {
      const now = performance.now(), t = Math.min(1, (now - r.at) / r.interval);
      for (const [vid, b] of r.born) if (now / 1000 - b > FADE_IN_S) r.born.delete(vid);
      const fading = r.ghosts.length > 0 || r.born.size > 0;
      if (t >= 1 || now - drawn >= minGap) {
        drawn = now;
        setView({ frame: applyFades(interpolateFrame(r.prev, r.curr, t), r.ghosts, r.born, now / 1000), trails: r.trails });
      }
      // son konuma varınca, solan / beliren araç yoksa bir sonraki kareye kadar boşta bekle
      if (t < 1 || fading) id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [frame, smooth, trailLength]);

  return view;
}

// Canlı grafik örnekleri
const STEP_S = 2, MAX = 1000; // 2 sn'de bir örnek; 30 dk'lık canlı koşunun tamamı sığar

// Örnek dizisi: zaman geri giderse (sıfırlama, senaryo değişimi) baştan başlar
export function pushSample(list, sample) {
  const last = list[list.length - 1];
  if (last && sample.t < last.t) return [sample];
  if (last && sample.t - last.t < STEP_S) return list;
  const next = [...list, sample];
  return next.length > MAX ? next.slice(next.length - MAX) : next;
}

export function stoppedShare(frame) {
  if (!frame?.count) return 0;
  let n = 0;
  for (let i = 0; i < frame.count; i++) if (frame.data[i * 4 + 3] < 0.5) n++;
  return n / frame.count;
}

