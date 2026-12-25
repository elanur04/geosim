import React, { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Check, Detail, Empty, Note, Panel, Pill } from '../app/ui';
import { BACKEND_URL, fmt } from '../app/constants';
import { useAnalysisRuns, runLabel } from './Screen10Reference';

const ARTIFACT_LABELS = {
  'image.png': 'Ham uydu görüntüsü', 'osm.geojson': 'OSM / vektör kaynak katmanı', 'ai.geojson': 'Ham model tespitleri',
  'model-output.json': 'Ham model çıktısı', 'hybrid.geojson': 'Bina + yol katmanları', 'ai-raw.geojson': 'Yinelenenler ayıklanmamış ham tespitler',
  'manifest.json': 'Parametreler, kod sürümü, kaynaklar',
};
const countOf = (c, type) => c?.features?.filter(f => f.properties?.type === type).length ?? 0;

function useRevisions(region) {
  const [items, setItems] = useState([]);
  const load = useCallback(async () => {
    if (!region) { setItems([]); return; }
    const revs = Array.from({ length: Math.min(region.revision, 8) }, (_, i) => region.revision - i);
    const out = await Promise.all(revs.map(async rev => {
      try {
        const r = await fetch(`${BACKEND_URL}/api/regions/${region.id}?revision=${rev}`);
        return r.ok ? await r.json() : null;
      } catch { return null; }
    }));
    setItems(out.filter(Boolean));
  }, [region]);
  useEffect(() => { load(); }, [load]);
  return items;
}

export default function Screen14Archive() {
  const ws = useWorkspace();
  const e = ws.editor;
  const revisions = useRevisions(e.region);
  const { runs, refresh } = useAnalysisRuns();
  const [status, setStatus] = useState(null);
  const [runId, setRunId] = useState(ws.meta?.analysis_run_id ?? '');
  const [manifest, setManifest] = useState(null);
  const [diff, setDiff] = useState(null);

  useEffect(() => {
    const c = new AbortController();
    fetch(`${BACKEND_URL}/model-status`, { signal: c.signal }).then(r => r.json()).then(setStatus).catch(() => setStatus(false));
    return () => c.abort();
  }, []);
  useEffect(() => { if (!runId && runs.length) setRunId(runs[0].id); }, [runs, runId]);
  useEffect(() => {
    if (!runId) { setManifest(null); return undefined; }
    const c = new AbortController();
    fetch(`${BACKEND_URL}/api/analysis-runs/${runId}`, { signal: c.signal }).then(r => (r.ok ? r.json() : null)).then(setManifest).catch(() => {});
    return () => c.abort();
  }, [runId]);

  const describeChange = (rev, i) => {
    const prev = revisions[i + 1];
    if (!prev) return rev.revision === 1 ? 'İlk kayıt' : 'Önceki sürüm listede yok';
    const db = countOf(rev.collection, 'building') - countOf(prev.collection, 'building');
    const dr = countOf(rev.collection, 'road') - countOf(prev.collection, 'road');
    const parts = [];
    if (db) parts.push(`${db > 0 ? '+' : ''}${db} bina`);
    if (dr) parts.push(`${dr > 0 ? '+' : ''}${dr} yol`);
    return parts.join(' · ') || 'Geometri/özellik düzenlemesi';
  };
  const openAsCopy = rev => { e.replaceCollection(rev.collection); ws.notify(`Sürüm ${fmt.version(rev.revision)} düzenleyiciye kopya olarak açıldı; kaydedince yeni sürüm oluşur.`); ws.setScreen(4); };
  const artifacts = manifest ? Object.entries(manifest.artifacts) : [];
  const osmOriginal = manifest?.osm_layer_source === 'original_osm';
  const yolo = status?.providers?.find(p => p.provider === 'yolo'), dino = status?.providers?.find(p => p.provider === 'dinov3');

  return (
    <div className="gs-cols wide">
      <div>
        <Panel title="Çalışma alanı sürümleri" action={diff && <Button small onClick={() => setDiff(null)}>Karşılaştırmayı kapat</Button>}>
          {e.region ? (
            <div className="gs-tablewrap">
              <table>
                <thead><tr><th>Sürüm</th><th>Değişiklik</th><th>Zaman</th><th>Bina / yol</th><th>İşlem</th></tr></thead>
                <tbody>
                  {revisions.map((rev, i) => (
                    <tr key={rev.revision}>
                      <td>{fmt.version(rev.revision)}{i === 0 ? ' · aktif' : ''}</td>
                      <td>{describeChange(rev, i)}</td>
                      <td>{fmt.date(rev.updated_at)}</td>
                      <td>{countOf(rev.collection, 'building')} / {countOf(rev.collection, 'road')}</td>
                      <td>{i === 0 ? <Pill>Etkin</Pill> : <>
                        <button type="button" className="gs-linkbtn" onClick={() => setDiff({ a: revisions[0], b: rev })}>Karşılaştır ↗</button>{' · '}
                        <button type="button" className="gs-linkbtn" disabled={e.dirty} onClick={() => openAsCopy(rev)}>Kopya olarak aç ↗</button>
                      </>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty action={<Button onClick={() => ws.setScreen(4)}>Düzenleyicide kaydet</Button>}>Etkin çalışma alanı henüz kaydedilmedi. İlk kayıtla birlikte sürüm geçmişi başlar.</Empty>}
          {diff && <Note>{fmt.version(diff.b.revision)} → {fmt.version(diff.a.revision)}: bina {countOf(diff.b.collection, 'building')} → {countOf(diff.a.collection, 'building')}, yol {countOf(diff.b.collection, 'road')} → {countOf(diff.a.collection, 'road')}. Kapsam onayı: {diff.a.quality?.coverage_reviewed ? 'var' : 'yok'}.</Note>}
        </Panel>
        <Panel title="Tekrar üretim paketi" action={
          <select className="gs-input" style={{ maxWidth: 340 }} value={runId} onChange={ev => setRunId(ev.target.value)} aria-label="Analiz kaydı">
            {runs.map(r => <option key={r.id} value={r.id}>{runLabel(r)}{r.status !== 'complete' ? ' · eksik' : ''}</option>)}
          </select>}>
          {manifest ? (
            <div className="gs-tablewrap">
              <table>
                <thead><tr><th>Dosya / kaynak</th><th>İçerik</th><th>Doğrulama</th><th /></tr></thead>
                <tbody>
                  {artifacts.map(([name, info]) => (
                    <tr key={name}>
                      <td>{name}</td><td>{ARTIFACT_LABELS[name] ?? 'Arşiv bileşeni'}</td>
                      <td>{name === 'osm.geojson' && !osmOriginal ? <Pill tone="amber">Özgün OSM eksik</Pill> : <Pill title={info.sha256}>SHA-256 · {info.sha256.slice(0, 8)}</Pill>}</td>
                      <td><a className="gs-linkbtn" href={`${BACKEND_URL}/api/analysis-runs/${manifest.id}/${name}`} target="_blank" rel="noreferrer">İndir ↗</a></td>
                    </tr>
                  ))}
                  <tr><td>manifest.json</td><td>{ARTIFACT_LABELS['manifest.json']}</td><td><Pill tone={manifest.status === 'complete' ? undefined : 'amber'}>{manifest.status === 'complete' ? 'Arşivde · eksiksiz' : 'Arşivde · kısmi'}</Pill></td>
                    <td><a className="gs-linkbtn" href={`${BACKEND_URL}/api/analysis-runs/${manifest.id}`} target="_blank" rel="noreferrer">İndir ↗</a></td></tr>
                </tbody>
              </table>
            </div>
          ) : <Empty action={<Button small onClick={refresh}>Arşivi yenile</Button>}>Arşivlenmiş analiz bulunamadı.</Empty>}
        </Panel>
        <Note>Görüntü tarihi sağlayıcıda yoksa "bilinmiyor" gösterilir. Arşivleme tarihi, görüntünün çekim tarihi yerine kullanılmaz.{manifest ? ` Bu kayıt: çekim ${manifest.imagery_acquisition_date ?? 'bilinmiyor'} · arşiv ${fmt.date(manifest.captured_at)}${manifest.imagery_source ? ` · uydu ${manifest.imagery_source === 'esri' ? 'Esri' : 'Mapbox'}` : ''}.` : ''}</Note>
      </div>
      <div>
        <Panel title="Servis & çevrimdışı durum">
          <Detail label="Sunucu" tone={status === false ? 'red' : undefined}>{status === null ? 'Kontrol ediliyor' : status ? 'Erişilebilir' : 'Erişilemiyor'}</Detail>
          <Detail label="Uydu kaynağı">{status?.mapbox_configured ? `Mapbox${ws.basemap === 'esri' ? ' (Esri yedek)' : ''} / arşiv` : 'Arşiv'}</Detail>
          <Detail label="OSM / Overpass" tone={ws.meta?.osm_source_error ? 'red' : undefined}>{ws.meta ? (ws.meta.osm_source_error ? 'Erişim hatası' : ws.meta.osm_from_snapshot ? 'Anlık kopyadan' : 'Canlı') : '—'}</Detail>
          <Detail label="Bulut model">{status?.roboflow?.ready ? 'Yapılandırıldı' : 'Anahtar yok'}</Detail>
          <Detail label="Yerel model (DINOv3s)">{dino?.ready ? 'Ağırlık hazır' : 'Ağırlık yok'}</Detail>
          <Detail label="İnce ayarlı YOLO">{yolo?.ready ? 'Ağırlık hazır' : 'Henüz eğitilmedi'}</Detail>
          <Detail label="İşlem hattı">{status?.pipeline_version ?? '—'}</Detail>
          <Button primary block disabled={!manifest} onClick={async () => {
            const run = runs.find(r => r.id === manifest.id);
            if (await ws.openArchive(manifest, run ? runLabel(run).split(' · ')[0] : undefined)) ws.setScreen(2);
          }}>Arşiv kopyasını aç (internetsiz)</Button>
          <Button block disabled={!manifest || ws.isAnalyzing} onClick={() => {
            const run = runs.find(r => r.id === manifest.id);
            ws.analyze({ lat: manifest.request.latitude, lon: manifest.request.longitude, zoom: manifest.request.zoom,
              name: run ? runLabel(run).split(' · ')[0] : undefined });
            ws.setScreen(3);
          }}>Aynı bölgeyi canlı yeniden analiz et</Button>
        </Panel>
        <Panel title="Paylaşım kapsamı">
          <Check title="Kod, betikler, manifestler">Açık kaynak paketine dahil</Check>
          <Check title="OSM verisi">ODbL bilgisiyle</Check>
          <Check state="warn" title="Ham görüntü / referans">Sağlayıcı koşullarına bağlı</Check>
          <Detail label="Model çerçevesi">AGPL-3.0 bilgisi</Detail>
        </Panel>
      </div>
    </div>
  );
}
