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
  const ref = useRef({ prev: null, curr: null, at: 0, interval: 100, trails: new Map() });
  const [view, setView] = useState({ frame, trails: ref.current.trails });

  useEffect(() => {
    const r = ref.current;
    if (!frame) { r.prev = r.curr = null; r.trails = new Map(); setView({ frame: null, trails: r.trails }); return undefined; }
    const now = performance.now();
    const continuous = r.curr && frame.network === r.curr.network && frame.t > r.curr.t && frame.t - r.curr.t < 5;
    if (continuous) {
      // Kare aralığı hareketli ortalamayla izlenir; oynatma hızı değişince kendini ayarlar
      r.interval = Math.min(400, Math.max(30, 0.7 * r.interval + 0.3 * (now - r.at)));
      r.prev = r.curr;
    } else { r.prev = null; r.trails = new Map(); }
    r.curr = frame; r.at = now;
    updateTrails(r.trails, frame, trailLength);
    if (!smooth || !r.prev) { setView({ frame, trails: r.trails }); return undefined; }
    // Kalabalıkta ara kare sayısı azaltılır (≈30/sn): 500 araçta çizim yükü FPS hedefini düşürmesin
    const minGap = frame.count > 300 ? 30 : 0;
    let id, drawn = 0;
    const loop = () => {
      const now = performance.now(), t = Math.min(1, (now - r.at) / r.interval);
      if (t >= 1 || now - drawn >= minGap) { drawn = now; setView({ frame: interpolateFrame(r.prev, r.curr, t), trails: r.trails }); }
      if (t < 1) id = requestAnimationFrame(loop); // son konuma varınca bir sonraki kareye kadar boşta bekle
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [frame, smooth, trailLength]);

  return view;
}

// Canlı grafik örnekleri
const STEP_S = 2, MAX = 200; // 2 sn'de bir örnek; 360 sn'lik koşunun tamamı sığar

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

