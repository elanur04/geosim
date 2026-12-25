// İBB saatlik hız ölçümü yalnız verisi indirilip modeli ayarlanmış bölgelerin geohash hücrelerini kapsar. Başka bir alan
// simüle edilirken ölçüm o alanın gerçek hızı gibi gösterilmemelidir; bu dosya alanın hangi bölgeye düştüğünü söyler.
// Yeni bölge: scripts/fetch-ibb-traffic.mjs → calibrate-ibb.mjs → check-calibration.mjs, sonra IBB_PLACES'e eklenir.
import CAL_ATAKOY from '../simulation/data/calibration-t2-atakoy.json' with { type: 'json' };
import CHECK_ATAKOY from '../simulation/data/calibration-check-t2-atakoy.json' with { type: 'json' };
import OBS_ATAKOY from '../simulation/data/ibb-t2-atakoy.json' with { type: 'json' };
import CAL_KCEKMECE from '../simulation/data/calibration-kucukcekmece.json' with { type: 'json' };
import CHECK_KCEKMECE from '../simulation/data/calibration-check-kucukcekmece.json' with { type: 'json' };
import OBS_KCEKMECE from '../simulation/data/ibb-kucukcekmece.json' with { type: 'json' };

// cal: hız çarpanı ve saatlik talep; check: bugünkü motorla hata; obs: İBB ölçümü
export const IBB_PLACES = [
  { name: 'Ataköy', cal: CAL_ATAKOY, check: CHECK_ATAKOY, obs: OBS_ATAKOY },
  { name: 'Küçükçekmece', cal: CAL_KCEKMECE, check: CHECK_KCEKMECE, obs: OBS_KCEKMECE },
];

// bounds: { west, south, east, north }. Alanın merkezi hücrelerden birinin içindeyse true.
export function ibbCovers(bounds, cells = IBB_PLACES.flatMap(p => p.cal.cells)) {
  if (!bounds) return false;
  const lon = (bounds.west + bounds.east) / 2, lat = (bounds.south + bounds.north) / 2;
  return cells.some(({ bounds: c }) => lon >= c.west && lon <= c.east && lat >= c.south && lat <= c.north);
}

// Alanın bölgesi; hiçbirine düşmüyorsa ilk bölge (Ataköy) örnek olarak kullanılır ve covered: false olur
export function ibbPlaceFor(bounds) {
  const place = IBB_PLACES.find(p => ibbCovers(bounds, p.cal.cells));
  return { ...(place ?? IBB_PLACES[0]), covered: !!place };
}

export const ibbSettings = (place, hour) => ({ ibbHour: hour, rate: place.cal.hourlyRate[hour], speedFactor: place.cal.speedFactor });
