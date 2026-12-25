// 3B sahnenin ışığı: güneşin yeri günün saatinden hesaplanır, renk ve parlaklıklar ondan türetilir (yalnız çizim).
// İBB verisi Ekim–Ocak hafta içi günlerine ait olduğundan örnek gün 15 Kasım, yer İstanbul alınır.
const DEG = Math.PI / 180;
const LAT = 41.0, LON = 28.95, UTC_OFFSET = 3, DAY_OF_YEAR = 319; // 15 Kasım

export const LIGHT_MODES = [['auto', 'Işık: saate göre'], ['day', 'Gündüz'], ['dusk', 'Akşamüstü'], ['night', 'Gece']];
const MODE_HOUR = { day: 11.5, dusk: 16.7, night: 22 };
const DEFAULT_HOUR = 11.5;

// Güneşin yüksekliği ve yönü (radyan). azimuth kuzeyden saat yönünde.
export function sunPosition(hour, { lat = LAT, lon = LON, utc = UTC_OFFSET, day = DAY_OF_YEAR } = {}) {
  const b = (2 * Math.PI * (day - 81)) / 364;
  const equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b); // zaman denklemi (dakika)
  const solar = hour + (4 * (lon - 15 * utc) + equation) / 60;
  const h = 15 * (solar - 12) * DEG, d = 23.45 * DEG * Math.sin((2 * Math.PI * (284 + day)) / 365), f = lat * DEG;
  const elevation = Math.asin(Math.sin(f) * Math.sin(d) + Math.cos(f) * Math.cos(d) * Math.cos(h));
  const azimuth = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(f) - Math.tan(d) * Math.cos(f)) + Math.PI;
  return { elevation, azimuth };
}

const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => a.map((x, i) => Math.round(mix(x, b[i], t)));
const clamp01 = x => Math.min(1, Math.max(0, x));

// mode: 'auto' (hour varsa o saat, yoksa öğle) | 'day' | 'dusk' | 'night'
// dim: ışık hesabı olmayan düz katmanların (yol, zemin) renk çarpanı; night: 0 gündüz … 1 gece
export function sceneLight(mode = 'auto', hour = null) {
  const h = mode === 'auto' ? (hour ?? DEFAULT_HOUR) : MODE_HOUR[mode] ?? DEFAULT_HOUR;
  const { elevation, azimuth } = sunPosition(h);
  const day = clamp01((elevation / DEG + 9) / 14);   // −9° altı gece, 5° üstü tam gündüz (ışık okunabilirlik için erken açılır)
  const warm = clamp01(1 - elevation / DEG / 22) * day;
  const night = 1 - day;
  // Gece gölgeyi ay ışığı verir; güneş ufka yakınken gölge sonsuza uzamasın diye yükseklik en az 24°
  const el = night > 0.85 ? 55 * DEG : Math.max(elevation, 24 * DEG), az = night > 0.85 ? 220 * DEG : azimuth;
  const toSun = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
  return {
    hour: h, night, warm, elevationDeg: elevation / DEG,
    direction: toSun.map(x => -x),
    sunColor: night > 0.85 ? [150, 175, 220] : mix3([255, 250, 240], [255, 186, 120], warm),
    sunIntensity: mix(0.5, 1.9, day),
    ambientColor: mix3([120, 145, 195], [225, 235, 250], day),
    ambientIntensity: mix(1.0, 1.25, day),
    shadowAlpha: mix(0.22, 0.42, day),
    sky: mix3([18, 27, 46], mix3([150, 185, 215], [232, 176, 130], warm), day),
    dim: mix(0.5, 1, day),
    tint: mix3([165, 185, 235], mix3([255, 255, 255], [255, 226, 200], warm), day),
  };
}

// Düz (ışıksız) katman rengi: gece koyulaşır, akşam ısınır
export const litColor = (rgb, light) => (light
  ? [...rgb.slice(0, 3).map((v, i) => Math.round(v * light.dim * light.tint[i] / 255)), rgb[3] ?? 255] : rgb);
export const litKey = light => (light ? `${light.hour}` : 'yok');
