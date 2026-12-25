// Mapbox uydu karoları: önce tarayıcıdaki kopya, yoksa ağ. Günlük tavan aşılınca 429 verilir, harita Esri'ye geçer.
// Mapbox şartı 2.8.1: karolar yalnız isteği yapan cihazda, en çok 30 gün saklanabilir (sunucu üzerinden aktarılamaz).
export const PROTOCOL = 'mapboxsat';
// Ücretsiz kota ayda 200.000 karo. 5.000 × 31 = 155.000; kalanı başka tarayıcılara ve sayılmayan isteklere pay.
export const DAILY_TILES = 5000;
const KEY = 'geosim.mapbox.day';
const CACHE = 'geosim-mapbox-v1';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TILES = 2000;
const SETTLE_MS = 200; // kamera geçip gittiyse karo iptal edilir, istek hiç çıkmaz

const dayOf = now => { const d = new Date(now); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
export const nextMidnight = now => { const d = new Date(now); d.setHours(24, 0, 0, 0); return d.getTime(); };

let memory = null; // depolama kapalıysa sayaç bu sekmede tutulur
function readDay(store, now) {
  let rec = memory;
  try { rec = JSON.parse(store?.getItem(KEY)) ?? memory; } catch { /* bozuk ya da kapalı depolama */ }
  return rec?.day === dayOf(now) && Number.isFinite(rec.used) ? rec.used : 0;
}
export const tilesLeft = (store = globalThis.localStorage, now = Date.now()) => Math.max(0, DAILY_TILES - readDay(store, now));
export function spendTile(store = globalThis.localStorage, now = Date.now()) {
  const used = readDay(store, now);
  if (used >= DAILY_TILES) return false;
  memory = { day: dayOf(now), used: used + 1 };
  try { store?.setItem(KEY, JSON.stringify(memory)); } catch { /* bellekteki sayaç geçerli */ }
  return true;
}

const refuse = (status, message) => Object.assign(new Error(message), { status });
const settle = (ms, signal) => new Promise((resolve, reject) => {
  const stop = () => { clearTimeout(t); reject(new DOMException('Karo iptal edildi', 'AbortError')); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
});

let writes = 0;
async function keep(cache, key, data, type, now) {
  try {
    await cache.put(key, new Response(data, { headers: { 'content-type': type, 'x-saved-at': String(now) } }));
    if (++writes % 100 === 1) {
      const keys = await cache.keys(); // ekleniş sırasıyla; en eskiler silinir
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_TILES)).map(k => cache.delete(k)));
    }
  } catch { /* yer kalmadıysa karo saklanmaz */ }
}

export function createTileLoader({ token, caches = globalThis.caches, fetchFn = (...a) => fetch(...a), store = globalThis.localStorage, clock = Date.now, settleMs = SETTLE_MS }) {
  return async ({ url }, abortController) => {
    const signal = abortController?.signal;
    const address = url.replace(`${PROTOCOL}://`, 'https://api.mapbox.com/'); // anahtar, saklanan adrese yazılmaz
    const cache = await caches?.open(CACHE).catch(() => null);
    const hit = await cache?.match(address).catch(() => null);
    if (hit && clock() - Number(hit.headers.get('x-saved-at')) < MAX_AGE_MS) return { data: await hit.arrayBuffer() };
    if (hit) await cache.delete(address).catch(() => {});

    await settle(settleMs, signal);
    if (!spendTile(store, clock())) throw refuse(429, 'Günlük Mapbox payı doldu');
    const response = await fetchFn(`${address}?access_token=${token}`, { signal });
    if (!response.ok) throw refuse(response.status, `Mapbox karosu alınamadı (HTTP ${response.status})`);
    const data = await response.arrayBuffer();
    if (cache) await keep(cache, address, data.slice(0), response.headers.get('content-type') || 'image/jpeg', clock());
    return { data };
  };
}
