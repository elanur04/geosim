// OSM `highway` etiketinin Türkçe karşılığı (adı olmayan yollar, ipuçları ve özellik panelleri için).
export const HIGHWAY_TR = {
  motorway: 'Otoyol', trunk: 'Ekspres yol', primary: 'Ana cadde', secondary: 'Cadde', tertiary: 'Bağlantı yolu',
  residential: 'Sokak', service: 'Servis yolu', unclassified: 'Yerel yol', living_street: 'Yaya öncelikli sokak',
  pedestrian: 'Yaya yolu', footway: 'Yaya yolu', path: 'Patika', cycleway: 'Bisiklet yolu', track: 'Toprak yol', steps: 'Merdiven',
  street: 'Sokak', street_limited: 'Kısıtlı sokak', road: 'Yol',
  primary_link: 'Ana cadde bağlantısı', secondary_link: 'Cadde bağlantısı', tertiary_link: 'Bağlantı kolu',
  motorway_link: 'Otoyol bağlantısı', trunk_link: 'Ekspres yol bağlantısı',
};

export const roadClassLabel = value => (value ? HIGHWAY_TR[value] ?? String(value).replaceAll('_', ' ') : 'Yol');
