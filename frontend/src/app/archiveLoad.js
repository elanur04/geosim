// Arşivlenmiş analizi internetsiz açar: kayıtlı bina + yol dosyası indirilir, sağlama toplamı manifestle
// karşılaştırılır ve aynı analiz kimliğiyle çalışma alanına verilir. Model ya da harita servisi çağrılmaz.
export async function loadArchivedRun(backendUrl, manifest, fetcher = fetch) {
  const expected = manifest.artifacts?.['hybrid.geojson']?.sha256;
  if (!expected) throw new Error('Bu kayıtta harita dosyası yok.');
  const response = await fetcher(`${backendUrl}/api/analysis-runs/${manifest.id}/hybrid.geojson`);
  if (!response.ok) throw new Error('Arşiv dosyası okunamadı.');
  const bytes = await response.arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (digest !== expected) throw new Error('Arşiv dosyası manifestle uyuşmuyor (değiştirilmiş ya da bozuk); açılmadı.');
  const data = JSON.parse(new TextDecoder().decode(bytes));
  const request = manifest.request ?? {};
  return {
    ...data,
    meta: { ...data.meta, analysis_run_id: manifest.id, from_archive: true,
      osm_layer_source: manifest.osm_layer_source ?? data.meta?.osm_layer_source ?? null,
      model_provider: request.model_provider ?? null, model_id: manifest.model_id ?? null,
      // Canlı analizle aynı alanlar manifestten doldurulur; yoksa hibrit analiz ekranı taramayı yapılmamış sanıyor
      center: { lat: request.latitude, lon: request.longitude }, zoom: request.zoom, confidence: request.confidence ?? null,
      ai_scan_scale: request.include_ai ? (manifest.image_size?.[0] ?? 1280) / 1280 : null,
      osm_timestamp: manifest.osm_timestamp ?? null,
      osm_input_complete: manifest.osm_layer_source === 'original_osm' || !!manifest.osm_mvt_status?.complete,
      roboflow_error: manifest.errors?.roboflow_error ?? null,
      tile_size: manifest.tile_size ?? null, tile_overlap: manifest.tile_overlap ?? null,
      tiles: manifest.tiles ?? null, failed_tiles: manifest.errors?.failed_tiles ?? manifest.failed_tiles ?? 0 },
  };
}
