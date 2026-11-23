// Kör referans çizimi: yalnızca arşivlenmiş ham görüntü gösterilir; OSM ve model çıktıları gizlidir.
import React, { useEffect, useState } from 'react';
import { referenceBuildings, referenceCollection } from './referenceCoordinates';
import { Button, Check, Detail, Field, Note, Panel, Pill, Progress, downloadFile } from '../../app/ui';

const TARGET_BUILDINGS = 100;
const pct = v => `%${(v * 100).toFixed(1)}`;

export default function ReferenceAnnotator({ manifest, backendUrl, onClose, onReport }) {
  const [buildings, setBuildings] = useState([]), [points, setPoints] = useState([]);
  const [history, setHistory] = useState([]), [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('select'), [complete, setComplete] = useState(false);
  const [revision, setRevision] = useState(0), [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true), [error, setError] = useState(''), [report, setReport] = useState(null), [zoom, setZoom] = useState(1);
  const [thresholdReport, setThresholdReport] = useState(null);
  const [review, setReview] = useState({ dataset_role: 'unassigned' });
  const [width, height] = manifest.image_size;

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`${backendUrl}/api/references/${manifest.id}`, { signal: controller.signal });
        if (response.status === 404) return;
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Referans yüklenemedi.');
        setBuildings(referenceBuildings(data.collection, manifest)); setRevision(data.revision);
        setComplete(data.collection.meta.reference_complete === true);
        setReview(data.collection.meta);
      } catch (e) { if (e.name !== 'AbortError') setError(e.message); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    })();
    return () => controller.abort();
  }, [manifest, backendUrl]);

  const invalidate = () => { setDirty(true); setReport(null); setThresholdReport(null); };
  const change = next => {
    setHistory(h => [...h, { buildings, complete }]); setBuildings(next);
    setDirty(true); setComplete(false); setReport(null); setThresholdReport(null); setError('');
    setReview(r => ({ ...r, second_reviewer_fraction: 0, second_reviewer_area_fraction: 0, reviewed_at: null }));
  };
  const finish = () => {
    if (points.length < 3) { setError('Bir bina sınırı için en az üç köşe seçin.'); return; }
    if (mode === 'hole') change(buildings.map(b => (b.id === selected ? { ...b, rings: [...b.rings, points] } : b)));
    else {
      const id = `reference_${crypto.randomUUID()}`;
      change([...buildings, { id, rings: [points] }]); setSelected(id);
    }
    setMode('select'); setPoints([]);
  };
  const save = async () => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${backendUrl}/api/references/${manifest.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, collection: referenceCollection(buildings, manifest, complete, review) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Referans kaydedilemedi.');
      setRevision(data.revision); setDirty(false); setHistory([]);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const evaluate = async (compare = false) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${backendUrl}/api/references/${manifest.id}/${compare ? 'compare-thresholds' : 'evaluate'}`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Ölçüm tamamlanamadı.');
      // Eşik karşılaştırmasında ana rapor, açık olan kaydın kendi eşiğine ait sonuçtur (ilk sonuç her zaman 0.25'tir)
      const main = compare ? (data.results.find(r => r.analysis_run_id === manifest.id) ?? data.results[0]) : data;
      setThresholdReport(compare ? data : null); setReport(main);
      onReport?.({ runId: manifest.id, provider: manifest.model_provider ?? null, report: main, thresholds: compare ? data : null,
        at: new Date().toISOString(), review });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const clickImage = event => {
    if (busy) return;
    if (mode === 'select') { setSelected(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    setPoints(p => [...p, [((event.clientX - rect.left) / rect.width) * width, ((event.clientY - rect.top) / rect.height) * height]]);
  };
  const undo = () => {
    const previous = history.at(-1); setBuildings(previous.buildings); setComplete(previous.complete);
    setHistory(h => h.slice(0, -1)); setDirty(true); setReport(null); setSelected(null);
  };
  const drawing = mode !== 'select';
  const setReviewField = (key, value) => { setReview(r => ({ ...r, [key]: value })); invalidate(); };

  return (
    <div className="gs-cols wide gs-reference-host">
      <div>
        <div className="gs-mapframe tall" style={{ overflow: 'auto', background: '#0b151b' }}>
          <svg aria-label="Sabit uydu görüntüsü ve elle çizilmiş bina sınırları" viewBox={`0 0 ${width} ${height}`} onClick={clickImage}
            style={{ width: `${zoom * 100}%`, height: 'auto', aspectRatio: `${width}/${height}`, minWidth: 600, display: 'block', cursor: drawing ? 'crosshair' : 'default' }}>
            <image href={`${backendUrl}/api/analysis-runs/${manifest.id}/image.png`} width={width} height={height} />
            {buildings.map(b => (
              <path key={b.id} d={b.rings.map(r => `M ${r.map(p => p.join(',')).join(' L ')} Z`).join(' ')} fillRule="evenodd"
                fill={b.id === selected ? '#f4cd6f40' : '#86e4b726'} stroke={b.id === selected ? '#f3cf7d' : '#a8f7ce'} strokeWidth={3 / zoom}
                onClick={ev => { if (mode === 'select') { ev.stopPropagation(); setSelected(b.id); } }} />
            ))}
            {points.length > 0 && <polyline points={points.map(p => p.join(',')).join(' ')} fill="none" stroke="#f4cd6f" strokeWidth={4 / zoom} pointerEvents="none" />}
            {points.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={5 / zoom} fill="#f4cd6f" pointerEvents="none" />)}
          </svg>
        </div>
        <div className="gs-buttonrow">
          <Button className={mode === 'building' ? 'chosen' : ''} disabled={busy} onClick={() => { setMode('building'); setPoints([]); }}>Poligon çiz</Button>
          <Button disabled={busy || !selected} onClick={() => { setMode('hole'); setPoints([]); }}>Avlu (boşluk) çiz</Button>
          {drawing && <>
            <Button primary={points.length >= 3} onClick={finish}>Sınırı tamamla ({points.length})</Button>
            <Button onClick={() => setPoints(p => p.slice(0, -1))}>Son noktayı geri al</Button>
            <Button onClick={() => { setMode('select'); setPoints([]); }}>Çizimi iptal et</Button>
          </>}
          <Button disabled={!selected || drawing} danger onClick={() => { change(buildings.filter(b => b.id !== selected)); setSelected(null); }}>Seçiliyi sil</Button>
          <Button disabled={!history.length} onClick={undo}>Geri al</Button>
          <Button onClick={() => setZoom(z => Math.min(4, z + 0.5))}>＋</Button>
          <Button onClick={() => setZoom(z => Math.max(0.5, z - 0.5))}>－</Button>
        </div>
        <p className="gs-footnote">Kaynak: arşivlenmiş uydu görüntüsü ({width} × {height} px). Çekim tarihi sağlayıcıdan bilinmiyor; arşivlenme: {new Date(manifest.captured_at).toLocaleString('tr-TR')}.</p>
      </div>
      <div>
        <Panel title="Referans oturumu">
          <Field label="Veri rolü">
            <select className="gs-input" value={review.dataset_role || 'unassigned'} onChange={e => setReviewField('dataset_role', e.target.value)}>
              <option value="unassigned">Henüz atanmadı / ön deneme</option>
              <option value="train">Eğitim</option><option value="development">D1 geliştirme</option><option value="test">Nihai test (T1–T3)</option>
            </select>
          </Field>
          <Detail label="Tamamlanan bina">{buildings.length} / yaklaşık {TARGET_BUILDINGS}</Detail>
          <Progress value={buildings.length / TARGET_BUILDINGS} />
          <Detail label="Kayıt" tone={dirty ? 'amber' : undefined}>{dirty ? 'Kaydedilmedi' : revision ? `Sürüm ${revision}` : 'Yeni oturum'}</Detail>
          <label className="gs-checkbox"><input type="checkbox" checked={complete} disabled={!buildings.length || drawing}
            onChange={ev => { setComplete(ev.target.checked); invalidate(); }} />Görüntüdeki tüm binaları işaretledim</label>
          {error && <Note tone="error">{error}</Note>}
          <div className="gs-buttonrow">
            <Button primary disabled={busy || drawing} onClick={save}>{busy ? 'İşleniyor…' : 'Referansı kaydet'}</Button>
            <Button disabled={drawing} onClick={() => downloadFile(`${manifest.id}-reference.geojson`, JSON.stringify(referenceCollection(buildings, manifest, complete, review), null, 2), 'application/geo+json')}>GeoJSON indir</Button>
            <Button disabled={busy || dirty || drawing} onClick={onClose}>Oturumu kapat</Button>
          </div>
        </Panel>
        <Panel title="Tekrar çizim denetimi">
          <Detail label="Örneklem">Rastgele %20</Detail>
          <Detail label="Bekleme süresi">En az 14 gün</Detail>
          <Detail label="Önceki çizim">Gizli</Detail>
          <Detail label="Uyum hedefi">Ort. IoU ≥ 0,85</Detail>
          <Field label="Kontrol eden"><input className="gs-input" value={review.second_reviewer ?? ''} onChange={e => setReviewField('second_reviewer', e.target.value)} /></Field>
          <div className="gs-inline">
            <Field label="Kontrol tarihi"><input className="gs-input" type="date" value={review.reviewed_at ?? ''} onChange={e => setReviewField('reviewed_at', e.target.value)} /></Field>
            <Field label="Bina oranı (0–1)"><input className="gs-input" type="number" min="0" max="1" step="0.01" value={review.second_reviewer_fraction ?? ''} onChange={e => setReviewField('second_reviewer_fraction', e.target.value)} /></Field>
          </div>
        </Panel>
        <Panel title="Ölçüm">
          <Check state={complete && !dirty && revision ? 'ok' : 'wait'} title="Referans tamam ve kayıtlı">Ölçüm ancak tüm görüntü işaretlendikten sonra yapılır</Check>
          <div className="gs-buttonrow">
            <Button disabled={busy || dirty || !complete || !revision} onClick={() => evaluate()}>OSM / YZ / hibrit F1 ölç</Button>
            <Button disabled={busy || dirty || !complete || !revision || review.dataset_role !== 'development'} onClick={() => evaluate(true)}>D1 eşiklerini karşılaştır</Button>
          </div>
          {report && <>
            {Object.entries(report.methods).map(([m, r]) => <Detail key={m} label={`${m.toUpperCase()} F1`}>{pct(r.f1)} · TP {r.tp} / FP {r.fp} / FN {r.fn}</Detail>)}
            <Detail label="Hibrit − OSM">{report.hybrid_minus_osm_f1_pp.toFixed(1)} puan</Detail>
            {thresholdReport && thresholdReport.results.map(r => <Detail key={r.analysis_run_id} label={`Eşik ${r.inference_confidence}`}>YZ F1 {pct(r.methods.ai.f1)}</Detail>)}
            {!report.advisor_review_requirement_met && <Note tone="warning">Formdaki %20 tekrar çizim kontrolü henüz kaydedilmedi.</Note>}
            <Pill>Sonuçlar Doğruluk analizi ekranına aktarıldı</Pill>
          </>}
        </Panel>
      </div>
    </div>
  );
}
