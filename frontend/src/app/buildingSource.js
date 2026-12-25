// Bina kaynağı: OSM (Mapbox eki dahil), elle çizilen ya da yapay zekâ tespiti (Roboflow, GeoAI, DINOv3 ...)
export function buildingSource(properties) {
  const source = properties?.source;
  if (source === 'osm') return 'osm';
  if (source === 'manual') return 'manual';
  return 'ai';
}

// Simülasyon / 3B görünüm: yapay zekâ tespitleri gösterilmez; OSM, Mapbox eki ve elle çizilen binalar kalır
export function withoutAiBuildings(list) {
  return (list ?? []).filter(b => (b.properties?._source ?? buildingSource(b.properties ?? {})) !== 'ai');
}
