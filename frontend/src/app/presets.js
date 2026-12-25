// Hazır bölge listesi: varsayılan konumlar + kullanıcının kayıtlı çalışma alanlarından eklediği bölgeler.
// Liste tarayıcıda (localStorage) tutulur; ad değiştirme ve silme buna uygulanır.
import { PRESET_LOCATIONS } from './places.js';

const KEY = 'geosim.presets.v1';

export const defaultPresets = () => PRESET_LOCATIONS.map(p => ({ id: `konum:${p.short}`, short: p.short, lat: p.lat, lon: p.lon, zoom: p.zoom }));

export function loadPresets(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (Array.isArray(list) && list.every(p => p && typeof p.id === 'string' && typeof p.short === 'string')) return list;
  } catch { /* bozuk kayıt: varsayılana dön */ }
  return defaultPresets();
}

export function savePresets(list, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(list)); } catch { /* depolama kapalı: yalnız oturum boyunca geçerli */ }
}

export const addRegionPreset = (list, region) =>
  list.some(p => p.regionId === region.id) ? list : [...list, { id: `bolge:${region.id}`, short: region.name, regionId: region.id }];

export const renamePreset = (list, id, short) => {
  const name = String(short ?? '').trim();
  return name ? list.map(p => (p.id === id ? { ...p, short: name } : p)) : list;
};

export const removePreset = (list, id) => list.filter(p => p.id !== id);
