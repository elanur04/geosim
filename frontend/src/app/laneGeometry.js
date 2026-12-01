// Şerit ve yol genişliği geometrisi (çizim). Saf JS: deck.gl'e bağlı değil, testte doğrudan kullanılır.
//
// Yanal kayma, yolun orta çizgisine göre sağa doğru metre (gidiş yönüne göre):
//  - tek yönlü kenar: şeritler orta çizgiye ortalanır;
//  - çift yönlü kenar: şeritler yolun sağ yarısına dizilir (karşı yön sol yarıda).
// Şerit 0 en sağdaki şerittir.
import { directionLanes, onewayDirection } from '../simulation/roadGraph.js';

export const LANE_WIDTH_M = 3.2;

export function laneOffset(lane, lanes, twoWay, w = LANE_WIDTH_M) {
  const k = Math.max(1, lanes | 0), l = Math.min(Math.max(0, lane | 0), k - 1);
  return twoWay ? w / 2 + (k - 1 - l) * w : ((k - 1) / 2 - l) * w;
}

// Kenarın şerit grubunun ortası (yoğunluk boyaması bu çizgide)
export function groupOffset(lanes, twoWay, w = LANE_WIDTH_M) {
  return twoWay ? Math.max(1, lanes | 0) * w / 2 : 0;
}

// OSM sınıfına göre yaklaşık asfalt genişliği (m)
const CLASS_WIDTH = { motorway: 14, trunk: 12, primary: 11, secondary: 9.5, tertiary: 8.5, unclassified: 7, residential: 7,
  living_street: 5.5, service: 4.5, track: 3.5 };

// Sınıf genişliği, en az `lanesAcross` şeridi taşıyacak kadar (motorda kavşak çizim yarıçapı için)
export function classWidth(highway, lanesAcross = 1) {
  return Math.max(CLASS_WIDTH[String(highway ?? '').replace('_link', '')] ?? 6.5, Math.max(1, lanesAcross) * LANE_WIDTH_M + 0.6);
}

// Çizilen asfalt genişliği: etiket (ya da Mapbox çizim genişliği) / sınıf genişliği; ama her durumda
// simülasyondaki toplam şerit sayısını taşıyacak kadar geniş (aksi halde yan şeritteki araç asfaltın dışında kalır).
export function roadWidth(p) {
  const hw = (p?.highway ?? p?.class ?? '').replace('_link', '');
  const w = Number(p?.width);
  const base = Number.isFinite(w) && w > 0 && w < 60 ? w : (CLASS_WIDTH[hw] ?? 6.5);
  const dir = onewayDirection(p ?? {});
  // Çift yönde her yön orta çizginin kendi tarafında: asimetrik yolda (ör. ileri 3 / geri 2) genişlik,
  // şeridi fazla olan yönün iki katıdır; tek yönde şeritler ortalanır.
  const across = dir === 0
    ? 2 * Math.max(directionLanes(p ?? {}, false, true).lanes, directionLanes(p ?? {}, false, false).lanes)
    : directionLanes(p ?? {}, true, dir > 0).lanes;
  return Math.max(base, across * LANE_WIDTH_M + 0.6);
}
