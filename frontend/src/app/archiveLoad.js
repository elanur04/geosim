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
  return {
    ...data,
    meta: { ...data.meta, analysis_run_id: manifest.id, from_archive: true,
      osm_layer_source: manifest.osm_layer_source ?? data.meta?.osm_layer_source ?? null,
      model_provider: manifest.request?.model_provider ?? null, model_id: manifest.model_id ?? null,
      tiles: manifest.tiles ?? null, failed_tiles: manifest.failed_tiles ?? 0 },
  };
}
