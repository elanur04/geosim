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

// Deneyin ana kolu: yalnız özgün OSM binaları; Mapbox ekleri, yapay zekâ ve elle çizilenler ayıklanır (QA-13).
// Hem arayüzdeki deney hem scripts/run-experiment.mjs bu kuralı kullanır.
export const originalOsmBuildings = (list) => list.filter((b) => b.properties?.source === 'osm' && b.properties?.geometry_source !== 'mapbox_vector' && !b.properties?.osm_fallback);
