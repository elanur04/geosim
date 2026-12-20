import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { Button, Check, Detail, Empty, Field, Note, Panel } from '../app/ui';
import { DENSITY_LABELS, SCENARIO_LABELS, STUDY_DENSITIES, fmt } from '../app/constants';
import { buildRoadGraph, closeEdges, connectivity } from '../simulation/roadGraph';
import { graphOptions } from '../simulation/simController';
import { SEEDS } from '../simulation/rng';
import useClosureImpact from '../simulation/useClosureImpact';
import { lineLengthM } from '../app/geometry';
import { PALETTE } from '../app/palette';
import { drawZone, joinStrokes, outsideFlags, simplifyPath, undoStroke } from '../app/freehand';
import { PolygonLayer } from '@deck.gl/layers';
import { FLOW_TONES, SPILL_NEW_RGB, SPILL_OLD_RGB, flowChangeLayer, flowLegend, queueLayers, spillLayer, spillStreets, visibleFlowChanges } from '../app/flowLayer';
import { QUEUE_STEPS_M, QUEUE_TONES } from '../app/palette';
import { SPILL_SHARE } from '../simulation/impact';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
// Kullanıcının çizdiği yeni yol kurulamadıysa nedeni
const LINK_PROBLEMS = {
  far: 'Yolun başı ya da sonu mevcut bir sokağa değmiyor. Yolu bir sokağın üstünde ya da bir kavşakta başlatıp bitirin (köprü ve tünelin ortasına bağlanamaz).',
  same: 'Yolun iki ucu aynı kavşağa denk geliyor. Yolu iki farklı kavşak arasında çizin.',
  adjacent: 'Bu iki kavşak zaten doğrudan bir yolla bağlı.',
  long: 'Yeni yol 600 m\'den uzun olamaz.',
  roads: 'Yeni yol mevcut bir yolu kavşak olmadan kesiyor. Yolu kesmeyecek biçimde yeniden çizin.',
  buildings: 'Yeni yol bir binanın içinden geçiyor. Binaların arasından geçecek biçimde yeniden çizin.',
  invalid: 'Yeni yol kurulamadı. Yeniden çizin.',
};
const signed = (v, digits = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), digits)}` : '—');

export function useScenarioGeometry() {
  const ws = useWorkspace();
  const scenarios = ws.sim.report?.scenarios ?? {};
  const info = scenarios.S1?.closure;
  const closureId = info?.id ?? info?.wayId;
  // Kapatılan sokak parçasının çizgileri motordan gelir (iki kavşak arası); eski kayıtlarda yol kimliğiyle bulunur
  const closure = useMemo(() => {
    if (!info) return [];
    if (info.paths?.length) return info.paths.map((coordinates, i) => ({ type: 'Feature', id: `${closureId}#${i}`, geometry: { type: 'LineString', coordinates }, properties: { type: 'road' } }));
    return info.wayId == null ? [] : ws.simRoads.filter(r => String(r.id) === String(info.wayId));
  }, [ws.simRoads, info, closureId]);
  const c = scenarios.S2?.connector;
  const connector = c ? (c.pathLonLat ?? [c.fromLonLat, c.toLonLat]) : null;
  return { scenarios, closure, connector, closureId };
}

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
    <div className="gs-flowlegend">
      <b>Sokaklardaki trafik değişimi ({what} sonrası − önce)</b>
      <div className="gs-flowramp">
        <em>Kırmızı · daha çok araç geçiyor</em>
        {tones.map(t => <span key={`u${t.k}`}><i style={{ background: rgb(FLOW_TONES.up[t.k]) }} />{names[t.k]} · +{fmt.int(t.from)}–{fmt.int(t.to)} araç/sa</span>)}
      </div>
      <div className="gs-flowramp">
        <em>Mavi · daha az araç geçiyor</em>
        {tones.map(t => <span key={`d${t.k}`}><i style={{ background: rgb(FLOW_TONES.down[t.k]) }} />{names[t.k]} · −{fmt.int(t.from)}–{fmt.int(t.to)} araç/sa</span>)}
      </div>
      <small>Neden bu renkler: kırmızı yükü artan, mavi rahatlayan sokağı gösterir; ton koyulaştıkça ve çizgi kalınlaştıkça fark büyür.
        Yalnız {fresh.seeds ?? 10} tekrarın hepsinde tutarlı olan değişimler çizilir{hidden ? `; ${hidden} sokaktaki rastgele dalgalanma gizlendi` : ''}. {DENSITY_LABELS[level]} yoğunluk.</small>
    </div>
  );
}

// Sonuç kartları: seçili yoğunlukta en önemli üç fark; yeşil iyi, kırmızı kötü, gri belirsiz (güven aralığı 0'ı içeriyor)
function ImpactCards({ fresh, level }) {
  const lvl = fresh.perDensity?.[level] ? level : Object.keys(fresh.perDensity ?? {})[0];
  const d = fresh.perDensity?.[lvl];
  if (!d) return null;
  const metric = (m, unit, digits, worse, better) => {
    const x = d.metrics[m], mean = x.diff.mean, ci = x.diff.ci95, sure = !!ci && (ci[0] > 0 || ci[1] < 0);
    const tone = !sure ? 'flat' : mean > 0 ? 'bad' : 'good';
    const rel = sure && x.s0.mean ? ` (${signed(100 * mean / x.s0.mean, 0)}%)` : '';
    return { tone, arrow: !sure ? '≈' : mean > 0 ? '↑' : '↓', value: `${signed(mean, digits)} ${unit}${rel}`,
      hint: !sure ? 'Fark belirsiz: 10 tekrarda tutarlı değil' : mean > 0 ? worse : better, before: `${fmt.dec(x.s0.mean, digits)} → ${fmt.dec(x.s1.mean, digits)} ${unit}` };
  };
  const { data } = visibleFlowChanges(fresh.flows?.[lvl]);
  const up = data.filter(f => f.diff > 0).length, down = data.length - up;
  const cards = [
    { label: 'Ortalama yolculuk süresi', ...metric('meanTravelTimeS', 'sn', 1, 'Yolculuklar uzadı', 'Yolculuklar kısaldı') },
    { label: 'Toplam kuyruk', ...metric('totalQueueM', 'm', 0, 'Kuyruklar uzadı', 'Kuyruklar kısaldı') },
    { label: 'Trafiği değişen sokak', tone: 'info', arrow: '⇄', value: `${data.length} sokak`, hint: `${up} sokakta artış · ${down} sokakta azalış`, before: 'Haritada kırmızı / mavi' },
  ];
  return (
    <>
      <p className="gs-footnote" style={{ margin: '12px 0 6px' }}>{DENSITY_LABELS[lvl] ?? lvl} yoğunluk · {fresh.seeds} eşleştirilmiş tekrar</p>
      <div className="gs-impactcards">
        {cards.map(c => (
          <div key={c.label} className={`gs-impactcard ${c.tone}`}>
            <span>{c.label}</span>
            <b><i aria-hidden="true">{c.arrow}</i>{c.value}</b>
            <small>{c.hint}</small>
            <em>{c.before}</em>
          </div>
        ))}
      </div>
    </>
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
  const { scenarios, closure, connector, closureId } = useScenarioGeometry();
  // Harita aracı: null | 'close' (kapatılacak sokağa tıkla) | 'link' (yeni yolun iki ucuna tıkla)
  const [mode, setMode] = useState(null);
  // Yeni yol çizimi: kullanıcının sırayla tıkladığı serbest noktalar (hiçbiri kendiliğinden bir yere yapışmaz)
  // Yeni yol sürükleyerek çizilir: her basılı tutma bir çizgi parçası, parçalar uç uca eklenir
  const [strokes, setStrokes] = useState([]);
  const drawPts = useMemo(() => joinStrokes(strokes), [strokes]);
  const lastPx = useRef(null);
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
  const [note, setNote] = useState('Yayalaştırma alternatifi');
  const [check, setCheck] = useState(null);
  // Ölçüm sonrası haritada ne gösterilsin: 'flow' (akış değişimi) | 'spill' (kuyruğu taşan sokaklar) | 'none'
  const [mapView, setMapView] = useState('flow');
  // Öncesi/sonrası kaydırmalı karşılaştırma: iki harita aynı kamerayı paylaşır, üstteki sağdan kırpılır
  const [compare, setCompare] = useState(false);
  const [swipe, setSwipe] = useState(50);
  const [cmpView, setCmpView] = useState(null);
  const [flowLevel, setFlowLevel] = useState('medium');
  // Canlı trafik: araçlar senaryo haritasında akar; yol kapatılınca ağ yeniden kurulur ve izleme kaldığı yerden sürer
  const [watch, setWatch] = useState(false);
  // Kapatma ve yeni yol ölçümleri ayrı tutulur; sekme değişince diğerinin sonucu kaybolmaz
  const closureImpact = useClosureImpact(), linkImpact = useClosureImpact();
  const active = sim.settings.scenario;
  const target = active === 'S2' ? 'S2' : 'S1';
  const impact = target === 'S2' ? linkImpact : closureImpact;
  const s1info = scenarios.S1?.closure;
  // Ölçümün ait olduğu kapatma seçimi ve model ayarları; biri değişince eski sonuç gösterilmez. Seçim ayarlardan
  // alınır (motorun yeni raporunu beklemeden), böylece ağ kurulurken başlatılan ölçüm de doğru kapatmaya bağlanır.
  const impactKey = JSON.stringify([target === 'S2' ? sim.settings.connector : [sim.settings.closeAt, sim.settings.closeWayId, sim.settings.closureRank], sim.settings.profile, sim.settings.routing, sim.settings.laneMode, sim.settings.junctionControl,
    sim.settings.floorsMode, ws.transfer?.revision, ws.simRoads.length, ws.simBuildings.length]);
  const fresh = impact.key === impactKey && impact.status === 'done' ? impact.result : null;
  // Çizilebilir bölge: bina ve yol bilgisinin olduğu alan. Dışında program bina görmez, her çizimi kabul ederdi.
  const zone = useMemo(() => drawZone(ws.transfer, ws.geoJson?.meta), [ws.transfer, ws.geoJson]);
  const outside = useMemo(() => outsideFlags(drawPts, zone), [drawPts, zone]);
  const drawOutside = outside.some(Boolean);
  // Daha önce (bu denetimden önce) çizilmiş ve alan dışına taşan yol
  const linkOutside = useMemo(() => {
    const c = sim.settings.connector;
    return !!c && outsideFlags([c.fromLonLat, ...(c.via ?? []), c.toLonLat], zone).some(Boolean);
  }, [sim.settings.connector, zone]);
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
  const graph = useMemo(() => (ws.simRoads.length > 1
    ? buildRoadGraph(ws.simRoads, graphOptions({ profile: sim.settings.profile, boundary: ws.transfer?.simRing ?? ws.transfer?.ring ?? 'auto', laneMode: sim.settings.laneMode }))
    : null), [ws.simRoads, ws.transfer?.simRing, ws.transfer?.ring, sim.settings.laneMode, sim.settings.profile]);

  if (ws.simRoads.length < 2) {
    return <Panel><Empty action={<Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>}>Senaryo tasarlamak için önce bir alanı analiz edip simülasyona aktarın.</Empty></Panel>;
  }

  // Senaryoları yalnız kullanıcı kurar. Kapat: tıklanan noktadaki sokak parçası (iki kavşak arası); ağı bölüyorsa
  // motor S1'i kurmaz ve nedenini bildirir. Yeni yol: iki tıklama en yakın kavşaklara bağlanır; motor denetler.
  const onMapClick = info => {
    if (mode === 'close') {
      if (!info.object?.geometry || info.object.properties?.type === 'building' || info.object.properties?._source) return;
      sim.configure({ closeAt: { wayId: String(info.object.id), lonLat: info.coordinate ? [info.coordinate[0], info.coordinate[1]] : null }, closeWayId: null, scenario: 'S1' });
      setMode(null); setCheck(null); closureImpact.clear();
      ws.notify('Tıkladığınız sokak parçası (iki kavşak arası) kapatılıyor; ağ yeniden kuruluyor.');
    }
  };
  // Sürükleyerek çizim: basınca yeni parça başlar (öncekinin ucundan devam eder), sürükledikçe ~4 pikselde bir nokta eklenir
  const onDrawStart = info => {
    if (mode !== 'link' || !info.coordinate) return;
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
    lastPx.current = null;
    setStrokes(s => (s.length && s[s.length - 1].length < 2 && s.length > 1 ? s.slice(0, -1) : s)); // yalnız tıklama: boş parça atılır
  };
  // Çizimi bitir: ilk ve son nokta kavşağa yakın olmalı (araçlar yola oradan girer); aradakiler serbest kalır
  const finishLink = () => {
    if (drawOutside) { ws.notify('Yolun kırmızı kısmı seçili alanın dışında. Geri al ile silip alanın içinde kalacak biçimde çizin.', 'error'); return; }
    const path = simplifyPath(drawPts, 2);
    if (path.length < 2) return;
    sim.configure({ connector: { fromLonLat: path[0], toLonLat: path[path.length - 1], via: path.slice(1, -1) }, scenario: 'S2' });
    setLastDraft(strokes);
    setDrawPts([]); setMode(null);
    ws.notify('Yeni yol ekleniyor; ağ yeniden kuruluyor.');
  };
  const chooseMode = m => { setCompare(false); setMode(cur => (cur === m ? null : m)); setDrawPts([]); };
  const toggleCompare = () => { setMode(null); setDrawPts([]); setCmpView(null); setCompare(c => !c); };
  const removeClosure = () => { sim.configure({ closeWayId: null, closeAt: null, ...(active === 'S1' ? { scenario: 'S0' } : {}) }); setCheck(null); closureImpact.clear(); };
  const undoDraw = () => setStrokes(s => undoStroke(s));
  // Bitmiş yolu kaldırıp çizimi düzenlemeye geri döner
  const editLink = () => {
    sim.configure({ connector: null, ...(active === 'S2' ? { scenario: 'S0' } : {}) }); linkImpact.clear();
    setMode('link'); setStrokes(lastDraft ?? []);
  };
  const removeLink = () => { sim.configure({ connector: null, ...(active === 'S2' ? { scenario: 'S0' } : {}) }); linkImpact.clear(); };
  const runImpact = () => impact.run({
    roads: ws.simRoads, buildings: ws.simBuildings, boundary: ws.transfer?.simRing ?? ws.transfer?.ring ?? undefined,
    profile: sim.settings.profile, routing: sim.settings.routing, laneMode: sim.settings.laneMode, junctionControl: sim.settings.junctionControl,
    floorsMode: sim.settings.floorsMode, closeAt: sim.settings.closeAt ?? undefined, closeWayId: sim.settings.closeWayId ?? undefined,
    closureRank: sim.settings.closureRank ?? 0, connector: sim.settings.connector ?? undefined, target, densities: STUDY_DENSITIES, seeds: SEEDS,
  }, impactKey);
  const rejected = sim.report?.closureRejected;
  const linkRejected = sim.report?.connectorRejected;
  const hasClosure = sim.settings.closeWayId != null || !!sim.settings.closeAt;
  const runCheck = () => {
    if (!graph || closureId == null) return;
    const ids = new Set(scenarios.S1?.closure?.edgeIds ?? []);
    const result = connectivity(ids.size ? closeEdges(graph, e => ids.has(e.id)) : closeEdges(graph, new Set([String(scenarios.S1?.closure?.wayId)])));
    setCheck(result.connected);
  };
  const highlight = { closure: active === 'S1' ? closure : [], connector: active === 'S2' ? connector : null };
  const canCompare = (active === 'S1' && closure.length > 0) || (active === 'S2' && !!connector);
  const showCompare = compare && canCompare && mode == null;
  const s1 = scenarios.S1?.closure, s2 = scenarios.S2?.connector;
  const tName = ws.transfer ? `${ws.transfer.regionName} / ${ws.transfer.id}` : `${ws.regionName} · tüm alan`;

  return (
    <>
      <div className="gs-scenario-tabs">
        {['S0', 'S1', 'S2'].map(k => (
          <button key={k} type="button" className={active === k ? 'active' : ''} disabled={k !== 'S0' && !scenarios[k]} onClick={() => sim.configure({ scenario: k })}>
            <span>{k}</span><b>{SCENARIO_LABELS[k]}</b>
            <small>{k === 'S0' ? 'Referans senaryo' : k === 'S1' ? (s1 ? (s1.lengthM ? `${fmt.int(s1.lengthM)} m sokak kapalı` : '1 yol kapalı') : 'Haritada sokak seçin') : (s2 ? `${fmt.int(s2.euclidM)} m yeni yol` : 'Haritada yol çizin')}</small>
          </button>
        ))}
      </div>
      <div className="gs-cols wide">
        <div className="gs-mapframe tall">
          {showCompare ? <>
            <GeoMap key="before" variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={{ closure: [], connector: null }} extraLayers={cmpBefore}
              pickable={false} compass={false} credit={false} fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} syncView={{ view: cmpView, setView: setCmpView }} />
            <GeoMap key="after" variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} extraLayers={cmpAfter}
              pickable={false} fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} syncView={{ view: cmpView, setView: setCmpView }}
              style={{ clipPath: `inset(0 0 0 ${swipe}%)` }} />
            <SwipeHandle value={swipe} onChange={setSwipe} />
            <div className="gs-swipelabel left">ÖNCE · Mevcut ağ</div>
            <div className="gs-swipelabel right">SONRA · {active === 'S2' ? 'Yeni yol eklendi' : 'Sokak kapatıldı'}</div>
            <QueueLegend fresh={fresh} level={flowLevel} />
          </> : (
            <GeoMap variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} extraLayers={extraLayers}
              vehicles={watch ? sim.frame : null}
              fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} onClick={onMapClick} cursor={mode ? 'crosshair' : undefined}
              dragPan={mode !== 'link'} onDragStart={onDrawStart} onDrag={onDrawMove} onDragEnd={onDrawEnd} />
          )}
          <div className="gs-maptools">
            <button type="button" className={`gs-button${mode === 'close' ? ' chosen' : ''}`} onClick={() => chooseMode('close')}>Yol kapat</button>
            <button type="button" className={`gs-button${mode === 'link' ? ' chosen' : ''}`} onClick={() => chooseMode('link')}>Yeni yol çiz</button>
            <button type="button" className={`gs-button${watch ? ' chosen' : ''}`} disabled={sim.status === 'error' || sim.status === 'idle'} onClick={toggleWatch}>{watch ? 'Trafiği durdur' : 'Trafiği izle'}</button>
            <button type="button" className="gs-button" disabled={!hasClosure} onClick={removeClosure}>Kapatmayı kaldır</button>
            <button type="button" className="gs-button" disabled={!sim.settings.connector} onClick={removeLink}>Yeni yolu kaldır</button>
            <button type="button" className={`gs-button${showCompare ? ' chosen' : ''}`} disabled={!canCompare} title={canCompare ? 'Değişiklikten önceki ve sonraki haritayı yan yana kaydırarak karşılaştırın' : 'Önce bir sokak kapatın ya da yeni yol çizin'} onClick={toggleCompare}>⟷ Önce / sonra</button>
          </div>
          {mode === 'close' && <div className="gs-maphint below">Kapatmak istediğiniz sokağa tıklayın (iki kavşak arası kapanır)</div>}
          {mode === 'link' && <div className="gs-drawbar">
            <span className={drawOutside ? 'warn' : undefined}>{drawOutside
              ? 'Kırmızı kısım seçili alanın dışında: orada bina ve yol bilgisi yok. Geri al ile silin.'
              : drawPts.length ? 'Basılı tutup çizmeye devam edin; yolu bir sokağın üstünde bitirin' : 'Bir sokağın üstünden (kavşak ya da sokağın herhangi bir yeri) başlayın; fareyi basılı tutarak çizin'}</span>
            <button type="button" disabled={!strokes.length} onClick={undoDraw} title="Son düz parçayı siler (Ctrl+Z)">↶ Geri al</button>
            <button type="button" disabled={!strokes.length} onClick={() => setStrokes([])}>Temizle</button>
            <button type="button" onClick={() => chooseMode('link')}>İptal</button>
            <button type="button" className="primary" disabled={drawPts.length < 2 || drawOutside} title={drawOutside ? 'Önce alanın dışına taşan kırmızı kısmı silin' : undefined} onClick={finishLink}>✓ Çizimi bitir</button>
          </div>}
          {mode !== 'link' && !showCompare && sim.settings.connector && <div className="gs-drawbar compact">
            <button type="button" onClick={editLink} title="Yeni yolu kaldırır ve çizimi düzenlemek için geri getirir">{lastDraft ? '↶ Çizimi düzenle' : '↶ Yeniden çiz'}</button>
          </div>}
          {!mode && watch && !showCompare && <div className="gs-maphint below">
            {sim.status === 'building' ? 'Ağ yeniden kuruluyor…'
              : active === 'S1' && closure.length ? `Turuncu sokak kapalı: araçlar girmez, çevre sokaklardan dolaşır · ${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn`
              : active === 'S2' && connector ? `Yeşil çizgi yeni yol: araçlar kısa geliyorsa kullanır · ${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn`
              : `${fmt.int(sim.live?.vehicles ?? 0)} araç · ${fmt.int(sim.live?.t ?? 0)} sn · karşılaştırmak için S0 / S1 sekmelerini değiştirin`}
          </div>}
          {!showCompare && fresh && mapView !== 'none' && <FlowLegend fresh={fresh} level={flowLevel} spill={mapView === 'spill'} what={active === 'S2' ? 'yeni yol' : 'kapatma'} />}
          {!showCompare && <div className="gs-maptag">
            {active} / {SCENARIO_LABELS[active]}
            <span>{active === 'S0' ? 'Değiştirilmemiş temel ağ' : active === 'S1' ? 'Turuncu çizgi: kapatılan sokak' : 'Yeşil çizgi: çizdiğiniz yeni yol'}</span>
          </div>}
        </div>
        <div>
          <Panel title="Senaryo değişikliği">
            <div className="gs-region-id">
              <span className="gs-eyebrow">Aktif seçim</span><strong>{tName}</strong>
              <span>Harita {fmt.version(ws.transfer?.revision)} · {fmt.int(ws.simBuildings.length)} bina · {fmt.int(ws.simRoads.length)} yol parçası</span>
            </div>
            {active !== 'S2' ? <>
              {rejected && <Note tone="warning">{rejected.notFound ? 'Tıklanan yol simülasyon ağında bulunamadı.' : `${rejected.name || 'Seçilen sokak'} kapatılırsa bazı yerlere hiç ulaşılamıyor (ağ bölünüyor); bu yüzden kapatılmadı. Alternatif yolu olan bir sokak seçin.`}</Note>}
              {!s1 && !rejected && <p className="gs-muted" style={{ marginTop: 0 }}>Henüz kapatılan yol yok. Haritada "Yol kapat"a basıp bir sokağa tıklayın.</p>}
              <Detail label="Kapatılan yol">{s1 ? `${s1.name || 'Adsız sokak'}${s1.highway ? ` · ${s1.highway}` : ''}` : '—'}</Detail>
              <Detail label="İşlem">İki kavşak arası, iki yönde araç trafiğine kapalı</Detail>
              <Detail label="Alternatif rota" tone={check === false ? 'red' : check ? 'green' : undefined}>{check === null ? 'Kontrol edilecek' : check ? 'Ağ bağlı kalıyor' : 'Ağı bölüyor'}</Detail>
            </> : <>
              {linkRejected && <Note tone="warning">{LINK_PROBLEMS[linkRejected.problem] ?? LINK_PROBLEMS.invalid}</Note>}
              {linkOutside && <Note tone="warning">Bu yeni yol seçili alanın dışına taşıyor. Orada bina ve yol bilgisi olmadığı için yolun bir binadan geçip geçmediği denetlenemez. Harita üstündeki "Çizimi düzenle" ile alanın içinde yeniden çizin.</Note>}
              {!s2 && !linkRejected && <p className="gs-muted" style={{ marginTop: 0 }}>Henüz yeni yol yok. Haritada "Yeni yol çiz"e basın ve yolu fareyi basılı tutarak çizin.</p>}
              <Detail label="Yeni yol uzunluğu">{s2 ? `${fmt.int(s2.euclidM)} m` : '—'}</Detail>
              <Detail label="Bugün aradaki mesafe">{s2?.networkM != null ? `${fmt.int(s2.networkM)} m` : '—'}</Detail>
              <Detail label="Kısalma">{s2?.detour != null ? `${fmt.dec(s2.detour, 1)} kat dolanma ortadan kalkar` : '—'}</Detail>
              <Detail label="Bina ve yol kesişimi">{!s2 ? '—' : s2.buildingCheck === false ? 'Binalar denetlenemedi' : 'Binadan geçmiyor, yolu kavşaksız kesmiyor'}</Detail>
            </>}
            {active !== 'S2' && linkRejected && <Note tone="warning">Yeni yol: {LINK_PROBLEMS[linkRejected.problem] ?? LINK_PROBLEMS.invalid}</Note>}
            <Note>Kapatılacak sokağı ve yeni yolu siz seçersiniz; sistem kendiliğinden yol kapatmaz ya da eklemez. Kapatma ağı bölüyorsa, yeni yol binadan geçiyor ya da mevcut yolu kavşaksız kesiyorsa kurulmaz. Deneyde kullanılacaksa seçimi sonuçları görmeden yapın.</Note>
            <Field label="Senaryo notu"><input className="gs-input" value={note} onChange={e => setNote(e.target.value)} /></Field>
            <Button disabled={active === 'S2' || closureId == null} onClick={runCheck}>Ağ bağlantısını kontrol et</Button>
            {closure.length > 0 && active !== 'S2' && <p className="gs-footnote">Kapatılan uzunluk: {fmt.int(s1?.lengthM ?? closure.reduce((s, r) => s + lineLengthM(r.geometry.coordinates), 0))} m</p>}
          </Panel>
          <Panel title={target === 'S2' ? 'Yeni yolun etkisi' : 'Kapatmanın etkisi'}>
            {!(target === 'S2' ? s2 : s1info) ? <p className="gs-muted" style={{ margin: 0 }}>{target === 'S2' ? 'Önce haritada "Yeni yol çiz" ile bir yol çizin.' : 'Önce haritada "Yol kapat" ile bir sokak kapatın.'}</p> : <>
              <p className="gs-muted" style={{ marginTop: 0 }}>Mevcut ağ ile {target === 'S2' ? 'yeni yollu ağ' : 'kapatılmış ağ'} aynı araç talebiyle karşılaştırılır: 3 yoğunluk × 10 tohum × 2 durum = 60 koşu.</p>
              {impact.status === 'running'
                ? <Button block onClick={impact.stop}>Ölçülüyor… {impact.done} / {impact.total} · durdur</Button>
                : <Button primary block disabled={sim.status === 'building'} onClick={runImpact}>{sim.status === 'building' ? 'Ağ kuruluyor…' : fresh ? 'Yeniden ölç' : 'Etkiyi ölç'}</Button>}
              {impact.status === 'error' && impact.key === impactKey && <Note tone="warning">{impact.error}</Note>}
              {fresh && <>
                <ImpactCards fresh={fresh} level={flowLevel} />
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
