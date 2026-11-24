// Kör referans çizimi: yalnızca arşivlenmiş ham görüntü gösterilir; OSM ve model çıktıları gizlidir.
// 1. tur kilitlendikten sonra sabit tohumlu %20 örneklem üzerinde gizli 2. tur tekrar çizim ve IoU denetimi desteklenir (QA-15/16).
import React, { useEffect, useMemo, useState } from 'react';
import {
  buildingPixelCentroid, computeRedrawAudit, referenceBuildings, referenceCollection, selectRedrawSample,
} from './referenceCoordinates';
import { Button, Check, Detail, Field, Note, Panel, Pill, Progress, downloadFile } from '../../app/ui';

const TARGET_BUILDINGS = 100;
const pct = v => (Number.isFinite(v) ? `%${(v * 100).toFixed(1)}` : '—');
const draftKey = id => `geosim.refDraft.${id}`;

export default function ReferenceAnnotator({ manifest, backendUrl, onClose, onReport, onInvalidate, onDirtyChange }) {
  const [buildings, setBuildings] = useState([]), [points, setPoints] = useState([]);
  const [history, setHistory] = useState([]), [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('select'), [complete, setComplete] = useState(false);
  const [revision, setRevision] = useState(0), [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true), [error, setError] = useState(''), [report, setReport] = useState(null), [zoom, setZoom] = useState(1);
  const [thresholdReport, setThresholdReport] = useState(null);
  const [review, setReview] = useState({ dataset_role: 'unassigned', window_id: '' });
  // QA-15: Gizli 2. tur tekrar çizim katmanı (önceki çizimler gizlenir)
  const [redrawMode, setRedrawMode] = useState(false);
  const [redrawBuildings, setRedrawBuildings] = useState([]);
  const [redrawSelected, setRedrawSelected] = useState(null);
  const [redrawResult, setRedrawResult] = useState(null);
  const [width, height] = manifest.image_size;

  // QA-16: Kaydedilmemiş durum değişince üst ekrana ve tarayıcıya bildir
  useEffect(() => {
    onDirtyChange?.(dirty);
    if (!dirty) return undefined;
    const onUnload = ev => { ev.preventDefault(); ev.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty, onDirtyChange]);

  // Taslağı yerel depolamada yedekle (QA-16)
  useEffect(() => {
    if (!dirty) return;
    try { localStorage.setItem(draftKey(manifest.id), JSON.stringify({ buildings, complete, review, savedAt: new Date().toISOString() })); }
    catch { /* depolama kapalı */ }
  }, [dirty, buildings, complete, review, manifest.id]);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`${backendUrl}/api/references/${manifest.id}`, { signal: controller.signal });
        if (response.status === 404) {
          // Yerel kurtarılabilir taslak varsa geri yükle
          try {
            const draft = JSON.parse(localStorage.getItem(draftKey(manifest.id)));
            if (draft?.buildings?.length) {
              setBuildings(draft.buildings); setComplete(!!draft.complete); setReview(draft.review ?? { dataset_role: 'unassigned' }); setDirty(true);
            }
          } catch { /* yok */ }
          return;
        }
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

  const invalidate = () => {
    setDirty(true); setReport(null); setThresholdReport(null);
    onInvalidate?.(); // QA-16: paylaşılan ws.evaluation eski F1'i temizle
  };
  const change = next => {
    setHistory(h => [...h, { buildings, complete }]); setBuildings(next);
    setDirty(true); setComplete(false); setReport(null); setThresholdReport(null); setError('');
    setReview(r => ({ ...r, second_reviewer_fraction: 0, second_reviewer_area_fraction: 0, reviewed_at: null, redraw_mean_iou: null }));
    onInvalidate?.();
  };
  const finish = () => {
    if (points.length < 3) { setError('Bir bina sınırı için en az üç köşe seçin.'); return; }
    if (redrawMode) {
      if (mode === 'hole') setRedrawBuildings(bs => bs.map(b => (b.id === redrawSelected ? { ...b, rings: [...b.rings, points] } : b)));
      else {
        const id = `redraw_${crypto.randomUUID()}`;
        setRedrawBuildings(bs => [...bs, { id, rings: [points] }]); setRedrawSelected(id);
      }
      setMode('select'); setPoints([]);
      return;
    }
    if (mode === 'hole') change(buildings.map(b => (b.id === selected ? { ...b, rings: [...b.rings, points] } : b)));
    else {
      const id = `reference_${crypto.randomUUID()}`;
      change([...buildings, { id, rings: [points] }]); setSelected(id);
    }
    setMode('select'); setPoints([]);
  };

  const save = async (overrideReview = null) => {
    setBusy(true); setError('');
    const activeReview = overrideReview ?? review;
    try {
      const response = await fetch(`${backendUrl}/api/references/${manifest.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, collection: referenceCollection(buildings, manifest, complete, activeReview) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Referans kaydedilemedi.');
      setRevision(data.revision); setDirty(false); setHistory([]);
      try { localStorage.removeItem(draftKey(manifest.id)); } catch { /* yok */ }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const evaluate = async (compare = false) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${backendUrl}/api/references/${manifest.id}/${compare ? 'compare-thresholds' : 'evaluate'}`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Ölçüm tamamlanamadı.');
      const main = compare ? (data.results.find(r => r.analysis_run_id === manifest.id) ?? data.results[0]) : data;
      setThresholdReport(compare ? data : null); setReport(main);
      onReport?.({
        runId: manifest.id,
        provider: manifest.model_provider ?? null,
        windowId: review.window_id || null,
        report: main,
        thresholds: compare ? data : null,
        at: new Date().toISOString(),
        review,
      });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // QA-15: 1. turu tarih damgası + sabit tohumlu %20 örneklem ile kilitle
  const lockFirstPass = async () => {
    if (!complete || !buildings.length) { setError('1. turu kilitlemek için tüm binaları işaretleyin.'); return; }
    const sampleIds = selectRedrawSample(buildings, 0.2, 2026);
    const nextReview = { ...review, first_pass_locked_at: new Date().toISOString(), redraw_sample_ids: sampleIds };
    setReview(nextReview);
    await save(nextReview);
  };

  // QA-15: 2. tur kör tekrar çizimden gerçek IoU ve bina/alan oranlarını hesapla
  const finishRedrawAudit = async () => {
    const sampleIds = review.redraw_sample_ids?.length ? review.redraw_sample_ids : selectRedrawSample(buildings, 0.2, 2026);
    if (!redrawBuildings.length) { setError('Önce en az bir örneklem binasını 2. turda çizin.'); return; }
    const audit = computeRedrawAudit(buildings, sampleIds, redrawBuildings);
    const today = new Date().toISOString().slice(0, 10);
    const elapsedDays = review.first_pass_locked_at
      ? Math.floor((Date.now() - new Date(review.first_pass_locked_at).getTime()) / 86400000)
      : 0;
    const nextReview = {
      ...review,
      redraw_sample_ids: sampleIds,
      redraw_mean_iou: Number(audit.meanIoU?.toFixed(4) ?? 0),
      redraw_elapsed_days: elapsedDays,
      second_reviewer_fraction: Number(audit.buildingFraction.toFixed(4)),
      second_reviewer_area_fraction: Number(audit.areaFraction.toFixed(4)),
      second_reviewer: review.second_reviewer?.trim() || 'Yürütücü (kör 2. tur)',
      reviewed_at: review.reviewed_at || today,
    };
    setRedrawResult({ ...audit, elapsedDays });
    setReview(nextReview);
    setRedrawMode(false);
    setPoints([]); setMode('select');
    invalidate();
  };

  const samplePins = useMemo(() => {
    const ids = new Set(review.redraw_sample_ids ?? []);
    return buildings.filter(b => ids.has(b.id)).map((b, idx) => ({ id: b.id, idx: idx + 1, c: buildingPixelCentroid(b.rings) }));
  }, [buildings, review.redraw_sample_ids]);

  const clickImage = event => {
    if (busy) return;
    if (mode === 'select') {
      if (redrawMode) setRedrawSelected(null); else setSelected(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setPoints(p => [...p, [((event.clientX - rect.left) / rect.width) * width, ((event.clientY - rect.top) / rect.height) * height]]);
  };
  const undo = () => {
    const previous = history.at(-1); setBuildings(previous.buildings); setComplete(previous.complete);
    setHistory(h => h.slice(0, -1)); setDirty(true); setReport(null); setSelected(null); onInvalidate?.();
  };
  const drawing = mode !== 'select';
  const setReviewField = (key, value) => { setReview(r => ({ ...r, [key]: value })); invalidate(); };
  const visibleBuildings = redrawMode ? redrawBuildings : buildings;
  const activeSelected = redrawMode ? redrawSelected : selected;

  return (
    <div className="gs-cols wide gs-reference-host">
      <div>
        <div className="gs-mapframe tall" style={{ overflow: 'auto', background: '#0b151b' }}>
          <svg aria-label="Sabit uydu görüntüsü ve elle çizilmiş bina sınırları" viewBox={`0 0 ${width} ${height}`} onClick={clickImage}
            style={{ width: `${zoom * 100}%`, height: 'auto', aspectRatio: `${width}/${height}`, minWidth: 600, display: 'block', cursor: drawing ? 'crosshair' : 'default' }}>
            <image href={`${backendUrl}/api/analysis-runs/${manifest.id}/image.png`} width={width} height={height} />
            {/* Kör 2. turda 1. tur poligonları tamamen gizlenir; yalnızca örneklem merkez işaretleri gösterilir */}
            {redrawMode && samplePins.map(pin => (
              <g key={pin.id} pointerEvents="none">
                <circle cx={pin.c[0]} cy={pin.c[1]} r={9 / zoom} fill="#e0a062cc" stroke="#111" strokeWidth={2 / zoom} />
                <text x={pin.c[0]} y={pin.c[1] + 3 / zoom} textAnchor="middle" fontSize={10 / zoom} fill="#111" fontWeight="700">{pin.idx}</text>
              </g>
            ))}
            {visibleBuildings.map(b => (
              <path key={b.id} d={b.rings.map(r => `M ${r.map(p => p.join(',')).join(' L ')} Z`).join(' ')} fillRule="evenodd"
                fill={b.id === activeSelected ? '#f4cd6f40' : redrawMode ? '#5aa7d633' : '#86e4b726'}
                stroke={b.id === activeSelected ? '#f3cf7d' : redrawMode ? '#75c8f4' : '#a8f7ce'} strokeWidth={3 / zoom}
                onClick={ev => { if (mode === 'select') { ev.stopPropagation(); if (redrawMode) setRedrawSelected(b.id); else setSelected(b.id); } }} />
            ))}
            {points.length > 0 && <polyline points={points.map(p => p.join(',')).join(' ')} fill="none" stroke="#f4cd6f" strokeWidth={4 / zoom} pointerEvents="none" />}
            {points.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={5 / zoom} fill="#f4cd6f" pointerEvents="none" />)}
          </svg>
        </div>
        <div className="gs-buttonrow">
          <Button className={mode === 'building' ? 'chosen' : ''} disabled={busy} onClick={() => { setMode('building'); setPoints([]); }}>
            {redrawMode ? '2. tur poligon çiz' : 'Poligon çiz'}
          </Button>
          <Button disabled={busy || !activeSelected} onClick={() => { setMode('hole'); setPoints([]); }}>Avlu (boşluk) çiz</Button>
          {drawing && <>
            <Button primary={points.length >= 3} onClick={finish}>Sınırı tamamla ({points.length})</Button>
            <Button onClick={() => setPoints(p => p.slice(0, -1))}>Son noktayı geri al</Button>
            <Button onClick={() => { setMode('select'); setPoints([]); }}>Çizimi iptal et</Button>
          </>}
          <Button disabled={!activeSelected || drawing} danger onClick={() => {
            if (redrawMode) { setRedrawBuildings(bs => bs.filter(b => b.id !== redrawSelected)); setRedrawSelected(null); }
            else { change(buildings.filter(b => b.id !== selected)); setSelected(null); }
          }}>Seçiliyi sil</Button>
          {!redrawMode && <Button disabled={!history.length} onClick={undo}>Geri al</Button>}
          <Button onClick={() => setZoom(z => Math.min(4, z + 0.5))}>＋</Button>
          <Button onClick={() => setZoom(z => Math.max(0.5, z - 0.5))}>－</Button>
        </div>
        <p className="gs-footnote">Kaynak: arşivlenmiş uydu görüntüsü ({width} × {height} px). Çekim tarihi sağlayıcıdan bilinmiyor; arşivlenme: {new Date(manifest.captured_at).toLocaleString('tr-TR')}.</p>
      </div>
      <div>
        <Panel title="Referans oturumu">
          <div className="gs-inline">
            <Field label="Veri rolü">
              <select className="gs-input" value={review.dataset_role || 'unassigned'} onChange={e => setReviewField('dataset_role', e.target.value)}>
                <option value="unassigned">Henüz atanmadı / ön deneme</option>
                <option value="train">Eğitim</option><option value="development">D1 geliştirme</option><option value="test">Nihai test (T1–T3)</option>
              </select>
            </Field>
            <Field label="Pencere kimliği">
              <select className="gs-input" value={review.window_id || ''} onChange={e => setReviewField('window_id', e.target.value)}>
                <option value="">Atanmadı</option><option value="D1">D1</option><option value="T1">T1</option><option value="T2">T2</option><option value="T3">T3</option>
              </select>
            </Field>
          </div>
          <Detail label="Tamamlanan bina">{buildings.length} / yaklaşık {TARGET_BUILDINGS}</Detail>
          <Progress value={buildings.length / TARGET_BUILDINGS} />
          <Detail label="Kayıt" tone={dirty ? 'amber' : undefined}>{dirty ? 'Kaydedilmedi' : revision ? `Sürüm ${revision}` : 'Yeni oturum'}</Detail>
          <label className="gs-checkbox"><input type="checkbox" checked={complete} disabled={!buildings.length || drawing || redrawMode}
            onChange={ev => { setComplete(ev.target.checked); invalidate(); }} />Görüntüdeki tüm binaları işaretledim</label>
          {error && <Note tone="error">{error}</Note>}
          <div className="gs-buttonrow">
            <Button primary disabled={busy || drawing || redrawMode} onClick={() => save()}>{busy ? 'İşleniyor…' : 'Referansı kaydet'}</Button>
            <Button disabled={drawing} onClick={() => downloadFile(`${manifest.id}-reference.geojson`, JSON.stringify(referenceCollection(buildings, manifest, complete, review), null, 2), 'application/geo+json')}>GeoJSON indir</Button>
            <Button disabled={busy || dirty || drawing || redrawMode} onClick={onClose}>Oturumu kapat</Button>
          </div>
        </Panel>
        <Panel title="Tekrar çizim denetimi (kör 2. tur)">
          <Detail label="1. tur kilidi">{review.first_pass_locked_at ? new Date(review.first_pass_locked_at).toLocaleDateString('tr-TR') : 'Henüz kilitlenmedi'}</Detail>
          <Detail label="Örneklem (%20)">{review.redraw_sample_ids?.length ? `${review.redraw_sample_ids.length} bina` : 'Kilit sonrası seçilir'}</Detail>
          <Detail label="Hesaplanan ort. IoU" tone={review.redraw_mean_iou != null ? (review.redraw_mean_iou >= 0.85 ? 'green' : 'amber') : undefined}>
            {review.redraw_mean_iou != null ? `${review.redraw_mean_iou.toFixed(3)} (hedef ≥ 0,85)` : 'Henüz ölçülmedi'}
          </Detail>
          {review.redraw_elapsed_days != null && (
            <Detail label="1.–2. tur aralığı" tone={review.redraw_elapsed_days >= 14 ? 'green' : 'amber'}>
              {review.redraw_elapsed_days} gün (hedef ≥ 14 gün)
            </Detail>
          )}
          <div className="gs-buttonrow">
            {!redrawMode ? (
              <>
                <Button small disabled={busy || !complete || !buildings.length} onClick={lockFirstPass}>1. turu kilitle (%20 seç)</Button>
                <Button small primary disabled={busy || !complete || !buildings.length} onClick={() => {
                  if (!review.redraw_sample_ids?.length) {
                    setReview(r => ({ ...r, redraw_sample_ids: selectRedrawSample(buildings, 0.2, 2026) }));
                  }
                  setRedrawBuildings([]); setRedrawSelected(null); setPoints([]); setMode('building'); setRedrawMode(true);
                }}>Kör 2. turu başlat</Button>
              </>
            ) : (
              <>
                <Button small primary onClick={finishRedrawAudit}>2. turu bitir ve IoU hesapla ({redrawBuildings.length})</Button>
                <Button small onClick={() => { setRedrawMode(false); setPoints([]); setMode('select'); }}>2. turu iptal et</Button>
              </>
            )}
          </div>
          {redrawResult && <Note>2. tur tamamlandı: ort. IoU {redrawResult.meanIoU?.toFixed(3)} · bina oranı {pct(redrawResult.buildingFraction)} · alan oranı {pct(redrawResult.areaFraction)}. Kalıcı olması için "Referansı kaydet"e basın.</Note>}
          <Field label="Kontrol eden"><input className="gs-input" value={review.second_reviewer ?? ''} onChange={e => setReviewField('second_reviewer', e.target.value)} /></Field>
          <div className="gs-inline">
            <Field label="Kontrol tarihi"><input className="gs-input" type="date" value={review.reviewed_at ?? ''} onChange={e => setReviewField('reviewed_at', e.target.value)} /></Field>
            <Field label="Bina oranı (0–1)"><input className="gs-input" type="number" min="0" max="1" step="0.01" value={review.second_reviewer_fraction ?? ''} onChange={e => setReviewField('second_reviewer_fraction', e.target.value)} /></Field>
            <Field label="Alan oranı (0–1)"><input className="gs-input" type="number" min="0" max="1" step="0.01" value={review.second_reviewer_area_fraction ?? ''} onChange={e => setReviewField('second_reviewer_area_fraction', e.target.value)} /></Field>
          </div>
        </Panel>
        <Panel title="Ölçüm">
          <Check state={complete && !dirty && revision ? 'ok' : 'wait'} title="Referans tamam ve kayıtlı">Ölçüm ancak tüm görüntü işaretlendikten sonra yapılır</Check>
          <div className="gs-buttonrow">
            <Button disabled={busy || dirty || !complete || !revision || redrawMode} onClick={() => evaluate()}>OSM / YZ / hibrit F1 ölç</Button>
            <Button disabled={busy || dirty || !complete || !revision || redrawMode || review.dataset_role !== 'development'} onClick={() => evaluate(true)}>D1 eşiklerini karşılaştır</Button>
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
