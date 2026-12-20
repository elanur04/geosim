export const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN || 'TODO_MAPBOX_TOKEN_BURAYA';
export const HAS_MAPBOX = !MAPBOX_TOKEN.startsWith('TODO');
export const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export const MODEL_PROVIDER = 'roboflow';
export const MODEL_CONFIDENCE = 0.4;

export const INITIAL_VIEW = { longitude: 28.9485, latitude: 41.0295, zoom: 17, pitch: 0, bearing: 0 };

export const PRESET_LOCATIONS = [
  { name: 'Fatih, Balat, İstanbul', short: 'İstanbul / Balat', lat: 41.0295, lon: 28.9485, zoom: 17 },
  { name: 'Kadıköy, Moda, İstanbul', short: 'İstanbul / Moda', lat: 40.9855, lon: 29.0275, zoom: 17 },
  { name: 'Sultanahmet, İstanbul', short: 'İstanbul / Sultanahmet', lat: 41.0055, lon: 28.9765, zoom: 17 },
];

// Araştırma önerisi (v16) yoğunluk düzeyleri; λ birimi araç/sn.
export { DENSITIES as STUDY_DENSITIES } from '../simulation/engine.js';
export const DENSITY_LABELS = { low: 'Düşük', medium: 'Orta', high: 'Yüksek' };
export const SCENARIO_LABELS = { S0: 'Mevcut ağ', S1: 'Yol kapatma', S2: 'Yeni bağlantı' };
export const SCENARIO_COLORS = { S0: '#5cc8ad', S1: '#e0a062', S2: '#5aa7d6' };
export const WARMUP_S = 60, MEASURE_S = 300;

// Kaynağa göre bina renkleri (OSM mavi, YZ yeşil, elle sarı) — tasarım paletiyle
export const SOURCE_STYLES = {
  osm: { label: 'Vektör bina', rgb: [117, 200, 244] },
  ai: { label: 'YZ ekleme', rgb: [109, 231, 195] },
  manual: { label: 'Elle çizilen', rgb: [244, 205, 111] },
};
export const ROAD_RGB = [255, 179, 92];

export function buildingSource(properties) {
  const source = properties?.source;
  if (source === 'osm') return 'osm';
  if (source === 'manual') return 'manual';
  return 'ai';
}

// Mapbox uydu görüntüsü, Styles API karoları üzerinden: 'mapbox://styles/mapbox/satellite-v9' stilinin kullandığı
// Raster Tiles API (v4/mapbox.satellite) bu hesapta 429 ile reddediliyor, Styles API karoları aynı görüntüyü veriyor.
// Backend'in analiz için aldığı statik görüntüyle aynı kaynak, yani binalarla aynı hizada.
export const MAPBOX_SATELLITE_STYLE = {
  version: 8,
  sources: {
    mapbox: {
      type: 'raster',
      tiles: [`https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`],
      tileSize: 256, maxzoom: 21,
      attribution: '© Mapbox © Maxar',
    },
  },
  layers: [{ id: 'mapbox-satellite', type: 'raster', source: 'mapbox' }],
};

export const ESRI_SATELLITE_STYLE = {
  version: 8,
  sources: {
    esri: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256, maxzoom: 19,
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [{ id: 'esri-satellite', type: 'raster', source: 'esri' }],
};

export const fmt = {
  int: n => (Number.isFinite(n) ? Math.round(n).toLocaleString('tr-TR') : '—'),
  dec: (n, d = 1) => (Number.isFinite(n) ? n.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'),
  pct: n => (Number.isFinite(n) ? `%${Math.round(n * 100)}` : '—'),
  clock: s => {
    const v = Math.max(0, Math.floor(s || 0));
    return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
  },
  version: rev => (rev ? `v${String(rev).padStart(2, '0')}` : 'kaydedilmedi'),
  date: iso => (iso ? new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'),
};

export function formatApiDetail(detail, fallback = 'İstek doğrulanamadı.') {
  if (!detail) return fallback;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const msgs = detail.map(item => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const loc = Array.isArray(item.loc) ? item.loc.filter(x => x !== 'body').join('.') : '';
        const msg = item.msg || item.message || JSON.stringify(item);
        return loc ? `${loc}: ${msg}` : msg;
      }
      return String(item);
    }).filter(Boolean);
    return msgs.length ? msgs.join('; ') : fallback;
  }
  if (typeof detail === 'object') return detail.msg || detail.message || fallback;
  return String(detail);
}

export function friendlyError(message) {
  if (!message) return '';
  const text = typeof message === 'string' ? message : formatApiDetail(message, 'Beklenmeyen hata.');
  if (/failed to fetch|networkerror|load failed/i.test(text)) {
    return `Sunucuya bağlanılamadı. Backend'in çalıştığından emin olun (${BACKEND_URL}).`;
  }
  return text;
}

// Ekranda görüntülenen bölgenin (güney, batı, kuzey, doğu) sınırları
export function getViewportBoundingBox(centerLat, centerLon, zoom, imgW = 1280, imgH = 1280) {
  const worldSize = 512 * Math.pow(2, zoom);
  const cx = ((centerLon + 180.0) / 360.0) * worldSize;
  const sinLat = Math.min(Math.max(Math.sin((centerLat * Math.PI) / 180.0), -0.9999), 0.9999);
  const cy = (0.5 - Math.log((1.0 + sinLat) / (1.0 - sinLat)) / (4.0 * Math.PI)) * worldSize;
  const west = ((cx - imgW / 2) / worldSize) * 360.0 - 180.0;
  const east = ((cx + imgW / 2) / worldSize) * 360.0 - 180.0;
  const lat = y => (Math.atan(Math.sinh(Math.PI - (2.0 * Math.PI * y) / worldSize)) * 180.0) / Math.PI;
  return { south: Number(lat(cy + imgH / 2).toFixed(7)), west: Number(west.toFixed(7)), north: Number(lat(cy - imgH / 2).toFixed(7)), east: Number(east.toFixed(7)) };
}
