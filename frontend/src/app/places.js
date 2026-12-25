// Hazır konumlar ve seçilen alanın adlandırılması (tarayıcıya bağlı değil; testlerde doğrudan yüklenir).
export const PRESET_LOCATIONS = [
  { name: 'Fatih, Balat, İstanbul', short: 'İstanbul / Balat', lat: 41.0295, lon: 28.9485, zoom: 17 },
  { name: 'Kadıköy, Moda, İstanbul', short: 'İstanbul / Moda', lat: 40.9855, lon: 29.0275, zoom: 17 },
  { name: 'Sultanahmet, İstanbul', short: 'İstanbul / Sultanahmet', lat: 41.0055, lon: 28.9765, zoom: 17 },
];

// Seçilen alanın adı: yüklü bölge kullanıcı adıyla kaydedildiyse o ad korunur; hazır konumlardan birine
// 3 km'den yakınsa onun adı, değilse koordinat yazılır. (Önceden her seçimde yüklü bölgenin adı, ör. "Balat", yazılıyordu.)
export function areaPlaceName(ring, loadedName) {
  if (!ring?.length) return loadedName;
  if (!PRESET_LOCATIONS.some(p => p.short === loadedName)) return loadedName;
  const pts = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring; // kapanış noktası ağırlığı kaydırmasın
  const lon = pts.reduce((a, p) => a + p[0], 0) / pts.length, lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  return placeNameAt(lat, lon);
}

// Bir noktanın adı: 3 km içindeki hazır konum, yoksa koordinat
export function placeNameAt(lat, lon) {
  const near = PRESET_LOCATIONS.map(p => ({ p, m: Math.hypot((p.lon - lon) * 111320 * Math.cos(lat * Math.PI / 180), (p.lat - lat) * 111320) }))
    .sort((x, y) => x.m - y.m)[0];
  return near.m <= 3000 ? near.p.short : `Özel alan (${lat.toFixed(3)}, ${lon.toFixed(3)})`;
}
