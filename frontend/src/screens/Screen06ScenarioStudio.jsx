import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { Button, Check, Detail, Empty, Field, Note, Panel } from '../app/ui';
import { CHANGE_KIND, CHANGE_STATE, DENSITY_LABELS, SCENARIO_LABELS, fmt } from '../app/constants';
import ChangeList, { LINK_PROBLEMS } from '../app/ChangeList';
import EditTabs from '../app/EditTabs';
import SaveExperiment from '../app/SaveExperiment';
import { addClosure, addLink, closedIndexAt, closuresOf, fullScenario, impactRuns, linksOf, removeClosure, removeLink, scenarioShapes } from '../app/roadChanges';
import { PALETTE } from '../app/palette';
import { drawZone, joinStrokes, outsideFlags, simplifyPath, undoStroke } from '../app/freehand';
import { PolygonLayer } from '@deck.gl/layers';
import { FLOW_TONES, SPILL_NEW_RGB, SPILL_OLD_RGB, flowChangeLayer, flowLegend, queueLayers, spillLayer, spillStreets, visibleFlowChanges } from '../app/flowLayer';
import { QUEUE_STEPS_M, QUEUE_TONES } from '../app/palette';
import { SPILL_SHARE } from '../simulation/impact';
import { asList } from '../simulation/scenarios';
import { ImpactCards } from '../app/ImpactPanel';
import { OVERLAP_SHARE, overlapShare, snapEnds } from '../app/streetTools';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
const signed = (v, digits = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), digits)}` : '—');

// Kurulan senaryolar ve haritada çizilecek yolları. shapes: { S1, S2, S3 } → { closure, connectors }
export function useScenarioGeometry() {
  const ws = useWorkspace(), report = ws.sim.report;
  return useMemo(() => {
    const scenarios = report?.scenarios ?? {};
    return { scenarios, shapes: Object.fromEntries(['S1', 'S2', 'S3'].filter(k => scenarios[k]).map(k => [k, scenarioShapes(scenarios[k], ws.simRoads)])) };
  }, [report, ws.simRoads]);
}
const NO_CHANGE = { closure: [], connectors: [] };
const WHAT = { S1: 'kapatma', S2: 'yeni yol', S3: 'değişiklikler' };

const rgb = c => `rgb(${c.join(',')})`;

// Haritanın renk açıklaması: her rengin ne anlattığı ve neden o renk olduğu
function FlowLegend({ fresh, level, spill, what }) {
  if (spill) return (
    <div className="gs-flowlegend">
      <b>Kuyruğu taşan sokaklar</b>
      <span><i style={{ background: rgb(SPILL_NEW_RGB) }} />Mor · {what} sonrası kuyruk sokağın başına kadar uzanıyor, önceden uzanmıyordu</span>
      <span><i style={{ background: rgb(SPILL_OLD_RGB) }} />Sarı · bu sokak zaten taşıyordu, değişiklik bunu düzeltmedi</span>
      <small>Taşma: kuyruk ölçüm süresinin en az %5'inde sokağın başına dayanmış · {DENSITY_LABELS[level]} yoğunluk</small>
    </div>
  );
  const flows = fresh.flows?.[level], tones = flowLegend(flows), hidden = visibleFlowChanges(flows).hidden;
  const names = ['Az', 'Orta', 'Çok'];
  return (
    <div className="gs-flowlegend small">
      <b>Trafik değişimi</b>
      <div className="gs-flowramp">
        <em>Daha çok araç (saatte)</em>
        {tones.map(t => <span key={`u${t.k}`}><i style={{ background: rgb(FLOW_TONES.up[t.k]) }} />{names[t.k]} · +{fmt.int(t.from)}–{fmt.int(t.to)}</span>)}
      </div>
      <div className="gs-flowramp">
        <em>Daha az araç (saatte)</em>
        {tones.map(t => <span key={`d${t.k}`}><i style={{ background: rgb(FLOW_TONES.down[t.k]) }} />{names[t.k]} · −{fmt.int(t.from)}–{fmt.int(t.to)}</span>)}
      </div>
      <details><summary>Açıklama</summary><small>Fark: {what} sonrası − önce. Kırmızı yükü artan, mavi rahatlayan sokağı gösterir; ton koyulaştıkça ve çizgi kalınlaştıkça fark büyür.
        Yalnız {fresh.seeds ?? 10} tekrarın hepsinde tutarlı olan değişimler çizilir{hidden ? `; ${hidden} sokaktaki rastgele dalgalanma gizlendi` : ''}. {DENSITY_LABELS[level]} yoğunluk.</small></details>
    </div>
  );
}

// Öncesi/sonrası ayırıcısı: sürüklenir ya da klavye okuyla kaydırılır
function SwipeHandle({ value, onChange }) {
  const move = e => {
    const box = e.currentTarget.parentElement.getBoundingClientRect();
    onChange(Math.min(95, Math.max(5, ((e.clientX - box.left) / box.width) * 100)));
  };
  return (
    <div className="gs-swipe" style={{ left: `${value}%` }} role="slider" tabIndex={0} aria-label="Öncesi ve sonrası ayırıcısı"
      aria-valuemin={5} aria-valuemax={95} aria-valuenow={Math.round(value)}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e); }}
      onKeyDown={e => { if (e.key === 'ArrowLeft') onChange(Math.max(5, value - 5)); if (e.key === 'ArrowRight') onChange(Math.min(95, value + 5)); }}>
      <span aria-hidden="true">⟷</span>
    </div>
  );
}

function QueueLegend({ fresh, level }) {
  const ranges = [`${QUEUE_STEPS_M[0]}–${QUEUE_STEPS_M[1]} m`, `${QUEUE_STEPS_M[1]}–${QUEUE_STEPS_M[2]} m`, `${QUEUE_STEPS_M[2]} m ve üstü`];
  return (
    <div className="gs-flowlegend">
      <b>Öncesi / sonrası karşılaştırma</b>
      {fresh ? <>
        <div className="gs-flowramp">
          <em>Sokaktaki ortalama kuyruk · {DENSITY_LABELS[level] ?? level} yoğunluk</em>
          {QUEUE_TONES.map((c, k) => <span key={k}><i style={{ background: rgb(c) }} />{['Kısa', 'Orta', 'Uzun'][k]} · {ranges[k]}</span>)}
        </div>
        <small>Solda değişiklikten önce, sağda sonra. Ortadaki ayırıcıyı sürükleyin; iki harita birlikte kayar ve yakınlaşır.</small>
      </> : <small>Kuyrukları iki tarafta görmek için sağdaki panelden "Etkiyi ölç"e basın. Şimdilik yalnız yol ağındaki değişiklik görünüyor; ayırıcıyı sürükleyin.</small>}
    </div>
  );
}

export default function Screen06ScenarioStudio() {
  const ws = useWorkspace();
  const { sim } = ws;
  const { scenarios, shapes } = useScenarioGeometry();
  // Harita aracı: null | 'close' (kapatılacak sokağa tıkla) | 'link' (yeni yolun iki ucuna tıkla)
  const [mode, setMode] = useState(null);
  // Yeni yol sürükleyerek ya da köşelerine tıklayarak çizilir; parçalar uç uca eklenir
  const [strokes, setStrokes] = useState([]);
  const drawPts = useMemo(() => joinStrokes(strokes), [strokes]);
  const lastPx = useRef(null);
  // Çizilen yol ne olacak: 'plan' (etkisi ölçülecek yeni yol) | 'missing' (gerçekte var, haritada eksik: mevcut haritaya eklenir)
  const [roadKind, setRoadKind] = useState('plan');
  const [lastDraft, setLastDraft] = useState(null); // bitirilen çizim: "Çizimi düzenle" ile geri getirilir
  // Klavye: Ctrl+Z geri al (yalnız çizim sırasında; yazı alanlarında çalışmaz)
  useEffect(() => {
    if (mode !== 'link') return undefined;
    const onKey = e => {
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); setStrokes(s => undoStroke(s)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);
  const setDrawPts = () => setStrokes([]);
  // Kurulamayan yol: çizim ekranda kalır, nedeni çubukta yazar; çizim değişince uyarı kendiliğinden kalkar
  const pendingLink = useRef(null); // sonucu beklenen çizim: { index, strokes }
  const [refused, setRefused] = useState(null); // { strokes, text }
  const issue = refused && refused.strokes === strokes ? refused.text : null;
  const [note, setNote] = useState('Yayalaştırma alternatifi');
  // Ölçüm sonrası haritada ne gösterilsin: 'flow' (akış değişimi) | 'spill' (kuyruğu taşan sokaklar) | 'none'
  const [mapView, setMapView] = useState('flow');
  // Öncesi/sonrası kaydırmalı karşılaştırma: iki harita aynı kamerayı paylaşır, üstteki sağdan kırpılır
  const [compare, setCompare] = useState(false);
  const [swipe, setSwipe] = useState(50);
  const [cmpView, setCmpView] = useState(null);
  const [flowLevel, setFlowLevel] = useState('medium');
  // Canlı trafik: araçlar senaryo haritasında akar; yol kapatılınca ağ yeniden kurulur ve izleme kaldığı yerden sürer
  const [watch, setWatch] = useState(false);
  // S1, S2 ve S3 ölçümleri ayrı tutulur; sekme değişince diğerlerinin sonucu kaybolmaz
  const active = sim.settings.scenario;
  const target = active !== 'S0' ? active : fullScenario(scenarios) ?? 'S1';
  const impact = ws.impactStudy.of(target);
  const fresh = impact.fresh; // seçim ya da model ayarı değişince eski sonuç gösterilmez (useImpactStudy)
  // Çizilebilir bölge: bina ve yol bilgisinin olduğu alan. Dışında program bina görmez, her çizimi kabul ederdi.
  const zone = useMemo(() => drawZone(ws.transfer, ws.geoJson?.meta), [ws.transfer, ws.geoJson]);
  const outside = useMemo(() => outsideFlags(drawPts, zone), [drawPts, zone]);
  const drawOutside = outside.some(Boolean);
  // Daha önce (bu denetimden önce) çizilmiş ve alan dışına taşan yol
  const linkOutside = useMemo(() => asList(sim.settings.connector).some(c => outsideFlags([c.fromLonLat, ...(c.via ?? []), c.toLonLat], zone).some(Boolean)), [sim.settings.connector, zone]);
  // Yeni yol mevcut bir yolun üstüne / hemen yanına çizilmişse uyarılır (engellenmez)
  const links = shapes.S2?.connectors;
  const overlap = useMemo(() => Math.max(0, ...(links ?? []).map(p => overlapShare(p, ws.simRoads))), [links, ws.simRoads]);
  const onExisting = overlap >= OVERLAP_SHARE;
  const cmpBefore = useMemo(() => (fresh ? queueLayers(fresh.queues?.[flowLevel], 's0', 'queue-before') : []), [fresh, flowLevel]);
  const cmpAfter = useMemo(() => (fresh ? queueLayers(fresh.queues?.[flowLevel], 's1', 'queue-after') : []), [fresh, flowLevel]);
  const extraLayers = useMemo(() => {
    const out = [];
    // Alan sınırı her zaman ince çizgi; yol çizerken sınırın dışı karartılır
    if (zone && mode === 'link') {
      const b = { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };
      for (const [x, y] of zone) { b.west = Math.min(b.west, x); b.east = Math.max(b.east, x); b.south = Math.min(b.south, y); b.north = Math.max(b.north, y); }
      const m = 0.08, outer = [[b.west - m, b.north + m], [b.east + m, b.north + m], [b.east + m, b.south - m], [b.west - m, b.south - m], [b.west - m, b.north + m]];
      out.push(new PolygonLayer({ id: 'draw-zone-mask', data: [[outer, zone]], getPolygon: d => d, getFillColor: [6, 13, 18, 175], stroked: false, pickable: false }));
    }
    if (zone) out.push(new PathLayer({ id: 'draw-zone-edge', data: [zone], getPath: d => d, getColor: mode === 'link' ? [140, 240, 206, 230] : [140, 240, 206, 110],
      getWidth: mode === 'link' ? 2.5 : 1.5, widthUnits: 'pixels', jointRounded: true, pickable: false }));
    if (fresh && mapView !== 'none') out.push(...(mapView === 'spill' ? spillLayer(fresh.queues?.[flowLevel], SPILL_SHARE) : flowChangeLayer(fresh.flows?.[flowLevel])));
    // Yeni yol çizilirken: alan içindeki kısım yeşil, dışına taşan kısım kırmızı
    if (drawPts.length > 1) {
      const segs = [];
      for (let i = 1; i < drawPts.length; i++) segs.push({ path: [drawPts[i - 1], drawPts[i]], out: outside[i - 1] || outside[i] });
      out.push(new PathLayer({ id: 'draw-line', data: segs, getPath: d => d.path, getColor: d => [...(d.out ? PALETTE.bad : PALETTE.accent), 255], getWidth: 5, widthUnits: 'pixels',
        capRounded: true, jointRounded: true, updateTriggers: { getColor: outside } }));
    }
    if (drawPts.length) out.push(new ScatterplotLayer({ id: 'draw-points', data: [drawPts[0], drawPts[drawPts.length - 1]].map((p, i) => ({ p, end: true, i })), getPosition: d => d.p,
      getRadius: d => (d.end ? 7 : 4), radiusUnits: 'pixels', getFillColor: d => (d.end ? [...PALETTE.accent, 255] : [255, 255, 255, 255]), getLineColor: [...PALETTE.ink, 255], lineWidthMinPixels: 2, stroked: true,
      updateTriggers: { getRadius: drawPts.length, getFillColor: drawPts.length } }));
    return out;
  }, [fresh, mapView, flowLevel, drawPts, zone, mode, outside]);
  // Ağ yeniden kurulunca (yol seçimi, aday değişimi) Worker durur; izleniyorsa yeniden başlatılır
  const { status: simStatus, play: simPlay, pause: simPause } = sim;
  useEffect(() => { if (watch && simStatus === 'ready') simPlay(); }, [watch, simStatus, simPlay]);
  const toggleWatch = () => {
    if (watch) { simPause(); setWatch(false); }
    else { setWatch(true); if (simStatus === 'ready' || simStatus === 'paused') simPlay(); }
  };
  // Çizilen yol kurulamadıysa listeden çıkarılır, çizim düzeltilmek üzere geri gelir (sessizce kaybolmaz)
  const { report: simReport, settings: simSettings, configure } = sim;
  useEffect(() => {
    const p = pendingLink.current;
    if (!p) return;
    if (p.before === simReport || !simReport || simStatus === 'building') return;
    pendingLink.current = null;
    const bad = simReport.rejected?.connectors?.find(c => c.index === p.index);
    if (!bad || mode || linksOf(simSettings).length !== p.index + 1) return;
    configure(removeLink(simSettings, p.index));
    setLastDraft(null); setMode('link'); setStrokes(p.strokes);
    setRefused({ strokes: p.strokes, text: LINK_PROBLEMS[bad.problem] ?? LINK_PROBLEMS.invalid });
  }, [simReport, simStatus, simSettings, configure, mode]);
  // "Haritayı düzelt" sekmesindeki ya da eksik yol eklemedeki değişiklik senaryo haritasına kendiliğinden geçer
  const { mapEditsPending, syncMapEdits } = ws;
  useEffect(() => { if (mapEditsPending) syncMapEdits(); }, [mapEditsPending]); // eslint-disable-line react-hooks/exhaustive-deps
  if (ws.simRoads.length < 2) {
    return <><EditTabs /><Panel><Empty action={<Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>}>Sokak kapatmak ya da yol eklemek için önce bir alanı analiz edip simülasyona aktarın.</Empty></Panel></>;
  }

  // Senaryoları yalnız kullanıcı kurar. Kapat: tıklanan noktadaki sokak parçası (iki kavşak arası); ağı bölüyorsa
  // motor S1'i kurmaz ve nedenini bildirir. Yeni yol: iki tıklama en yakın kavşaklara bağlanır; motor denetler.
  const onMapClick = (info, event) => {
    if (mode === 'link') { // tıklama: yol tıklanan noktaya kadar düz uzar
      if (info.coordinate && !event?.rightButton) setStrokes(s => [...s, [[info.coordinate[0], info.coordinate[1]]]]);
      return;
    }
    if (mode === 'close') {
      if (!info.object?.geometry || info.object.properties?.type === 'building' || info.object.properties?._source) return;
      if (sim.status === 'building') { ws.notify('Ağ kuruluyor; bitince bir sonraki sokağa tıklayın.'); return; }
      // Araç açık kalır: istenen kadar sokak kapatılır; kapalı sokağa tıklamak onu yeniden açar
      const lonLat = info.coordinate ? [info.coordinate[0], info.coordinate[1]] : null;
      const reopen = lonLat && closedIndexAt(highlight.closure, ws.simRoads, lonLat);
      sim.configure(reopen != null ? removeClosure(sim.settings, reopen) : addClosure(sim.settings, { wayId: String(info.object.id), lonLat }));
      ws.notify(reopen != null ? 'Sokak yeniden açılıyor.' : 'Tıkladığınız sokak parçası (iki kavşak arası) kapatılıyor; ağ yeniden kuruluyor.');
    }
  };
  // Sürükleyerek çizim: basınca yeni parça başlar (öncekinin ucundan devam eder), sürükledikçe ~4 pikselde bir nokta eklenir
  const onDrawStart = (info, event) => {
    if (mode !== 'link' || !info.coordinate || event?.rightButton) return; // sağ tuş haritayı döndürür
    lastPx.current = [info.x, info.y];
    setStrokes(s => [...s, [[info.coordinate[0], info.coordinate[1]]]]);
  };
  const onDrawMove = info => {
    if (mode !== 'link' || !info.coordinate || !lastPx.current) return;
    if (Math.hypot(info.x - lastPx.current[0], info.y - lastPx.current[1]) < 4) return;
    lastPx.current = [info.x, info.y];
    setStrokes(s => (s.length ? [...s.slice(0, -1), [...s[s.length - 1], [info.coordinate[0], info.coordinate[1]]]] : s));
  };
  const onDrawEnd = () => {
    if (!lastPx.current) return;
    lastPx.current = null;
    setStrokes(s => (s.length && s[s.length - 1].length < 2 && s.length > 1 ? s.slice(0, -1) : s)); // yalnız tıklama: boş parça atılır
  };
  // Çizimi bitir: ilk ve son nokta kavşağa yakın olmalı (araçlar yola oradan girer); aradakiler serbest kalır
  const finishLink = () => {
    if (drawOutside) { ws.notify('Yolun kırmızı kısmı seçili alanın dışında. Geri al ile silip alanın içinde kalacak biçimde çizin.', 'error'); return; }
    const path = simplifyPath(drawPts, 2);
    if (path.length < 2) return;
    if (roadKind === 'missing' && ws.canSyncMap) {
      const { path: road, joined } = snapEnds(path, ws.simRoads);
      if (!joined) { ws.notify('Yolun en az bir ucu mevcut bir sokağa değmeli. Bir sokağın üstünden başlayarak yeniden çizin.', 'error'); return; }
      ws.editor.addRoad(road);
      setDrawPts([]); setMode(null);
      ws.notify('Yol mevcut haritaya eklendi. Adını, yönünü değiştirmek ya da silmek için “Haritayı düzelt” sekmesini açın.');
      return;
    }
    pendingLink.current = { index: linksOf(sim.settings).length, strokes, before: sim.report };
    sim.configure(addLink(sim.settings, { fromLonLat: path[0], toLonLat: path[path.length - 1], via: path.slice(1, -1) }));
    setLastDraft(strokes);
    setDrawPts([]); setMode(null);
    ws.notify('Yeni yol ekleniyor; ağ yeniden kuruluyor.');
  };
  const chooseMode = m => { setCompare(false); setMode(cur => (cur === m ? null : m)); setDrawPts([]); };
  const toggleCompare = () => { setMode(null); setDrawPts([]); setCmpView(null); setCompare(c => !c); };
  const undoDraw = () => setStrokes(s => undoStroke(s));
  // Son çizilen yolu kaldırıp çizimi düzenlemeye geri döner
  const editLink = () => {
    sim.configure(removeLink(sim.settings, linksOf(sim.settings).length - 1));
    setMode('link'); setStrokes(lastDraft ?? []);
  };
  // Araç açıkken bütün değişiklikler görünür; değilse yalnız seçili senaryonunkiler
  const highlight = (mode ? shapes[fullScenario(scenarios)] : shapes[active]) ?? NO_CHANGE;
  const canCompare = active !== 'S0' && !!scenarios[active];
  const showCompare = compare && canCompare && mode == null;
  const s1 = scenarios.S3?.closure ?? scenarios.S1?.closure, s2 = scenarios.S2?.connector;
  const hasChange = closuresOf(sim.settings).length + linksOf(sim.settings).length > 0;
  const tabNote = { S0: 'Referans senaryo', S1: scenarios.S1 ? `${scenarios.S1.closure.items?.length ?? 1} sokak kapalı` : 'Haritada sokak seçin',
    S2: s2 ? `${s2.items?.length ?? 1} yeni yol · ${fmt.int(s2.lengthM ?? s2.euclidM)} m` : 'Haritada yol çizin', S3: scenarios.S3 ? 'Hepsi aynı ağda' : 'Sokak kapatıp yol da çizin' };
  const tName = ws.transfer ? `${ws.transfer.regionName} / ${ws.transfer.id}` : `${ws.regionName} · tüm alan`;

  return (
    <>
      <EditTabs />
      <p className="gs-purpose"><b>Bu ekran hangi soruyu yanıtlıyor?</b> Bir sokak yol çalışması ya da yayalaştırma için kapatılırsa
        veya yeni bir bağlantı yolu açılırsa mahalle trafiği nasıl değişir? Aynı araç talebi değişiklikten önce ve sonra simüle edilir;
        yolculuk süresi, kuyruk ve trafiğin kaydığı sokaklar ölçülerek karar özeti verilir.</p>
      <div className="gs-scenario-tabs">
        {['S0', 'S1', 'S2', 'S3'].map(k => (
          <button key={k} type="button" className={active === k ? 'active' : ''} disabled={k !== 'S0' && !scenarios[k]} onClick={() => sim.configure({ scenario: k })}>
            <span>{k}</span><b>{SCENARIO_LABELS[k]}</b>
            <small>{tabNote[k]}</small>
          </button>
        ))}
      </div>
      <div className="gs-cols wide">
        <div className="gs-mapframe tall">
          {showCompare ? <>
            <GeoMap key="before" variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={NO_CHANGE} extraLayers={cmpBefore}
              pickable={false} compass={false} credit={false} fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} syncView={{ view: cmpView, setView: setCmpView }} />
            <GeoMap key="after" variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} extraLayers={cmpAfter}
              pickable={false} fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} syncView={{ view: cmpView, setView: setCmpView }}
              style={{ clipPath: `inset(0 0 0 ${swipe}%)` }} />
            <SwipeHandle value={swipe} onChange={setSwipe} />
            <div className="gs-swipelabel left">ÖNCE · Mevcut ağ</div>
            <div className="gs-swipelabel right">SONRA · {CHANGE_STATE[active]?.[1]}</div>
            <QueueLegend fresh={fresh} level={flowLevel} />
          </> : (
            <GeoMap variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} extraLayers={extraLayers}
              vehicles={watch ? sim.frame : null}
              fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} onClick={onMapClick} cursor={mode ? 'crosshair' : undefined}
              dragPan={mode !== 'link'} onDragStart={onDrawStart} onDrag={onDrawMove} onDragEnd={onDrawEnd} />
          )}
          {mode !== 'link' && <div className="gs-maptools">
            <button type="button" className={`gs-button${mode === 'close' ? ' chosen' : ''}`} onClick={() => chooseMode('close')}>Yol kapat</button>
            <button type="button" className={`gs-button${mode === 'link' ? ' chosen' : ''}`} onClick={() => chooseMode('link')}>Yeni yol çiz</button>
            <button type="button" className={`gs-button${watch ? ' chosen' : ''}`} disabled={sim.status === 'error' || sim.status === 'idle'} onClick={toggleWatch}>{watch ? 'Trafiği durdur' : 'Trafiği izle'}</button>
            <button type="button" className={`gs-button${showCompare ? ' chosen' : ''}`} disabled={!canCompare} title={canCompare ? 'Değişiklikten önceki ve sonraki haritayı yan yana kaydırarak karşılaştırın' : 'Önce bir sokak kapatın ya da yeni yol çizin'} onClick={toggleCompare}>⟷ Önce / sonra</button>
          </div>}
          {mode === 'close' && <div className="gs-maphint below">Kapatmak istediğiniz sokaklara sırayla tıklayın; kapalı sokağa tıklarsanız açılır. Bitince "Yol kapat"a yeniden basın</div>}
          {mode === 'link' && <><div className="gs-drawbar drawing">
            <div className="gs-roadkind" role="radiogroup" aria-label="Çizilen yolun türü">
              <button type="button" role="radio" aria-checked={roadKind === 'plan'} onClick={() => setRoadKind('plan')} title="Henüz olmayan bir yol: trafiğe etkisi ölçülür">Yeni yol planla</button>
              <button type="button" role="radio" aria-checked={roadKind === 'missing'} disabled={!ws.canSyncMap} onClick={() => setRoadKind('missing')}
                title={ws.canSyncMap ? 'Gerçekte olan ama haritada görünmeyen yol: mevcut haritaya eklenir' : 'Kayıtlı deneyin haritası değiştirilemez'}>Haritada eksik yolu ekle</button>
            </div>
            <button type="button" disabled={!strokes.length} onClick={undoDraw} title="Son düz parçayı siler (Ctrl+Z)">↶ Geri al</button>
            <button type="button" disabled={!strokes.length} onClick={() => setStrokes([])}>Temizle</button>
            <button type="button" onClick={() => chooseMode('link')}>İptal</button>
            <button type="button" className="primary" disabled={drawPts.length < 2 || drawOutside} title={drawOutside ? 'Önce alanın dışına taşan kırmızı kısmı silin' : undefined} onClick={finishLink}>✓ Çizimi bitir</button>
          </div>
          <div className={`gs-drawhint${drawOutside || issue ? ' warn' : ''}`} role={drawOutside || issue ? 'alert' : undefined}>{drawOutside
            ? 'Kırmızı kısım seçili alanın dışında: orada bina ve yol bilgisi yok. Geri al ile silin.'
            : issue ? `Yol eklenemedi. ${issue}`
            : drawPts.length ? 'Sürükleyerek ya da tıklayarak devam edin; yolu bir sokağın üstünde bitirin' : 'Bir sokağın üstünden başlayın: basılı tutup sürükleyin ya da köşelere tıklayın'}</div></>}
          {mode !== 'link' && !showCompare && linksOf(sim.settings).length > 0 && <div className="gs-drawbar compact">
            <button type="button" onClick={editLink} title="Son yeni yolu kaldırır ve çizimi düzenlemek için geri getirir">{lastDraft ? '↶ Son çizimi düzenle' : '↶ Son yolu yeniden çiz'}</button>
          </div>}
          {!mode && watch && !showCompare && <div className="gs-maphint below">
            {sim.status === 'building' ? 'Ağ yeniden kuruluyor…'
              : active === 'S3' ? `Limon yeşili sokaklar kapalı, mor yollar yeni · ${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn`
              : active === 'S1' && scenarios.S1 ? `Limon yeşili sokak kapalı: araçlar girmez, çevre sokaklardan dolaşır · ${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn`
              : active === 'S2' && scenarios.S2 ? `Mor yol yeni yol: araçlar kısa geliyorsa kullanır · ${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn`
              : `${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn · karşılaştırmak için üstteki sekmeleri değiştirin`}
          </div>}
          {!showCompare && mode !== 'link' && fresh && mapView !== 'none' && <FlowLegend fresh={fresh} level={flowLevel} spill={mapView === 'spill'} what={WHAT[target]} />}
          {!showCompare && mode !== 'link' && !(fresh && mapView !== 'none') && <div className="gs-maptag">
            {active} / {SCENARIO_LABELS[active]}
            <span>{active === 'S0' ? 'Değiştirilmemiş temel ağ' : active === 'S1' ? 'Limon yeşili çizgi: kapatılan sokak' : active === 'S2' ? 'Mor çizgi: çizdiğiniz yeni yol' : 'Limon yeşili: kapalı sokak · mor: yeni yol'}</span>
          </div>}
        </div>
        <div>
          <Panel title="Senaryo değişikliği">
            <div className="gs-region-id">
              <span className="gs-eyebrow">Aktif seçim</span><strong>{tName}</strong>
              <span>Harita {fmt.version(ws.mapRevision)} · {fmt.int(ws.simBuildings.length)} bina · {fmt.int(ws.simRoads.length)} yol parçası</span>
            </div>
            {!hasChange && <p className="gs-muted" style={{ marginTop: 0 }}>İstediğiniz kadar sokak kapatıp yeni yol çizebilirsiniz. "Yol kapat"a basıp sokaklara tıklayın ya da "Yeni yol çiz" ile yolu çizin; ikisi birden varsa S3 hepsini aynı ağda gösterir.</p>}
            {ws.editor.dirty && <Note tone="warning">Haritada kaydedilmemiş düzeltme var.
              <div className="gs-buttonrow" style={{ marginTop: 8 }}><Button small disabled={ws.editor.busy} onClick={ws.editor.save}>{ws.editor.busy ? 'Kaydediliyor…' : 'Haritayı kaydet'}</Button>
                {ws.editor.undoCount > 0 && <Button small disabled={ws.editor.busy} onClick={ws.editor.undo}>Son düzeltmeyi geri al</Button>}</div></Note>}
            <ChangeList sim={sim} onChange={kind => { if (kind !== 'closed') setLastDraft(null); }} />
            {linkOutside && <Note tone="warning">Yeni yollardan biri seçili alanın dışına taşıyor. Orada bina ve yol bilgisi olmadığı için yolun bir binadan geçip geçmediği denetlenemez. Yolu alanın içinde yeniden çizin.</Note>}
            {onExisting && <Note tone="warning">Yeni bir yolun %{Math.round(overlap * 100)}'i mevcut bir yolun hemen üstünden ya da yanından gidiyor. Bu haliyle gerçek bir yeni bağlantıyı ölçmez; iki uzak sokağı bağlayacak biçimde yeniden çizin.</Note>}
            {s1 && <Detail label="Toplam kapatılan">{s1.lengthM ? `${fmt.int(s1.lengthM)} m · iki yönde kapalı` : '1 yol'}</Detail>}
            {s1 && <Detail label="Alternatif rota" tone={s1.disconnects ? 'red' : 'green'}>{s1.disconnects ? 'Ağı bölüyor' : 'Ağ bağlı kalıyor'}</Detail>}
            {s2 && <Detail label="Toplam yeni yol">{fmt.int(s2.lengthM ?? s2.euclidM)} m</Detail>}
            {(s2?.items ?? []).map(c => <Detail key={c.index} label={`Yeni yol ${c.index + 1} kısalma`}>{c.detour == null ? '—' : c.detour < 1.1 ? 'Yok: mevcut yol zaten bu kadar kısa' : `Mevcut yol ${fmt.dec(c.detour, 1)} kat uzun`}</Detail>)}
            {s2 && s2.buildingCheck === false && <Note tone="warning">Binalar denetlenemedi: yeni yol bir binadan geçiyor olabilir.</Note>}
            <Note>Kapatılacak sokağı ve yeni yolu siz seçersiniz; sistem kendiliğinden yol kapatmaz ya da eklemez. Kapatma ağı bölüyorsa, yeni yol binadan geçiyor ya da mevcut yolu kavşaksız kesiyorsa kurulmaz. Deneyde kullanılacaksa seçimi sonuçları görmeden yapın.</Note>
            <Field label="Senaryo notu"><input className="gs-input" value={note} onChange={e => setNote(e.target.value)} /></Field>
          </Panel>
          <Panel title={`Etki · ${target} ${SCENARIO_LABELS[target]}`}>
            {!scenarios[target] ? <p className="gs-muted" style={{ margin: 0 }}>Önce haritada bir sokak kapatın ya da yeni yol çizin.</p> : <>
              <p className="gs-muted" style={{ marginTop: 0 }}>Mevcut ağ ile değiştirilmiş ağ aynı araç talebiyle karşılaştırılır: 3 yoğunluk × 10 tohum × {impactRuns(target, scenarios) / 30} durum = {impactRuns(target, scenarios)} koşu.</p>
              {impact.status === 'running'
                ? <Button block onClick={impact.stop}>Ölçülüyor… {impact.done} / {impact.total} · durdur</Button>
                : <Button primary block disabled={sim.status === 'building'} onClick={impact.measure}>{sim.status === 'building' ? 'Ağ kuruluyor…' : fresh ? 'Yeniden ölç' : 'Etkiyi ölç'}</Button>}
              {impact.status === 'error' && impact.current && <Note tone="warning">{impact.error}</Note>}
              {fresh && <>
                <ImpactCards fresh={fresh} level={flowLevel} kind={CHANGE_KIND[target]} />
                <SaveExperiment ws={ws} target={target} result={fresh} />
                <div className="gs-tablewrap" style={{ marginTop: 10 }}>
                  <table>
                    <thead><tr><th>Yoğunluk</th><th>Ort. yolculuk süresi</th><th>Fark (%95 GA)</th><th>Ort. hız</th><th>Tamamlanan</th></tr></thead>
                    <tbody>{Object.entries(fresh.perDensity).map(([level, d]) => {
                      const tt = d.metrics.meanTravelTimeS, sp = d.metrics.meanSpeedKmh, cr = d.metrics.completionRate;
                      const ci = tt.diff.ci95, sure = ci && (ci[0] > 0 || ci[1] < 0);
                      return (
                        <tr key={level}>
                          <td>{DENSITY_LABELS[level] ?? level} · {fmt.dec(d.rate, 1)} araç/sn</td>
                          <td>{fmt.dec(tt.s0.mean, 1)} → {fmt.dec(tt.s1.mean, 1)} sn</td>
                          <td className={sure ? (tt.diff.mean > 0 ? 'gs-red' : 'gs-green') : 'gs-muted'}>{signed(tt.diff.mean)} sn{tt.s0.mean ? ` (${signed(100 * tt.diff.mean / tt.s0.mean, 0)}%)` : ''}{ci ? ` · ${signed(ci[0])} … ${signed(ci[1])}` : ''}</td>
                          <td>{fmt.dec(sp.s0.mean, 1)} → {fmt.dec(sp.s1.mean, 1)} km/sa</td>
                          <td>{fmt.pct(cr.s0.mean)} → {fmt.pct(cr.s1.mean)}</td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
                <div className="gs-tablewrap" style={{ marginTop: 10 }}>
                  <table>
                    <thead><tr><th>Yoğunluk</th><th>Toplam kuyruk</th><th>Fark (%95 GA)</th><th>Kuyruğu taşan sokak</th></tr></thead>
                    <tbody>{Object.entries(fresh.perDensity).map(([level, d]) => {
                      const q = d.metrics.totalQueueM, sp = d.metrics.spillStreets, ci = q.diff.ci95, sure = ci && (ci[0] > 0 || ci[1] < 0);
                      return (
                        <tr key={level}>
                          <td>{DENSITY_LABELS[level] ?? level}</td>
                          <td>{fmt.int(q.s0.mean)} → {fmt.int(q.s1.mean)} m</td>
                          <td className={sure ? (q.diff.mean > 0 ? 'gs-red' : 'gs-green') : 'gs-muted'}>{signed(q.diff.mean, 0)} m{ci ? ` · ${signed(ci[0], 0)} … ${signed(ci[1], 0)}` : ''}</td>
                          <td>{fmt.dec(sp.s0.mean, 1)} → {fmt.dec(sp.s1.mean, 1)}</td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
                <p className="gs-footnote">Toplam kuyruk: sokaklardaki ortalama kuyruk uzunluklarının toplamı (yaklaşık 7 km/sa altındaki araç dizisi). Taşan sokak: ölçüm süresinin en az %5'inde kuyruğu sokağın başına dayanan.</p>
                {spillStreets(fresh.queues?.[flowLevel], SPILL_SHARE).filter(q => q.isNew).slice(0, 5).map(q => (
                  <Detail key={q.key} label={`Yeni taşan: ${q.name || 'Adsız sokak'}`}>sürenin {fmt.pct(q.s1.spill)}'inde dolu · en uzun {fmt.int(q.s1.max)} m</Detail>
                ))}
                <p className="gs-footnote">Fark, aynı tohumdaki iki koşunun farkıdır (eşleştirilmiş). Güven aralığı 0'ı içermiyorsa renkli gösterilir. Tamamlanan oranı düşüyorsa süre yalnız varabilen araçları kapsar; birlikte okuyun.</p>
                {fresh.gainers?.length > 0 && <>
                  <Detail label="Trafiğin kaydığı sokaklar">{DENSITY_LABELS[fresh.reference]} yoğunlukta, saatlik araç</Detail>
                  {fresh.gainers.map((g, i) => <Detail key={i} label={g.name || 'Adsız sokak'}>{fmt.int(g.s0)} → {fmt.int(g.s1)} ({signed(g.diff, 0)})</Detail>)}
                </>}
                <Field label="Haritada göster"><select className="gs-input" value={mapView} onChange={e => setMapView(e.target.value)}>
                  <option value="flow">Akış değişimi</option><option value="spill">Kuyruğu taşan sokaklar</option><option value="none">Hiçbiri</option></select></Field>
                {mapView !== 'none' && <Field label="Haritadaki yoğunluk"><select className="gs-input" value={flowLevel} onChange={e => setFlowLevel(e.target.value)}>
                  {Object.keys(fresh.flows).map(l => <option key={l} value={l}>{DENSITY_LABELS[l] ?? l}</option>)}</select></Field>}
              </>}
            </>}
          </Panel>
          <Panel title="Karşılaştırma koşulları">
            <Check title="Aynı başlangıç–varış talebi">Senaryolar arasında korunur (ortak rastgele sayılar)</Check>
            <Check title="Aynı tohum listesi">10 eşleştirilmiş tekrar</Check>
            <Check title="S0 temel haritası">Senaryolar ayrı kopyalara yazılır</Check>
            <Button primary block onClick={() => ws.setScreen(7)}>Simülasyon alanını aç →</Button>
          </Panel>
        </div>
      </div>
    </>
  );
}
