// Mapbox reddi bir gün hatırlanır; bu sürede Esri kullanılır, "yeniden dene" düğmesi kaydı siler.
const KEY = 'geosim.basemap.refused';
export const TTL_MS = 24 * 60 * 60 * 1000;

export function readBasemap(store = globalThis.localStorage, now = Date.now()) {
  try {
    const at = Number(store?.getItem(KEY));
    return at && now - at < TTL_MS ? 'esri' : 'mapbox';
  } catch { return 'mapbox'; }
}

export function storeBasemap(next, store = globalThis.localStorage, now = Date.now()) {
  try {
    if (next === 'esri') store?.setItem(KEY, String(now));
    else store?.removeItem(KEY);
  } catch { /* depolama kapalıysa hatırlanmaz */ }
}
