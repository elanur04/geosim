// Kör referans çizimi: yalnızca arşivlenmiş ham görüntü gösterilir; OSM ve model çıktıları gizlidir.
// 1. tur kilitlendikten sonra sabit tohumlu %20 örneklem üzerinde gizli 2. tur tekrar çizim ve IoU denetimi desteklenir (QA-15/16).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildingPixelCentroid, computeRedrawAudit, referenceBuildings, referenceCollection, selectRedrawSample,
} from './referenceCoordinates';
import {
  boxSize, insertVertex, moveVertex, normalizeRings, removeVertex, ringAngle, ringCenter, rotatedBox, rotateRings, slideEdge, translateRings,
} from './referenceGeometry';
import { autosaveDelay, draftIsNewer, draftKey, readDraft, shelveDraft } from './referenceDraft';
import { Button, Check, Detail, Field, Note, Panel, Pill, Progress, downloadFile } from '../../app/ui';

const TARGET_BUILDINGS = 100;
const pct = v => (Number.isFinite(v) ? `%${(v * 100).toFixed(1)}` : '—');

export default function ReferenceAnnotator({ manifest, backendUrl, onClose, onReport, onInvalidate, onDirtyChange }) {
  const [buildings, setBuildings] = useState([]), [points, setPoints] = useState([]);
  const [history, setHistory] = useState([]), [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('box'), [complete, setComplete] = useState(false);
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
  // Sürükleme: drag.current yalnız hareket sırasında dolu; live ekrandaki geçici biçim (bırakınca kayda geçer)
  const drag = useRef(null), boxAngle = useRef(0), svgRef = useRef(null);
  const [live, setLive] = useState(null);
  // Otomatik kayıt: latest = ekrandaki son durum; kayıt sürerken çizim devam ederse "kaydedilmedi" korunur
  const [pendingDraft, setPendingDraft] = useState(null), [autoNote, setAutoNote] = useState('');
  const latest = useRef(null), revisionRef = useRef(0), saveChain = useRef(Promise.resolve()), dirtySince = useRef(0);
  latest.current = { buildings, complete, review };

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
    if (!dirty || pendingDraft) return; // karar verilmemiş eski yedeğin üzerine yazma
    try { localStorage.setItem(draftKey(manifest.id), JSON.stringify({ buildings, complete, review, savedAt: new Date().toISOString() })); }
    catch { /* depolama kapalı */ }
  }, [dirty, buildings, complete, review, manifest.id, pendingDraft]);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`${backendUrl}/api/references/${manifest.id}`, { signal: controller.signal });
        if (response.status === 404) {
          // Yerel kurtarılabilir taslak varsa geri yükle
          const draft = readDraft(localStorage, manifest.id);
          if (draft) { setBuildings(draft.buildings); setComplete(!!draft.complete); setReview(draft.review ?? { dataset_role: 'unassigned' }); setDirty(true); }
          return;
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Referans yüklenemedi.');
        const saved = referenceBuildings(data.collection, manifest), meta = data.collection.meta;
        setBuildings(saved); setRevision(data.revision); revisionRef.current = data.revision;
        setComplete(meta.reference_complete === true);
        // Örneklem seçilmeden 2. tur ölçülmüş olamaz: eski kayıtlarda null yerine yazılmış 0 gösterilmez
        setReview(meta.redraw_sample_ids?.length ? meta : { ...meta, redraw_mean_iou: null, redraw_elapsed_days: null });
        const draft = readDraft(localStorage, manifest.id);
        if (!meta.first_pass_locked_at && draftIsNewer(draft, data.updated_at, saved)) setPendingDraft(draft);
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

  const doSave = async (overrideReview, auto) => {
    if (!auto) { setBusy(true); setError(''); }
    const snap = { ...latest.current, ...(overrideReview ? { review: overrideReview } : {}) };
    try {
      const response = await fetch(`${backendUrl}/api/references/${manifest.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: revisionRef.current, collection: referenceCollection(snap.buildings, manifest, snap.complete, snap.review) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Referans kaydedilemedi.');
      setRevision(data.revision); revisionRef.current = data.revision;
      if (!auto) setHistory([]); // otomatik kayıt geri almayı bozmaz
      setAutoNote(auto ? `Otomatik kaydedildi · ${new Date().toLocaleTimeString('tr-TR')}` : '');
      const now = latest.current;
      dirtySince.current = 0;
      if (now.buildings === snap.buildings && now.complete === snap.complete && (overrideReview || now.review === snap.review)) {
        setDirty(false);
        try { localStorage.removeItem(draftKey(manifest.id)); } catch { /* yok */ }
      } else dirtySince.current = Date.now(); // kayıt sırasında çizildi: sıradaki otomatik kayıt alır
    } catch (e) {
      if (auto) setAutoNote(`Otomatik kayıt yapılamadı: ${e.message} Çizim tarayıcıda yedekli; "Referansı kaydet"i deneyin.`);
      else setError(e.message);
    } finally { if (!auto) setBusy(false); }
  };
  // Kayıtlar sıraya girer: aynı sürüm numarasıyla iki istek gitmez
  const save = (overrideReview = null, auto = false) => {
    saveChain.current = saveChain.current.then(() => doSave(overrideReview, auto));
    return saveChain.current;
  };
  useEffect(() => {
    if (!dirty) { dirtySince.current = 0; return undefined; }
    if (busy || redrawMode || pendingDraft || live || !buildings.length) return undefined;
    if (!dirtySince.current) dirtySince.current = Date.now();
    const timer = setTimeout(() => save(null, true), autosaveDelay(Date.now(), dirtySince.current));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, buildings, complete, review, busy, redrawMode, pendingDraft, live]);

  const restoreDraft = () => {
    setHistory(h => [...h, { buildings, complete }]);
    setBuildings(pendingDraft.buildings); setComplete(false); setReview(r => pendingDraft.review ?? r);
    setPendingDraft(null); setSelected(null); invalidate();
  };
  const discardDraft = () => {
    if (!window.confirm('Kayıtlı sürümle devam edilecek ve yedek kullanılmayacak. Emin misiniz?')) return;
    shelveDraft(localStorage, manifest.id); setPendingDraft(null);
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

  // 1. tur kilitlendikten sonra yanlışlıkla sürükleme ilk çizimi değiştirmesin
  const editable = !busy && !pendingDraft && (redrawMode || !review.first_pass_locked_at);
  const select = id => { if (redrawMode) setRedrawSelected(id); else setSelected(id); };
  const commit = (id, rings) => {
    const clean = normalizeRings(rings, width, height);
    if (!clean) { setError('Bina sınırı kendini kesemez ve görüntünün içinde kalmalı; son hareket geri alındı.'); return false; }
    const list = redrawMode ? redrawBuildings : buildings;
    const next = list.some(b => b.id === id) ? list.map(b => (b.id === id ? { ...b, rings: clean } : b)) : [...list, { id, rings: clean }];
    if (redrawMode) { setError(''); setRedrawBuildings(next); } else change(next);
    return true;
  };
  const toImage = event => {
    const rect = svgRef.current.getBoundingClientRect();
    return [((event.clientX - rect.left) / rect.width) * width, ((event.clientY - rect.top) / rect.height) * height];
  };
  // kind: draw | move | vertex | edge | rotate
  const startDrag = (event, kind, building = null, index = 0) => {
    if (event.button !== 0 || !editable || mode === 'building' || mode === 'hole') return;
    if (kind !== 'draw' && event.shiftKey && mode === 'box') return; // Shift: tutamaçların üstünden yeni kutu başlat
    event.stopPropagation(); event.preventDefault();
    drag.current = { kind, building, index, start: toImage(event), client: [event.clientX, event.clientY], moved: false, rings: null };
  };
  const onPointerMove = event => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(event.clientX - d.client[0], event.clientY - d.client[1]) < 4) return;
    if (!d.moved) svgRef.current.setPointerCapture(event.pointerId); // yalnız sürüklemede: çift tık tutamaca ulaşmalı
    d.moved = true;
    const p = toImage(event), dx = p[0] - d.start[0], dy = p[1] - d.start[1];
    if (d.kind === 'draw') d.rings = [rotatedBox(d.start, p, boxAngle.current)];
    else if (d.kind === 'move') d.rings = translateRings(d.building.rings, dx, dy);
    else if (d.kind === 'vertex') d.rings = moveVertex(d.building.rings, d.index, [Math.min(width, Math.max(0, p[0])), Math.min(height, Math.max(0, p[1]))]);
    else if (d.kind === 'edge') d.rings = slideEdge(d.building.rings, d.index, dx, dy);
    else {
      const c = ringCenter(d.building.rings[0]);
      d.rings = rotateRings(d.building.rings, c, Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(d.start[1] - c[1], d.start[0] - c[0]));
    }
    setLive({ id: d.building?.id ?? null, rings: d.rings });
  };
  const endDrag = event => {
    const d = drag.current;
    drag.current = null; setLive(null);
    if (!d || event.type === 'pointercancel') return;
    if (!d.moved) { // sürükleme yok: tıklanan binayı seç, boşluksa seçimi kaldır
      if (d.kind === 'draw') select(d.hit ?? null);
      return;
    }
    if (d.kind === 'draw') {
      if (Math.min(...boxSize(d.rings[0])) < 5) return;
      const id = `${redrawMode ? 'redraw' : 'reference'}_${crypto.randomUUID()}`;
      if (commit(id, d.rings)) select(id);
    } else if (commit(d.building.id, d.rings) && d.kind === 'rotate') boxAngle.current = ringAngle(d.rings[0]);
  };
  const removeSelected = () => {
    if (redrawMode) setRedrawBuildings(bs => bs.filter(b => b.id !== redrawSelected));
    else change(buildings.filter(b => b.id !== selected));
    select(null);
  };

  const clickImage = event => {
    if (busy || mode === 'box') return; // kutu modunda seçim ve çizim sürükleme olaylarıyla yapılır
    if (mode === 'select') {
      if (event.target.tagName === 'image') select(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setPoints(p => [...p, [((event.clientX - rect.left) / rect.width) * width, ((event.clientY - rect.top) / rect.height) * height]]);
  };
  const undo = () => {
    const previous = history.at(-1); setBuildings(previous.buildings); setComplete(previous.complete);
    setHistory(h => h.slice(0, -1)); setDirty(true); setReport(null); setSelected(null); onInvalidate?.();
  };
  const drawing = mode === 'building' || mode === 'hole';
  const setReviewField = (key, value) => { setReview(r => ({ ...r, [key]: value })); invalidate(); };
  const visibleBuildings = redrawMode ? redrawBuildings : buildings;
  const activeSelected = redrawMode ? redrawSelected : selected;
  const unit = width / 1000 / zoom; // ekranda yaklaşık 1 px
  const shown = b => (live?.id === b.id ? { ...b, rings: live.rings } : b);
  const editing = editable && !drawing ? visibleBuildings.map(shown).find(b => b.id === activeSelected) : null;
  const rotateHandle = editing && (() => {
    const [cx] = ringCenter(editing.rings[0]), ys = editing.rings[0].map(p => p[1]);
    const top = Math.min(...ys), bottom = Math.max(...ys), above = top > 34 * unit;
    return { x: cx, edge: above ? top : bottom, y: above ? top - 24 * unit : bottom + 24 * unit };
  })();

  useEffect(() => {
    const onKey = ev => {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
      if (ev.key === 'Escape') {
        if (drag.current) { drag.current = null; setLive(null); }
        else if (drawing) { setPoints([]); setMode('box'); } else select(null);
      } else if (drag.current || !editable || drawing) return;
      else if (ev.key === 'Delete' && activeSelected) { ev.preventDefault(); removeSelected(); }
      else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !redrawMode && history.length) { ev.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="gs-cols wide gs-reference-host">
      <div>
        <div className="gs-mapframe tall" style={{ overflow: 'auto', background: '#0b151b' }}>
          <svg aria-label="Sabit uydu görüntüsü ve elle çizilmiş bina sınırları" viewBox={`0 0 ${width} ${height}`} ref={svgRef} onClick={clickImage}
            onPointerDown={ev => { if (mode === 'box') startDrag(ev, 'draw'); }} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
            style={{ width: `${zoom * 100}%`, height: 'auto', aspectRatio: `${width}/${height}`, minWidth: 600, display: 'block', cursor: mode === 'select' ? 'default' : 'crosshair', userSelect: 'none', touchAction: mode === 'box' ? 'none' : 'auto' }}>
            <image href={`${backendUrl}/api/analysis-runs/${manifest.id}/image.png`} width={width} height={height} />
            {/* Kör 2. turda 1. tur poligonları tamamen gizlenir; yalnızca örneklem merkez işaretleri gösterilir */}
            {redrawMode && samplePins.map(pin => (
              <g key={pin.id} pointerEvents="none">
                <circle cx={pin.c[0]} cy={pin.c[1]} r={9 / zoom} fill="#e0a062cc" stroke="#111" strokeWidth={2 / zoom} />
                <text x={pin.c[0]} y={pin.c[1] + 3 / zoom} textAnchor="middle" fontSize={10 / zoom} fill="#111" fontWeight="700">{pin.idx}</text>
              </g>
            ))}
            {visibleBuildings.map(shown).map(b => (
              <path key={b.id} d={b.rings.map(r => `M ${r.map(p => p.join(',')).join(' L ')} Z`).join(' ')} fillRule="evenodd"
                fill={b.id === activeSelected ? '#f4cd6f40' : redrawMode ? '#5aa7d633' : '#86e4b726'}
                stroke={b.id === activeSelected ? '#f3cf7d' : redrawMode ? '#75c8f4' : '#a8f7ce'} strokeWidth={2 * unit}
                style={{ cursor: b.id === activeSelected && editable && !drawing ? 'move' : undefined }}
                onPointerDown={ev => {
                  if (drawing) return;
                  if (b.id === activeSelected) startDrag(ev, 'move', b);
                  else if (mode === 'box') { startDrag(ev, 'draw'); if (drag.current) drag.current.hit = b.id; }
                }}
                onClick={ev => { if (mode === 'select') { ev.stopPropagation(); select(b.id); } }} />
            ))}
            {live && live.id === null && <path d={`M ${live.rings[0].map(p => p.join(',')).join(' L ')} Z`} fill="#f4cd6f33" stroke="#f4cd6f" strokeWidth={2 * unit} pointerEvents="none" />}
            {editing && <g>
              <line x1={rotateHandle.x} y1={rotateHandle.edge} x2={rotateHandle.x} y2={rotateHandle.y} stroke="#f3cf7d" strokeWidth={1.5 * unit} pointerEvents="none" />
              <circle data-handle="rotate" cx={rotateHandle.x} cy={rotateHandle.y} r={6 * unit} fill="#75c8f4" stroke="#111" strokeWidth={unit} style={{ cursor: 'grab' }}
                onPointerDown={ev => startDrag(ev, 'rotate', editing)}><title>Döndür</title></circle>
              {editing.rings[0].map((p, i, ring) => {
                const q = ring[(i + 1) % ring.length], s = 4 * unit;
                return <rect key={`e${i}`} data-handle="edge" x={(p[0] + q[0]) / 2 - s} y={(p[1] + q[1]) / 2 - s} width={2 * s} height={2 * s} fill="#fff" stroke="#111" strokeWidth={unit} style={{ cursor: 'pointer' }}
                  onPointerDown={ev => startDrag(ev, 'edge', editing, i)}
                  onDoubleClick={() => commit(editing.id, insertVertex(editing.rings, i))}><title>Kenarı kaydır (çift tık: köşe ekle)</title></rect>;
              })}
              {editing.rings[0].map((p, i, ring) => (
                <circle key={`v${i}`} data-handle="vertex" cx={p[0]} cy={p[1]} r={5 * unit} fill="#f4cd6f" stroke="#111" strokeWidth={unit} style={{ cursor: 'crosshair' }}
                  onPointerDown={ev => startDrag(ev, 'vertex', editing, i)}
                  onDoubleClick={() => { if (ring.length > 3) commit(editing.id, removeVertex(editing.rings, i)); }}><title>Köşeyi taşı (çift tık: köşeyi sil)</title></circle>
              ))}
            </g>}
            {points.length > 0 && <polyline points={points.map(p => p.join(',')).join(' ')} fill="none" stroke="#f4cd6f" strokeWidth={4 / zoom} pointerEvents="none" />}
            {points.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={5 / zoom} fill="#f4cd6f" pointerEvents="none" />)}
          </svg>
        </div>
        <div className="gs-buttonrow">
          <Button className={mode === 'box' ? 'chosen' : ''} disabled={!editable} onClick={() => { setMode('box'); setPoints([]); }}>
            {redrawMode ? '2. tur: sürükleyerek çiz' : 'Sürükleyerek çiz'}
          </Button>
          <Button className={mode === 'select' ? 'chosen' : ''} disabled={busy} onClick={() => { setMode('select'); setPoints([]); }}>Seç / düzenle</Button>
          <Button className={mode === 'building' ? 'chosen' : ''} disabled={!editable} onClick={() => { setMode('building'); setPoints([]); }}>Noktalı çiz (karmaşık çatı)</Button>
          <Button disabled={!editable || !activeSelected} onClick={() => { setMode('hole'); setPoints([]); }}>Avlu (boşluk) çiz</Button>
          {drawing && <>
            <Button primary={points.length >= 3} onClick={finish}>Sınırı tamamla ({points.length})</Button>
            <Button onClick={() => setPoints(p => p.slice(0, -1))}>Son noktayı geri al</Button>
            <Button onClick={() => { setMode('box'); setPoints([]); }}>Çizimi iptal et</Button>
          </>}
          <Button disabled={!activeSelected || drawing || !editable} danger onClick={removeSelected}>Seçiliyi sil</Button>
          {!redrawMode && <Button disabled={!history.length || drawing || !editable} onClick={undo}>Geri al</Button>}
          <Button onClick={() => setZoom(z => Math.min(4, z + 0.5))}>＋</Button>
          <Button onClick={() => setZoom(z => Math.max(0.5, z - 0.5))}>－</Button>
        </div>
        <p className="gs-footnote">Çatının bir köşesinden çaprazına sürükleyin. Sarı nokta: köşe · beyaz kare: kenar · mavi nokta: döndürme · içinden tutma: taşıma. Beyaz kareye çift tık köşe ekler, sarı noktaya çift tık siler. Bitişik binada tutamacın üstünden çizmek için Shift'i basılı tutun. Delete siler, Esc iptal eder, Ctrl+Z geri alır.</p>
        <p className="gs-footnote">Kaynak: arşivlenmiş uydu görüntüsü ({width} × {height} px). Çekim tarihi sağlayıcıdan bilinmiyor; arşivlenme: {new Date(manifest.captured_at).toLocaleString('tr-TR')}.</p>
      </div>
      <div>
        <Panel title="Referans oturumu">
          {pendingDraft && <>
            <Note tone="warning">Tarayıcıda kaydedilmemiş daha yeni bir yedek var: {pendingDraft.buildings.length} bina, {new Date(pendingDraft.savedAt).toLocaleString('tr-TR')} (kayıtlı sürümde {buildings.length} bina). Devam etmek için seçin.</Note>
            <div className="gs-buttonrow">
              <Button small primary onClick={restoreDraft}>Yedeği geri yükle</Button>
              <Button small onClick={discardDraft}>Kayıtlı sürümle devam et</Button>
            </div>
          </>}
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
          {autoNote && <p className="gs-footnote" role="status">{autoNote}</p>}
          {error && <Note tone="error">{error}</Note>}
          <div className="gs-buttonrow">
            <Button primary disabled={busy || drawing || redrawMode || !!pendingDraft} onClick={() => save()}>{busy ? 'İşleniyor…' : 'Referansı kaydet'}</Button>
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
                  setRedrawBuildings([]); setRedrawSelected(null); setPoints([]); setMode('box'); setRedrawMode(true);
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
