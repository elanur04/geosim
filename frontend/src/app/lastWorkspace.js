// Son açılan çalışma alanı: uygulama yeniden açılınca ya da sayfa yenilenince Balat yerine bu alan yüklenir.
// { kind: 'region', id, name } kayıtlı alan; { kind: 'place', lat, lon, zoom, name, osmOnly } analiz edilen konum
const KEY = 'geosim.lastWorkspace.v1';
export const FIRST_WORKSPACE = { kind: 'place', lat: 41.0295, lon: 28.9485, zoom: 17, name: 'İstanbul / Balat', osmOnly: false }; // yalnız ilk kullanımda

const num = (v, max) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
export function isWorkspace(w) {
  if (!w || typeof w.name !== 'string' || !w.name) return false;
  return w.kind === 'region' ? typeof w.id === 'string' && !!w.id
    : w.kind === 'place' && num(w.lat, 85) && num(w.lon, 180) && num(w.zoom, 22);
}

export function loadLastWorkspace(storage = globalThis.localStorage) {
  try {
    const w = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (isWorkspace(w)) return w;
  } catch { /* depolama kapalı ya da bozuk kayıt: ilk kullanımdaki gibi başla */ }
  return FIRST_WORKSPACE;
}

export function saveLastWorkspace(w, storage = globalThis.localStorage) {
  if (!isWorkspace(w)) return;
  try { storage?.setItem(KEY, JSON.stringify(w)); } catch { /* depolama kapalı */ }
}
