import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Timer, Gauge, CarFront, CircleCheck, Play, Pause, RotateCcw, Crosshair, Camera } from 'lucide-react';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM } from '@deck.gl/core';
import { useWorkspace } from '../app/WorkspaceContext';
import CityScene from '../app/CityScene';
import SimToolbar from '../app/SimToolbar';
import useSimView from '../app/useSimView';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { Button, Detail, Dialog, Empty, Field, Note, Panel, Pill, Segment, Stat, Stats } from '../app/ui';
import { LIVE_MEASURE_S, LIVE_TOTAL_S, LIVE_WARMUP_S } from '../app/liveSim';
import { DENSITY_LABELS, SCENARIO_LABELS, STUDY_DENSITIES, fmt, roadClassLabel } from '../app/constants';
import { ibbPlaceFor, ibbSettings } from '../app/ibbArea';
import { SEEDS } from '../simulation/rng';
import { IDM_DEFAULTS } from '../simulation/idm';
import { DT, ROUTING_DEFAULTS } from '../simulation/engine';
import { DEFAULT_EXTERNAL_SHARE } from '../simulation/demand';
import { useScenarioGeometry } from './Screen06ScenarioStudio';
import { CONGESTION_CLASSES, SIGNAL_COLORS, SPEED_CLASSES, vehicleState } from '../app/trafficLayers';
import { JUNCTION_DEFAULTS } from '../simulation/junctions';
import FpsTest from '../app/FpsTest';
import { PALETTE } from '../app/palette';
import LiveCharts from '../app/LiveCharts';
import { useSmoothVehicles } from '../app/vehicleMotion';
import LoadPanel from '../app/LoadPanel';
import ImpactPanel from '../app/ImpactPanel';
import CompareStage from '../app/CompareStage';
import IbbHourly from '../app/IbbHourly';
import { flowPaint } from '../app/impact3d';
import { flowChangeLayer } from '../app/flowLayer';
import { nearestRoad } from '../app/streetTools';
import { addClosure, closedIndexAt, fullScenario, removeClosure } from '../app/roadChanges';
import { PHASE_WINDOW_S, phaseSegments } from '../app/phaseTimeline';

// Kullanıcının araca verdiği rota kurulamadıysa nedeni
const GUIDE_PROBLEMS = {
  far: 'İşaretlediğiniz noktalardan biri yola uzak (60 m). Noktaları yolların üstüne koyun.',
  gone: 'Araç bu arada varış noktasına ulaştı ya da ağdan çıktı.',
  unreachable: 'Araç bu noktalardan birine ulaşamıyor (tek yön ya da kapalı yol). Başka nokta seçin.',
  here: 'Araç zaten bu noktada. Daha ileride bir nokta seçin.',
};
const GUIDE_RGB = PALETTE.guide;
const NO_CHANGE = { closure: [], connectors: [] };
import { PROFILE_LABELS, RESEARCH_PROFILE, applyProfile } from '../simulation/profiles';

const ROUTING_LABELS = {
  dynamic: 'Dinamik · güncel kenar süreleriyle, yolda yeniden rotalama',
  static: 'Statik · serbest akış en kısa yol, ağa girişte bir kez',
};

const SIGNAL_POLICY_LABELS = {
  osm: 'Yalnız OSM’de işaretli ışıklar',
  guess: 'OSM + akıllı kavşak tahmini (SUMO)',
  none: 'Işıksız (yalnız öncelik kuralları)',
};
const SIGNAL_MODE_LABELS = {
  fixed: 'Sabit süreli döngü',
  actuated: 'Akıllı · kuyruk ve boşluk uyarlamalı',
  greenWave: 'Yeşil dalga · koridor eşgüdümlü',
};

function ModelSettingsDialog({ onClose, name, settings, profile }) {
  const p = IDM_DEFAULTS, research = profile === 'research';
  const routing = settings.routing, signalPolicy = settings.signalPolicy ?? 'guess', signalMode = settings.signalMode ?? 'actuated';
  const signalCycle = settings.signalCycle ?? JUNCTION_DEFAULTS.cycle;
  return (
    <Dialog eyebrow="Simülasyon / model" title="Gelişmiş koşu ayarları" subtitle={`${name} · Araştırma protokolündeki başlangıç değerleri`} onClose={onClose}
      footer={<><span>Deneyler başlamadan önce parametreler dondurulur.</span><Button primary onClick={onClose}>Ayarları koru ve dön</Button></>}>
      <div className="gs-grid2">
        <section>
          <h3>Akıllı Sürücü Modeli / IDM</h3>
          <dl>
            <dt>Arzulanan hız v₀</dt><dd>{fmt.dec(p.v0, 1)} m/sn · {Math.round(p.v0 * 3.6)} km/sa</dd>
            <dt>Takip süresi T</dt><dd>{fmt.dec(p.T, 1)} sn</dd>
            <dt>Minimum mesafe s₀</dt><dd>{fmt.dec(p.s0, 1)} m</dd>
            <dt>Maksimum ivme a</dt><dd>{fmt.dec(p.a, 1)} m/sn²</dd>
            <dt>Konforlu yavaşlama b</dt><dd>{fmt.dec(p.b, 1)} m/sn²</dd>
            <dt>İvme üssü δ</dt><dd>{p.delta}</dd>
          </dl>
        </section>
        <section>
          <h3>Talep & ağ davranışı</h3>
          <dl>
            <dt>Talep kaynağı</dt><dd>Bina alanı × kat sayısı</dd>
            <dt>Düğüm çevresi</dt><dd>75 m yarıçap + taban ağırlık</dd>
            <dt>Kat bilgisi yoksa</dt><dd>Mahalle medyanı / tahmin</dd>
            {research ? <>
              <dt>Dış yolculuk</dt><dd>Yok · talep yalnız bina ağırlıklarından</dd>
              <dt>Varış süreci</dt><dd>Poisson</dd>
              <dt>Rota seçimi</dt><dd>{ROUTING_LABELS.static}</dd>
              <dt>Şerit sayısı</dt><dd>Her yönde 1</dd>
              <dt>Kavşak</dt><dd>Sinyalsiz · düğüm başına en az {fmt.dec(RESEARCH_PROFILE.nodeHeadway, 0)} sn aralık</dd>
              <dt>Birleştirme toleransı</dt><dd>{fmt.dec(RESEARCH_PROFILE.snapToleranceM, 1)} m · yalnız düğüm kimliği olmayan yollar</dd>
            </> : <>
            <dt>Dış yolculuk payı</dt><dd>%{Math.round(DEFAULT_EXTERNAL_SHARE * 100)} · sınır kapıları yol sınıfı × şeritle ağırlıklı</dd>
            <dt>Varış süreci</dt><dd>Poisson</dd>
            <dt>Rota seçimi</dt><dd>{ROUTING_LABELS[routing] ?? routing}</dd>
            <dt>Yeniden rotalama</dt><dd>{ROUTING_DEFAULTS.rerouteInterval} sn'de bir · algı farkı ±%{Math.round(ROUTING_DEFAULTS.perceptionNoise * 100)}</dd>
            <dt>Kenar süresi tahmini</dt><dd>Gözlenen hız · ~{ROUTING_DEFAULTS.adaptWindow} sn hareketli ortalama</dd>
            <dt>Şerit sayısı</dt><dd>OSM lanes etiketi; yoksa SUMO netconvert tür varsayılanı (otoyol/ana arter/birincil 2, diğerleri 1)</dd>
            <dt>Sinyal</dt><dd>{SIGNAL_POLICY_LABELS[signalPolicy] ?? signalPolicy} · {SIGNAL_MODE_LABELS[signalMode] ?? signalMode} ({signalCycle} sn döngü, {JUNCTION_DEFAULTS.yellow} sn sarı, {JUNCTION_DEFAULTS.allRed} sn tüm-kırmızı{settings.protectedLeft ? ', korunmalı sola dönüş' : ''})</dd>
            <dt>Sinyalsiz kavşak</dt><dd>Ana yol önceliği; eş sınıfta sağdan gelen; sola dönen karşıdan gelene yol verir</dd>
            <dt>Yol verme</dt><dd>Kritik boşluk {fmt.dec(JUNCTION_DEFAULTS.criticalGap, 1)} sn · ardışık geçiş {fmt.dec(JUNCTION_DEFAULTS.followUp, 1)} sn</dd>
            </>}
          </dl>
        </section>
      </div>
      <div className="gs-protocol"><span>Fizik adımı<b>{fmt.dec(DT, 1)} sn</b></span><span>Rastgelelik<b>Mulberry32</b></span><span>Tekrar<b>{SEEDS.length} sabit tohum</b></span></div>
      <Note>{research ? 'Önerideki sade model: sinyalizasyon, şerit değiştirme ve dinamik yeniden rotalama yoktur.' : <>Araç şeride dönüş yönüne göre girer, kavşakta dönüş hızıyla yavaşlar; yol boyunca şerit değiştirmez. Sinyal kontrolü sabit süreli, kuyruk/boşluk uyarlamalı veya koridor yeşil dalgası olarak seçilebilir. Alan sınırında kesilen yollar dış giriş/çıkış kapısı sayılır.</>}</Note>
    </Dialog>
  );
}

// Kavşak faz zaman çizelgesi: her faz bir satır; o faz etkinken yeşil / sarı, beklerken kırmızı. Sağ kenar "şimdi".
function PhaseTimeline({ history, phases }) {
  if (history.length < 2) return <div className="gs-phase-empty">Faz çizelgesi için simülasyonu oynatın.</div>;
  const W = 260, ROW = 9, GAP = 3, now = history[history.length - 1].t, t0 = now - PHASE_WINDOW_S;
  const x = t => ((Math.max(t, t0) - t0) / PHASE_WINDOW_S) * W;
  return (
    <svg className="gs-phase" width={W + 34} height={phases * (ROW + GAP) + 14} role="img" aria-label={`Son ${PHASE_WINDOW_S} saniyenin faz çizelgesi`}>
      {Array.from({ length: phases }, (_, p) => (
        <g key={p} transform={`translate(30, ${p * (ROW + GAP)})`}>
          <text x={-4} y={ROW - 1} textAnchor="end">F{p + 1}</text>
          {phaseSegments(history, p).map((s, i) => <rect key={i} x={x(s.t0)} width={Math.max(0.5, x(s.t1) - x(s.t0))} height={ROW} fill={s.color} />)}
        </g>
      ))}
      <text x={30} y={phases * (ROW + GAP) + 11}>−{PHASE_WINDOW_S} sn</text>
      <text x={30 + W} y={phases * (ROW + GAP) + 11} textAnchor="end">şimdi</text>
    </svg>
  );
}

// Haritanın üstündeki "gerçek veri" şeridi: günün saati seçilince talep ve hız İBB ölçümüne kalibre değerlerden gelir.
// Genişletilmiş harita görünümünde de görünür. Araştırma profilinde kapalıdır (önerideki model değişmesin).
function RealDataBar({ s, sim, live, research, place }) {
  if (research) {
    return (
      <div className="gs-realbar">
        <strong>Gerçek veri</strong>
        <span>Araştırma profili önerideki modeldir; İBB saati bu profilde kapalı.</span>
        <Button onClick={() => sim.configure({ profile: 'advanced' })}>Gelişmiş profile geç</Button>
      </div>
    );
  }
  const { covered } = place, hour = s.ibbHour, obs = hour != null ? place.obs.hours[hour]?.speedMedianKmh : null;
  return (
    <div className="gs-realbar">
      <strong>Gerçek veri · İstanbul</strong>
      <label>Saat
        <select className="gs-input" value={hour ?? ''} onChange={e => {
          if (e.target.value === '') { sim.configure({ ibbHour: null, speedFactor: 1 }); return; }
          const h = Number(e.target.value);
          sim.configure(ibbSettings(place, h));
        }}>
          <option value="">Elle yoğunluk</option>
          {Object.keys(place.cal.hourlyRate).map(h => <option key={h} value={h}>{String(h).padStart(2, '0')}:00 · İBB</option>)}
        </select>
      </label>
      {hour != null && (
        <span className="gs-realbar-compare" title={`Kalibrasyon ${place.name}; bugünkü motorla doğrulama hatası ≈ ${fmt.dec(place.check.validation.rmseKmh, 1)} km/sa`}>
          İBB {place.name} {String(hour).padStart(2, '0')}:00 ölçümü <b>{fmt.dec(obs, 1)} km/sa</b>{covered && <> · model <b>{live?.vehicles ? fmt.dec(live.meanSpeedKmh, 1) : '—'} km/sa</b></>} · λ = {fmt.dec(s.rate, 3)} araç/sn
        </span>
      )}
      {hour != null && !covered && (
        <span className="gs-realbar-warn">Bu alan ölçüm bölgesinin dışında: yalnız {place.name}’ün saatlik talebi uygulanır, hızlar birbiriyle kıyaslanamaz.</span>
      )}
    </div>
  );
}

export default function Screen07TrafficSim() {
  const ws = useWorkspace();
  const { sim } = ws;
  const [dialog, setDialog] = useState(false);
  const [followId, setFollowId] = useState(null);
  const view = useSimView();
  const { view3d, expanded, setExpanded, cameraCmd, leftDrag, heightScale, showTrails, showCongestion, showCharts, showLegend, editingJunctions, setEditingJunctions } = view;
  const [selectedJunctionKey, setSelectedJunctionKey] = useState(null);
  const smooth = useSmoothVehicles(sim.frame, { smooth: true, trailLength: 8 });
  // Haritaya her karede aynı ağ nesnesi gitsin; yeni nesne yol ağını baştan hazırlatır
  const mapNetwork = useMemo(() => (sim.network ? (showCongestion ? sim.network : { ...sim.network, hideCongestion: true }) : null), [sim.network, showCongestion]);
  const followed = vehicleState(smooth.frame, followId);
  // Rota verme: takip edilen araç için haritada sırayla tıklanan noktalar (sonuncusu varış)
  const [guiding, setGuiding] = useState(false);
  const [guidePts, setGuidePts] = useState([]);
  const [resume, setResume] = useState(false);
  const { guided, guide, clearGuided, play: simPlay } = sim, notify = ws.notify;
  const startGuide = () => {
    const wasPlaying = sim.status === 'playing';
    if (wasPlaying) sim.pause(); // nokta seçerken araç ilerlemesin
    setResume(wasPlaying); setGuidePts([]); setGuiding(true);
  };
  const cancelGuide = () => { setGuiding(false); setGuidePts([]); if (resume) simPlay(); setResume(false); };
  const applyGuide = () => { guide(followId, guidePts); setGuiding(false); };
  // Motorun cevabı: başarılıysa rota çizilir ve oynatma sürer; değilse neden bildirilir
  useEffect(() => {
    if (!guided) return;
    if (guided.ok) { notify(`Araç #${guided.vid} verdiğiniz rotayla gidiyor (mor çizgi).`); setGuidePts([]); }
    else { notify(GUIDE_PROBLEMS[guided.reason] ?? 'Rota verilemedi.', 'error'); if (guided.reason !== 'gone') setGuiding(true); }
    if (resume && guided.ok) { simPlay(); setResume(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guided?.at]);
  const guidedPath = guided?.ok && guided.vid === followId ? guided.path : null;
  // Darboğaz listesinde tıklanan yol (kuyruk çözülünce listeden düşse de vurgusu kalır; ikinci tıklama kapatır)
  const [hotspot, setHotspot] = useState(null);
  // Ekran görüntüsü (tez / sunum şekli): harita + alt köşede alan, senaryo, simülasyon saati
  const captureRef = useRef(null);
  const takeScreenshot = () => {
    const canvas = captureRef.current?.();
    if (!canvas) { ws.notify('Görüntü alınamadı: harita henüz çizilmedi.', 'error'); return; }
    const ctx = canvas.getContext('2d'), k = window.devicePixelRatio || 1;
    const st = applyProfile(sim.settings), label = `GeoSim · ${ws.transfer?.regionName ?? ws.regionName ?? ''} · ${st.scenario} ${SCENARIO_LABELS[st.scenario] ?? ''} · t = ${fmt.clock(sim.live?.t ?? 0)}${st.ibbHour != null ? ` · İBB ${String(st.ibbHour).padStart(2, '0')}:00` : ''}`;
    ctx.font = `${13 * k}px sans-serif`;
    const w = ctx.measureText(label).width + 20 * k;
    ctx.fillStyle = 'rgba(8, 14, 28, 0.78)'; ctx.fillRect(10 * k, canvas.height - 34 * k, w, 24 * k);
    ctx.fillStyle = '#f2f6ff'; ctx.fillText(label, 20 * k, canvas.height - 17 * k);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `geosim-${st.scenario}-${Math.round(sim.live?.t ?? 0)}sn.png`;
    a.click();
    ws.notify('Harita görüntüsü indirildi.');
  };
  const network = sim.network;
  const overlayLayers = useMemo(() => {
    const out = [];
    if (hotspot && network?.edges && network.origin) {
      const paths = hotspot.edges.map(ei => network.edges[ei]).filter(Boolean);
      const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [network.origin.lon0, network.origin.lat0, 0],
        data: paths, getPath: d => d, widthUnits: 'pixels', capRounded: true, jointRounded: true, pickable: false };
      out.push(new PathLayer({ ...common, id: 'hotspot-glow', getColor: [255, 150, 40, 70], getWidth: 18 }));
      out.push(new PathLayer({ ...common, id: 'hotspot-line', getColor: [255, 170, 60, 230], getWidth: 5 }));
    }
    if (guidedPath) out.push(new PathLayer({ id: 'guided-route', data: [guidedPath], getPath: d => d, getColor: [...GUIDE_RGB, 210], getWidth: 4, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
    if (guidePts.length) out.push(new ScatterplotLayer({ id: 'guide-points', data: guidePts.map((p, i) => ({ p, last: i === guidePts.length - 1 })), getPosition: d => d.p,
      getRadius: d => (d.last ? 8 : 6), radiusUnits: 'pixels', getFillColor: d => (d.last ? [255, 255, 255, 255] : [...GUIDE_RGB, 255]), getLineColor: [...GUIDE_RGB, 255], lineWidthMinPixels: 2, stroked: true,
      updateTriggers: { getRadius: guidePts.length, getFillColor: guidePts.length } }));
    return out;
  }, [guidedPath, guidePts, hotspot, network]);
  const endFollow = reason => {
    setFollowId(null); setGuiding(false); setGuidePts([]); clearGuided();
    if (reason === 'arrived') ws.notify('Takip edilen araç varış noktasına ulaştı ya da ağdan çıktı.');
  };
  const followRandom = () => {
    const ids = sim.frame?.ids;
    if (!ids?.length) { ws.notify('Takip için ağda araç yok; simülasyonu başlatın.', 'error'); return; }
    // En yavaş araçlardan birini seç: sıkışmayı yakından izlemek için daha bilgilendirici
    let pick = 0;
    for (let i = 1; i < ids.length; i++) if (sim.frame.data[i * 4 + 3] < sim.frame.data[pick * 4 + 3]) pick = i;
    setFollowId(ids[Math.random() < 0.5 ? pick : Math.floor(Math.random() * ids.length)]);
  };
  const { scenarios, shapes } = useScenarioGeometry();
  const live = sim.live, report = sim.report, s = applyProfile(sim.settings), research = s.profile === 'research';
  const [sideTab, setSideTab] = useState('traffic');
  // Etki: kapatılan ya da eklenen yolun canlı önce / sonra görünümü ve ölçülen farkı
  const target = s.scenario !== 'S0' ? s.scenario : fullScenario(scenarios) ?? 'S1';
  const change = scenarios[target];
  const study = ws.impactStudy.of(target);
  const [comparing, setComparing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [impactLevel, setImpactLevel] = useState('medium');
  const [showDiff, setShowDiff] = useState(true);
  const [pickedStreet, setPickedStreet] = useState(null);
  // Kayıtlı deney açıldıysa Etki sekmesi, istendiyse yan yana görünüm açık gelir
  const { compareRequest, setCompareRequest } = ws;
  useEffect(() => { if (compareRequest) { setSideTab('impact'); setComparing(true); setCompareRequest(false); } }, [compareRequest, setCompareRequest]);
  const compareOn = comparing && !!change;
  const changeHighlight = shapes[target] ?? NO_CHANGE;
  // Karşılaştırma, değişen yolun çevresine yakınlaşmış açılır (her yönde ~30 m)
  const changeBounds = useMemo(() => {
    const b = boundsOfFeatures([...changeHighlight.closure, ...changeHighlight.connectors.map(coordinates => ({ geometry: { coordinates } }))]);
    if (!b) return null;
    const dy = 30 / 111320, dx = dy / Math.cos(b.south * Math.PI / 180);
    return { west: b.west - dx, east: b.east + dx, south: b.south - dy, north: b.north + dy };
  }, [changeHighlight]);
  const flows = study.fresh?.flows?.[impactLevel];
  // deck.gl katmanı tek haritaya aittir: tek harita ↔ yan yana geçişinde yeniden kurulur (compareOn bağımlılığı bu yüzden)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const diffLayers = useMemo(() => (showDiff && flows ? (view3d ? flowPaint(flows, pickedStreet) : flowChangeLayer(flows)) : []), [showDiff, flows, view3d, pickedStreet, compareOn]);
  const setCompare = on => { if (on) { sim.pause(); setFollowId(null); setGuiding(false); } setComparing(on); };
  const closeStreet = info => {
    const road = info.coordinate && nearestRoad(ws.simRoads, info.coordinate);
    if (!road) { ws.notify('Burada araç yolu yok. Doğrudan bir sokağın üstüne tıklayın.', 'error'); return; }
    if (sim.status === 'building') { ws.notify('Ağ kuruluyor; bitince bir sonraki sokağa tıklayın.'); return; }
    // Seçim açık kalır: arka arkaya istenen kadar sokak kapatılır; kapalı sokağa tıklamak onu yeniden açar
    const all = shapes[fullScenario(scenarios)]?.closure ?? [], reopen = closedIndexAt(all, ws.simRoads, info.coordinate);
    setPickedStreet(null);
    sim.configure(reopen != null ? removeClosure(sim.settings, reopen) : addClosure(sim.settings, { wayId: String(road.id), lonLat: [info.coordinate[0], info.coordinate[1]] }));
    ws.notify(reopen != null ? 'Sokak yeniden açılıyor.' : 'Tıkladığınız sokak parçası (iki kavşak arası) kapatılıyor.');
  };
  const onChanged = () => { setComparing(false); setPickedStreet(null); };
  const place = useMemo(() => ibbPlaceFor(ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)), [ws.transfer?.bounds, ws.simRoads]);
  // Saat seçiliyken başka bölgeye geçilirse o bölgenin talebi ve hız çarpanı uygulanır
  useEffect(() => {
    if (sim.settings.ibbHour != null && sim.settings.speedFactor !== place.cal.speedFactor) sim.configure(ibbSettings(place, sim.settings.ibbHour));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.name]);
  // Sıkışan yola tıklanınca yol parlar ve kamera oraya uçar; ikinci tıklama vurguyu kaldırır
  const pickHotspot = h => {
    if (hotspot?.key === h.key) { setHotspot(null); return; }
    setHotspot({ key: h.key, edges: h.edges });
    const o = network?.origin, pts = h.edges.flatMap(ei => network?.edges?.[ei] ?? []);
    if (!o || !pts.length) return;
    const ky = 6371008.8 * Math.PI / 180, kx = ky * Math.cos(o.lat0 * Math.PI / 180);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    if (followId != null) { setFollowId(null); clearGuided(); }
    view.turn({ bounds: { west: o.lon0 + Math.min(...xs) / kx, east: o.lon0 + Math.max(...xs) / kx, south: o.lat0 + Math.min(...ys) / ky, north: o.lat0 + Math.max(...ys) / ky } });
  };
  const name = ws.transfer ? `${ws.transfer.regionName} / ${ws.transfer.id}` : `${ws.regionName} · tüm alan`;
  const jxCounts = live?.junctionCounts ?? report?.junctions;
  const overrides = s.signalOverrides ?? {};
  const overrideCount = Object.keys(overrides).length;
  const hasSignals = (jxCounts?.signal ?? 0) > 0 || (s.signalPolicy ?? 'guess') !== 'none' || overrideCount > 0;
  const allJunctions = useMemo(() => sim.network?.junctions ?? [], [sim.network?.junctions]);
  const selectedJunction = selectedJunctionKey
    ? allJunctions.find(j => (j.clusterKey ?? j.key) === selectedJunctionKey || j.key === selectedJunctionKey) ?? null
    : null;
  const selectedTiming = useMemo(() => {
    if (!selectedJunction || selectedJunction.type !== 'signal') return null;
    const sigList = allJunctions.filter(j => j.type === 'signal');
    const idx = sigList.findIndex(j => j.id === selectedJunction.id);
    const buf = sim.frame?.signalTiming;
    if (idx < 0 || !buf || buf.length < (idx + 1) * 4) return null;
    return { phase: buf[idx * 4], state: buf[idx * 4 + 1], remainingS: buf[idx * 4 + 2], queue: buf[idx * 4 + 3] };
  }, [selectedJunction, allJunctions, sim.frame?.signalTiming]);
  // Seçilen ışıklı kavşağın faz geçmişi (son PHASE_WINDOW_S sn): her karede gelen faz / lamba durumu biriktirilir
  const [phaseHist, setPhaseHist] = useState([]);
  useEffect(() => { setPhaseHist([]); }, [selectedJunctionKey]);
  const frameT = sim.frame?.t;
  useEffect(() => {
    if (!selectedTiming || frameT == null) return;
    setPhaseHist(h => {
      const restart = h.length && frameT < h[h.length - 1].t; // sıfırlama / senaryo değişimi
      const keep = restart ? [] : h.filter(x => x.t > frameT - PHASE_WINDOW_S);
      return [...keep, { t: frameT, phase: selectedTiming.phase, state: selectedTiming.state }];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameT]);
  // Klavye kısayolları (sunumda fareye gerek kalmasın). Dinleyici bir kez bağlanır, güncel işlevleri ref'ten okur.
  const keysRef = useRef(null);
  keysRef.current = {
    toggle: () => { if (compareOn || !sim.report || sim.status === 'error') return; if (sim.status === 'playing') sim.pause(); else sim.play(); },
    reset: () => { if (!sim.report) return; setFollowId(null); sim.reset(); },
    view3d: () => view.setView3d(v => !v),
    fit: () => { if (followId == null) view.turn({ fit: true }); },
    follow: () => (followId != null ? setFollowId(null) : followRandom()),
    shot: () => takeScreenshot(),
    escape: () => { if (closing) setClosing(false); else if (guiding) cancelGuide(); else if (followId != null) setFollowId(null); else setSelectedJunctionKey(null); },
  };
  useEffect(() => {
    const onKey = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
      if (document.querySelector('.gs-dialog-backdrop')) return; // pencere açıkken kısayollar arkadaki koşuyu etkilemesin
      const k = keysRef.current, map = { ' ': k.toggle, r: k.reset, R: k.reset, '3': k.view3d, t: k.follow, T: k.follow, f: k.fit, F: k.fit, p: k.shot, P: k.shot, Escape: k.escape };
      const fn = map[e.key];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const setJunctionOverride = (key, value) => {
    const next = { ...overrides };
    if (value == null) delete next[key]; else next[key] = value;
    sim.configure({ signalOverrides: next });
  };

  if (ws.simRoads.length < 2 && (ws.isAnalyzing || ws.editor.busy)) {
    return <Panel><Empty>{ws.isAnalyzing ? `${ws.regionName} yükleniyor…` : 'Çalışma alanı açılıyor…'}</Empty></Panel>;
  }
  if (ws.simRoads.length < 2) {
    return (
      <section className="gs-welcome">
        <div>
          <div className="gs-eyebrow">3B trafik simülasyonu</div>
          <h2>Önce bir <em>alan seçin.</em></h2>
          <p>Haritada incelemek istediğiniz bölgeyi seçin. Analizden sonra yol ağını simülasyona aktarın.</p>
          <Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>
        </div>
        <div className="gs-hero-map"><CityScene /></div>
      </section>
    );
  }

  const t = live?.t ?? 0, total = LIVE_TOTAL_S;
  const inWarmup = t < LIVE_WARMUP_S;
  const running = sim.status === 'playing';
  const finished = t >= total - 1e-6;
  const completion = live?.entered ? live.completedTotal / live.entered : null;
  const highlight = closing ? shapes[fullScenario(scenarios)] ?? NO_CHANGE : s.scenario === 'S0' ? NO_CHANGE : changeHighlight;
  const densityKey = Object.entries(STUDY_DENSITIES).find(([, v]) => v === s.rate)?.[0];

  return (
    <>
      <div className="gs-simcontext">
        <div className="gs-region-id">
          <span className="gs-eyebrow">Aktif seçim</span><strong>{name}</strong>
          <span>Harita {fmt.version(ws.mapRevision)} · {fmt.int(ws.simBuildings.length)} bina · {fmt.int(ws.simRoads.length)} yol parçası</span>
        </div>
        <Segment value={s.scenario} onChange={v => sim.configure({ scenario: v })}
          options={['S0', 'S1', 'S2', 'S3'].map(k => ({ value: k, label: `${k} ${SCENARIO_LABELS[k]}`, disabled: k !== 'S0' && !report?.scenarios?.[k] }))} />
        {ws.transfer?.purpose?.startsWith('Bilimsel') ? <Pill>Deney modu</Pill> : <Pill tone="amber">Keşifsel simülasyon</Pill>}
      </div>
      {!compareOn && <Stats compact className="gs-metrics">
        <Stat icon={Timer} metric="blue" label="Ortalama seyahat" value={live?.meanTravelTimeS != null ? `${Math.round(live.meanTravelTimeS)} sn` : '—'} hint={t === 0 ? 'Ölçüm 60. sn’de başlar' : inWarmup ? 'Isınma sürüyor; ölçüm 60. sn’de başlar' : 'Ölçüm penceresinde tamamlanan'} />
        <Stat icon={Gauge} metric="teal" label="Ortalama hız" value={live?.vehicles ? `${fmt.dec(live.meanSpeedKmh, 1)} km/sa` : '—'} hint="Ağdaki araçların anlık ortalaması" />
        <Stat icon={CarFront} metric="violet" label="Aktif araç" value={fmt.int(live?.vehicles)} hint={live?.backlog ? `${live.backlog} araç girişte bekliyor` : 'Ağdaki araç sayısı'} />
        <Stat icon={CircleCheck} metric="amber" label="Tamamlanma" value={fmt.pct(completion)} hint="Tamamlanan / ağa giren" />
      </Stats>}
      <div className="gs-cols sim">
        <div>
          {compareOn && <CompareStage key={target} ws={ws} settings={s} target={target} highlight={changeHighlight} bounds={changeBounds} view={view} extraAfter={diffLayers} onClose={() => setCompare(false)} toolbar={<SimToolbar view={view} compare />} />}
          {!compareOn && <>
          <div className={expanded ? 'gs-stage expanded' : 'gs-stage'}>
          <SimToolbar view={view} showJunctions={!research && s.junctionControl === 'rules'} />
          <RealDataBar s={s} sim={sim} live={live} research={research} place={place} />
          <div className="gs-mapframe sim">
            <GeoMap variant="traffic" refitKey={expanded} area={ws.transfer?.marginM ? ws.transfer.ring : undefined} buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} pickable={false}
              vehicles={['playing', 'paused'].includes(sim.status) || t > 0 ? smooth.frame : sim.frame} view3d={view3d} cameraCmd={cameraCmd} heightScale={heightScale} leftDrag={leftDrag} trails={showTrails ? smooth.trails : null} network={mapNetwork}
              lightMode={view.lightMode} lightHour={s.ibbHour ?? null} carColors={view.carColors} photoGround={view.groundMode === 'photo'}
              captureRef={captureRef} followId={followId} onFollowEnd={endFollow} overlayLayers={overlayLayers} extraLayers={s.scenario === 'S0' ? undefined : diffLayers} cursor={guiding || closing ? 'crosshair' : editingJunctions ? 'pointer' : undefined}
              editingJunctions={!research && s.junctionControl === 'rules' && editingJunctions} selectedJunctionKey={selectedJunctionKey}
              onClick={info => {
                if (closing) { closeStreet(info); return; }
                if (guiding) { if (info.coordinate) setGuidePts(p => [...p, [info.coordinate[0], info.coordinate[1]]]); return; }
                if (info.object?.isSignalHead && info.object.key) { setSelectedJunctionKey(info.object.key); return; }
                if (info.object?.isJunctionMarker) { const j = info.object.junction; setSelectedJunctionKey(j.clusterKey ?? j.key); return; }
                if (info.object?.vid != null) { setFollowId(info.object.vid); clearGuided(); return; }
                if (selectedJunctionKey && !info.object) setSelectedJunctionKey(null);
              }}
              fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)}>
              <div className="gs-mapoverlay">
                <Pill tone={inWarmup ? 'amber' : undefined}>{running && <i className="gs-livedot" />}{inWarmup ? 'Isınma' : finished ? 'Tamamlandı' : 'Ölçüm'} · {fmt.clock(t)} / {fmt.clock(total)}</Pill>
                <span>{ws.transfer ? `${ws.transfer.id} sınırı${ws.transfer.marginM ? ` + ${ws.transfer.marginM} m bağlantı yolu` : ''}` : 'Tüm alan'} · {s.scenario}</span>
              </div>
              <div className="gs-maptip" key={`${view3d}${leftDrag}`}>{view3d ? (leftDrag === 'rotate' ? 'Sol sürükle: döndür ve eğ · Sağ sürükle: kaydır · Tekerlek: yakınlaş' : 'Sol sürükle: kaydır · Sağ sürükle: döndür ve eğ · Tekerlek: yakınlaş') : 'Sol sürükle: kaydır · Sağ sürükle ya da ⟲ ⟳: döndür · Tekerlek: yakınlaş'}</div>
              {showCharts && (t > 0 || running) && <LiveCharts live={live} frame={sim.frame} />}
              {showLegend && <div className="gs-densitylegend vehicles">
                <b>Yolda (dur çizgisinden geriye)</b>
                {CONGESTION_CLASSES.map(c => <span key={c.label}><i style={{ background: `rgb(${c.rgb.join(',')})` }} />{c.label}</span>)}
                <b>{view.carColors === 'real' ? 'İz rengi: araç hızı' : 'Araç hızı'}</b>
                {SPEED_CLASSES.map(c => <span key={c.label}><i style={{ background: `rgb(${c.rgb.join(',')})` }} />{c.label}</span>)}
                {sim.network?.signals?.length > 0 && <>
                  <b>Trafik ışığı & dur çizgisi</b>
                  <span><i style={{ background: `rgb(${SIGNAL_COLORS[2].join(',')})`, borderRadius: '50%' }} />Yeşil</span>
                  <span><i style={{ background: `rgb(${SIGNAL_COLORS[1].join(',')})`, borderRadius: '50%' }} />Sarı</span>
                  <span><i style={{ background: `rgb(${SIGNAL_COLORS[0].join(',')})`, borderRadius: '50%' }} />Kırmızı</span>
                </>}
                {sim.network?.levels?.some(l => l > 0) && <>
                  <b>Üst geçit</b>
                  <span><i style={{ background: 'rgb(58,72,79)', outline: '1.5px solid rgb(176,194,200)' }} />Açık kenarlı, gölgeli yol: köprü (alttaki araç görünmez)</span>
                </>}
                {view3d && <>
                  <b>3B görünüm</b>
                  <span>Bina tabanı, yüksekliği ve yollar veriden gelir; yüksekliği bilinmeyen bina 3 kat çizilir.</span>
                  <span>Cephe, pencere, çatı, araç modeli ve boyası ile parklardaki ağaçlar temsilîdir.</span>
                  <span>Binanın arkasında kalan araç gizlenir; görmek için bina yüksekliğini kısaltın ya da aracı takip edin (çevresindeki binalar alçalır).</span>
                </>}
                {showTrails && <><b>İz</b><span>Aracın arkasındaki solan çizgi: son ~1 sn'de geçtiği yol, hız renginde</span></>}
                <small>Kırmızı stop lambası: duran araç · Takip için araca tıklayın</small>
              </div>}
              {closing && <div className="gs-maphint">Kapatmak istediğiniz sokaklara sırayla tıklayın; kapalı sokağa tıklarsanız açılır · Esc: bitir</div>}
              {guiding && <div className="gs-maphint">Aracın geçmesini istediğiniz yerlere sırayla tıklayın; son nokta varış noktasıdır · {guidePts.length} nokta</div>}
              {followed && (
                <div className="gs-followcard">
                  <b>Araç #{followed.id} takipte{guidedPath ? ' · sizin rotanızda' : ''}</b>
                  <span>{Math.round(followed.v * 3.6)} km/sa · {followed.v < 0.5 ? 'duruyor' : followed.v < 2 ? 'kuyrukta ilerliyor' : 'hareket halinde'}</span>
                  {!guiding ? <>
                    <button type="button" className="gs-linkbtn" onClick={startGuide}>{guidedPath ? 'Rotayı değiştir' : 'Rota ver'}</button>
                    <button type="button" className="gs-linkbtn" onClick={() => { setFollowId(null); clearGuided(); }}>Takibi bırak</button>
                  </> : <>
                    <button type="button" className="gs-linkbtn" disabled={!guidePts.length} onClick={applyGuide}>Rotayı uygula</button>
                    <button type="button" className="gs-linkbtn" disabled={!guidePts.length} onClick={() => setGuidePts(p => p.slice(0, -1))}>Son noktayı sil</button>
                    <button type="button" className="gs-linkbtn" onClick={cancelGuide}>İptal</button>
                  </>}
                </div>
              )}
              {selectedJunction && !research && s.junctionControl === 'rules' && (
                <div className="gs-followcard" style={{ top: followed ? 176 : 56 }}>
                  <b>
                    {selectedJunction.type === 'signal'
                      ? `Sinyalli kavşak (${selectedJunction.source === 'osm' ? 'OSM' : selectedJunction.source === 'guess' ? 'Tahmin' : 'Elle'})`
                      : selectedJunction.type === 'priority' ? 'Ana-tali kavşak' : 'Eşit kavşak (sağdan gelen)'}
                  </b>
                  {selectedJunction.type === 'signal' && selectedTiming ? (
                    <span>
                      <i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', marginRight: 6, background: `rgb(${SIGNAL_COLORS[selectedTiming.state]?.join(',') ?? '232,64,52'})` }} />
                      Faz {selectedTiming.phase + 1}/{selectedJunction.phases?.length ?? 2} · {selectedTiming.state === 2 ? 'Yeşil' : selectedTiming.state === 1 ? 'Sarı' : 'Kırmızı'} ({fmt.dec(selectedTiming.remainingS, 1)} sn) · Kuyruk: {Math.round(selectedTiming.queue)} araç
                      <PhaseTimeline history={phaseHist} phases={selectedJunction.phases?.length ?? 2} />
                    </span>
                  ) : (
                    <span>{selectedJunction.approaches} yaklaşım · Işık yok</span>
                  )}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {selectedJunction.type === 'signal' ? (
                      <button type="button" className="gs-linkbtn" onClick={() => setJunctionOverride(selectedJunction.clusterKey ?? selectedJunction.key, 'unsignalized')}>× Işığı kaldır</button>
                    ) : (
                      <button type="button" className="gs-linkbtn" onClick={() => setJunctionOverride(selectedJunction.clusterKey ?? selectedJunction.key, 'signal')}>+ Trafik ışığı ekle</button>
                    )}
                    {overrides[selectedJunction.clusterKey ?? selectedJunction.key] && (
                      <button type="button" className="gs-linkbtn" onClick={() => setJunctionOverride(selectedJunction.clusterKey ?? selectedJunction.key, null)}>↺ Otomatiğe dön</button>
                    )}
                    <button type="button" className="gs-linkbtn" onClick={() => setSelectedJunctionKey(null)}>Kapat</button>
                  </div>
                </div>
              )}
              {sim.status === 'building' && <div className="gs-mapempty">Yol grafı ve talep kuruluyor…</div>}
              {sim.status === 'error' && <div className="gs-mapempty"><div className="gs-note error">{sim.error}</div></div>}
            </GeoMap>
          </div>
          <div className="gs-player">
            <Button primary={!running} disabled={!report || sim.status === 'error' || (finished && !running)} onClick={running ? sim.pause : sim.play}>
              {running ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
              {running ? 'Duraklat' : t > 0 ? 'Sürdür' : 'Başlat'}
            </Button>
            <Button disabled={!report} onClick={() => { setFollowId(null); sim.reset(); }}><RotateCcw size={15} />Sıfırla</Button>
            {followId != null ? <Button onClick={() => setFollowId(null)}>Takibi bırak</Button>
              : <Button disabled={!sim.frame?.count} onClick={followRandom}><Crosshair size={15} />Araç takip et</Button>}
            <time>{fmt.clock(t)}</time>
            <div className="gs-track"><span style={{ width: `${Math.min(1, t / total) * 100}%` }} /></div>
            <time>{fmt.clock(total)}</time>
            <select className="gs-input" style={{ width: 70 }} aria-label="Oynatma hızı" value={s.speed} onChange={e => sim.configure({ speed: Number(e.target.value) })}>
              {[1, 2, 5, 10].map(v => <option key={v} value={v}>{v}×</option>)}
            </select>
            <Button onClick={takeScreenshot} aria-label="Görüntü indir" title="Haritanın görüntüsünü PNG olarak indir (P)"><Camera size={15} /></Button>
            <Button title="Senaryo karşılaştırması ekranını aç" onClick={() => { setExpanded(false); ws.setScreen(8); }}>Karşılaştır →</Button>
          </div>
          </div>
          <div className="gs-buttonrow" style={{ alignItems: 'center' }}><FpsTest sim={sim} areaName={name} notify={ws.notify} drawing={`tüm araçlar · ${view3d ? '3B' : '2B'}${showTrails ? ' · izli' : ''} · yumuşatma açık`} /></div>
          <p className="gs-footnote">Kısayollar: <kbd>Boşluk</kbd> oynat / duraklat · <kbd>R</kbd> sıfırla · <kbd>3</kbd> 3B / 2B · <kbd>F</kbd> alana sığdır · <kbd>T</kbd> araç takip · <kbd>P</kbd> görüntü indir · <kbd>Esc</kbd> takibi / seçimi bırak</p>
          <p className="gs-footnote">Gösterim: temsili araç konumları · Model: IDM / {s.routing === 'dynamic' ? 'dinamik rota' : 'statik Dijkstra'} · Fizik adımı {fmt.dec(DT, 1)} sn · Sonuçlar göreli senaryo karşılaştırması içindir.</p>
          </>}
        </div>
        <div className="gs-simside">
          <Segment value={sideTab} onChange={setSideTab} options={[{ value: 'traffic', label: 'Trafik' }, { value: 'impact', label: 'Etki' }, { value: 'settings', label: 'Ayarlar' }, { value: 'network', label: 'Ağ' }]} />
          {/* Sekmeler gizlenir, sökülmez: yük testi başka sekmeye geçince durmasın */}
          <div hidden={sideTab !== 'traffic'}>
          {live && (
            <Panel title="Sıkışan yollar">
              {live.hotspots?.length ? (
                <ol className="gs-hotspots">
                  {live.hotspots.map(h => (
                    <li key={h.key}>
                      <button type="button" className={hotspot?.key === h.key ? 'active' : ''} title="Haritada göster" onClick={() => pickHotspot(h)}>
                        <strong>{h.name ?? (h.highway ? roadClassLabel(h.highway) : 'Adsız yol')}</strong>
                        <span>{h.queued} araç kuyrukta · ort. {fmt.dec(h.meanSpeedKmh, 0)} km/sa</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <Note>Şu an kuyruk oluşan yol yok (en az 2 araç, 7 km/sa altı).</Note>}
              {hotspot && <button type="button" className="gs-linkbtn" onClick={() => setHotspot(null)}>Vurguyu kaldır</button>}
            </Panel>
          )}
          <LoadPanel ws={ws} />
          {!research && <IbbHourly hour={s.ibbHour} place={place} live={live} onPick={h => sim.configure(ibbSettings(place, h))} />}
          </div>
          <div hidden={sideTab !== 'impact'}>
            <ImpactPanel ws={ws} target={target} info={change} study={study} comparing={compareOn} onCompare={setCompare} closing={closing} onClosing={on => { setClosing(on); if (on) setComparing(false); }} onChanged={onChanged} scenarios={scenarios}
              level={impactLevel} setLevel={setImpactLevel} showDiff={showDiff} setShowDiff={setShowDiff} selected={pickedStreet} setSelected={setPickedStreet}
              flyTo={b => { if (b) { setFollowId(null); view.turn({ bounds: b }); } }} />
          </div>
          <div hidden={sideTab !== 'settings'}>
          <Panel title="Koşu ayarları">
            <Field label="Model profili">
              <select className="gs-input" value={s.profile} onChange={e => sim.configure({ profile: e.target.value })}>
                {Object.entries(PROFILE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            {research && <Note>Ana deneyin modeli: rota, şerit ve kavşak ayarları kilitli.</Note>}
            <Field label="Araç yoğunluğu">
              <select className="gs-input" value={s.rate} onChange={e => sim.configure({ rate: Number(e.target.value) })}>
                {Object.entries(STUDY_DENSITIES).map(([k, v]) => <option key={k} value={v}>{DENSITY_LABELS[k]} · λ = {fmt.dec(v, 3)} araç/sn</option>)}
                {!densityKey && <option value={s.rate}>Özel · λ = {fmt.dec(s.rate, 2)}</option>}
              </select>
            </Field>
            <Field label="Rastgelelik tohumu">
              <select className="gs-input" value={s.seed} onChange={e => sim.configure({ seed: Number(e.target.value) })}>
                {SEEDS.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            </Field>
            <Field label="Kat varsayımı">
              <select className="gs-input" value={s.floorsMode} onChange={e => sim.configure({ floorsMode: e.target.value })}>
                <option value="median">Kaynak / mahalle medyanı</option><option value="one">Tüm binalarda kat = 1</option>
              </select>
            </Field>
            <Field label="Rota seçimi">
              <select className="gs-input" disabled={research} value={s.routing} onChange={e => sim.configure({ routing: e.target.value })}>
                <option value="dynamic">Dinamik · yolda yeniden rotalama</option><option value="static">Statik · en kısa yol (eski model)</option>
              </select>
            </Field>
            <Field label="Şerit modeli">
              <select className="gs-input" disabled={research} value={s.laneMode} onChange={e => sim.configure({ laneMode: e.target.value })}>
                <option value="osm">Çok şerit · OSM etiketi / sınıf varsayımı</option><option value="single">Her yönde tek şerit (eski model)</option>
              </select>
            </Field>
            <Field label="Kavşak modeli">
              <select className="gs-input" disabled={research} value={s.junctionControl} onChange={e => sim.configure({ junctionControl: e.target.value })}>
                <option value="rules">Sinyal + öncelik kuralları</option><option value="simple">Basit geçiş kapısı (eski model)</option>
              </select>
            </Field>
            {!research && s.junctionControl === 'rules' && (
              <>
                <Field label="Trafik ışığı kaynağı">
                  <select className="gs-input" value={s.signalPolicy ?? 'guess'} onChange={e => sim.configure({ signalPolicy: e.target.value })}>
                    <option value="guess">OSM + Akıllı kavşak tahmini (SUMO)</option>
                    <option value="osm">Yalnız OSM’de işaretli ışıklar</option>
                    <option value="none">Işıksız (yalnız öncelik kuralı)</option>
                  </select>
                </Field>
                {jxCounts && jxCounts.signal === 0 && (
                  <Note>Bu bölgede henüz ışıklı kavşak yok. Üstteki <b>Kavşaklar</b> düğmesine basıp haritada istediğiniz kavşağa tıklayarak ışık ekleyebilirsiniz.</Note>
                )}
                <Field label="Sinyal kontrolü">
                  <select className="gs-input" disabled={!hasSignals} value={s.signalMode ?? 'actuated'} onChange={e => sim.configure({ signalMode: e.target.value })}>
                    <option value="fixed">Sabit süreli döngü</option>
                    <option value="actuated">Akıllı · kuyruk/boşluk uyarlamalı</option>
                    <option value="greenWave">Yeşil dalga · koridor eşgüdümü</option>
                  </select>
                </Field>
                <Field label="Sinyal döngü süresi">
                  <select className="gs-input" disabled={!hasSignals} value={s.signalCycle ?? 60} onChange={e => sim.configure({ signalCycle: Number(e.target.value) })}>
                    <option value={60}>60 sn · kısa çevrim</option>
                    <option value={90}>90 sn · standart</option>
                    <option value={120}>120 sn · uzun arter</option>
                  </select>
                </Field>
                <label className="gs-checkbox" style={{ padding: '4px 0 8px' }}>
                  <input type="checkbox" disabled={!hasSignals} checked={!!s.protectedLeft} onChange={e => sim.configure({ protectedLeft: e.target.checked })} />
                  <span>Çok şeritli yolda korunmalı sola dönüş fazı</span>
                </label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  <Button small onClick={() => setEditingJunctions(v => !v)}>{editingJunctions ? 'Kavşak seçimini kapat' : 'Haritada kavşak seç / ışık ekle'}</Button>
                  {overrideCount > 0 && (
                    <Button small onClick={() => { sim.configure({ signalOverrides: {} }); setSelectedJunctionKey(null); }}>El ayarlarını sıfırla ({overrideCount})</Button>
                  )}
                </div>
              </>
            )}
            <Detail label="Isınma">{LIVE_WARMUP_S} sn</Detail>
            <Detail label="Ölçüm">{LIVE_MEASURE_S / 60} dk</Detail>
            <Detail label="Toplam süre">{total / 60} dk</Detail>
            <Button small onClick={() => setDialog(true)}>Gelişmiş model ayarları</Button>
          </Panel>
          </div>
          <div hidden={sideTab !== 'network'}>
          <Panel title="Ağ durumu">
            <Detail label="Yol grafı">{report ? `${report.graph.nodes} düğüm / ${report.graph.edges} kenar` : '—'}</Detail>
            <Detail label="Bağlı bileşen payı">{report ? fmt.pct(report.graph.largestLengthShare) : '—'}</Detail>
            <Detail label="Şerit">{report?.graph?.laneKm != null
              ? `ort. ${fmt.dec(report.graph.meanLanes, 2)} şerit/yön · ${fmt.int(report.graph.multiLaneEdges)} çok şeritli kenar · etiketten ${fmt.pct(report.graph.laneTagShare)}`
              : '—'}</Detail>
            <Detail label="Kavşaklar">{jxCounts
              ? `${fmt.int(jxCounts.signal)} sinyalli${jxCounts.signal ? ` (${[jxCounts.signalOsm ? `${jxCounts.signalOsm} OSM` : '', jxCounts.signalGuess ? `${jxCounts.signalGuess} tahmin` : '', jxCounts.signalManual ? `${jxCounts.signalManual} elle` : ''].filter(Boolean).join(', ')})` : ''} · ${fmt.int(jxCounts.priority)} ana-tali · ${fmt.int(jxCounts.equal)} sağdan gelen`
              : '—'}</Detail>
            <Detail label="Ani durma">{live?.hardStops != null ? `${fmt.int(live.hardStops)} · yolculukların ${fmt.pct(live.entered ? live.hardStops / live.entered : 0)}` : '—'}</Detail>
            <Detail label="Dış bağlantı kapısı">{report ? `${fmt.int(report.graph.entryGateways ?? 0)} giriş / ${fmt.int(report.graph.exitGateways ?? 0)} çıkış` : '—'}</Detail>
            <Detail label="Dış / transit yolculuk">{live?.arrivals ? `${fmt.pct(live.externalTrips / live.arrivals)} / ${fmt.pct(live.throughTrips / live.arrivals)}` : '—'}</Detail>
            <Detail label="Yeniden rotalama">{live?.routing === 'dynamic' ? `${fmt.int(live.reroutes)} rota değişikliği` : 'Kapalı'}</Detail>
            <Detail label="Talep kapsamı">{report ? `${report.demand.buildings} bina · ${fmt.pct(report.demand.buildingCoverage)}` : '—'}</Detail>
            <Detail label="Kat medyanı">{report ? report.demand.medianFloors : '—'}</Detail>
            <Detail label="Durum" tone={live?.gridlock ? 'red' : undefined}>{live?.gridlock ? 'Kilitlenme' : running ? 'Yolculuklar sürüyor' : finished ? 'Koşu tamamlandı' : 'Hazır'}</Detail>
            <Note>Henüz tamamlanmamış araçlar ayrıca raporlanır ({fmt.int(live ? live.entered - live.completedTotal : null)} araç ağda).</Note>
          </Panel>
          </div>
        </div>
      </div>
      {dialog && <ModelSettingsDialog name={name} settings={s} profile={s.profile} onClose={() => setDialog(false)} />}
    </>
  );
}
