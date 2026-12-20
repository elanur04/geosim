import React, { useEffect, useMemo, useState } from 'react';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { Button, Detail, Dialog, Empty, Field, Note, Panel, Pill, Segment, Stat, Stats } from '../app/ui';
import { DENSITY_LABELS, MEASURE_S, SCENARIO_LABELS, STUDY_DENSITIES, WARMUP_S, fmt } from '../app/constants';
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

// Kullanıcının araca verdiği rota kurulamadıysa nedeni
const GUIDE_PROBLEMS = {
  far: 'İşaretlediğiniz noktalardan biri yola uzak (60 m). Noktaları yolların üstüne koyun.',
  gone: 'Araç bu arada varış noktasına ulaştı ya da ağdan çıktı.',
  unreachable: 'Araç bu noktalardan birine ulaşamıyor (tek yön ya da kapalı yol). Başka nokta seçin.',
  here: 'Araç zaten bu noktada. Daha ileride bir nokta seçin.',
};
const GUIDE_RGB = PALETTE.guide;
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
  const routing = settings.routing, signalPolicy = settings.signalPolicy ?? 'osm', signalMode = settings.signalMode ?? 'actuated';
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

export default function Screen07TrafficSim() {
  const ws = useWorkspace();
  const { sim } = ws;
  const [dialog, setDialog] = useState(false);
  const [followId, setFollowId] = useState(null);
  const [showLegend, setShowLegend] = useState(false);
  const [showCongestion, setShowCongestion] = useState(true);
  // Görünüm tercihleri yalnız çizimi değiştirir; simülasyon ve ölçümler aynı kalır
  const [view3d, setView3d] = useState(false);
  const [cameraCmd, setCameraCmd] = useState(null);
  const [leftDrag, setLeftDrag] = useState('rotate'); // 3B'de sol tuşun işi
  const [heightScale, setHeightScale] = useState(0.6); // 3B bina yüksekliği: kısaltınca yollar ve araçlar daha az örtülür
  const turn = cmd => setCameraCmd({ id: Date.now(), ...cmd });
  const [showTrails, setShowTrails] = useState(true);
  const [showCharts, setShowCharts] = useState(true);
  const [editingJunctions, setEditingJunctions] = useState(false);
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
  const overlayLayers = useMemo(() => {
    const out = [];
    if (guidedPath) out.push(new PathLayer({ id: 'guided-route', data: [guidedPath], getPath: d => d, getColor: [...GUIDE_RGB, 210], getWidth: 4, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
    if (guidePts.length) out.push(new ScatterplotLayer({ id: 'guide-points', data: guidePts.map((p, i) => ({ p, last: i === guidePts.length - 1 })), getPosition: d => d.p,
      getRadius: d => (d.last ? 8 : 6), radiusUnits: 'pixels', getFillColor: d => (d.last ? [255, 255, 255, 255] : [...GUIDE_RGB, 255]), getLineColor: [...GUIDE_RGB, 255], lineWidthMinPixels: 2, stroked: true,
      updateTriggers: { getRadius: guidePts.length, getFillColor: guidePts.length } }));
    return out;
  }, [guidedPath, guidePts]);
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
  const { closure, connector } = useScenarioGeometry();
  const live = sim.live, report = sim.report, s = applyProfile(sim.settings), research = s.profile === 'research';
  const name = ws.transfer ? `${ws.transfer.regionName} / ${ws.transfer.id}` : `${ws.regionName} · tüm alan`;
  const jxCounts = live?.junctionCounts ?? report?.junctions;
  const overrides = s.signalOverrides ?? {};
  const overrideCount = Object.keys(overrides).length;
  const hasSignals = (jxCounts?.signal ?? 0) > 0 || (s.signalPolicy ?? 'osm') !== 'none' || overrideCount > 0;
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
  const setJunctionOverride = (key, value) => {
    const next = { ...overrides };
    if (value == null) delete next[key]; else next[key] = value;
    sim.configure({ signalOverrides: next });
  };

  if (ws.simRoads.length < 2) {
    return <Panel><Empty action={<Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>}>Simülasyon için önce bir alanı analiz edip simülasyona aktarın.</Empty></Panel>;
  }

  const t = live?.t ?? 0, total = WARMUP_S + MEASURE_S;
  const inWarmup = t < WARMUP_S;
  const running = sim.status === 'playing';
  const finished = t >= total - 1e-6;
  const completion = live?.entered ? live.completedTotal / live.entered : null;
  const highlight = { closure: s.scenario === 'S1' ? closure : [], connector: s.scenario === 'S2' ? connector : null };
  const densityKey = Object.entries(STUDY_DENSITIES).find(([, v]) => v === s.rate)?.[0];

  return (
    <>
      <div className="gs-simcontext">
        <div className="gs-region-id">
          <span className="gs-eyebrow">Aktif seçim</span><strong>{name}</strong>
          <span>Harita {fmt.version(ws.transfer?.revision)} · {fmt.int(ws.simBuildings.length)} bina · {fmt.int(ws.simRoads.length)} yol parçası</span>
        </div>
        <Segment value={s.scenario} onChange={v => sim.configure({ scenario: v })}
          options={['S0', 'S1', 'S2'].map(k => ({ value: k, label: `${k} ${SCENARIO_LABELS[k]}`, disabled: k !== 'S0' && !report?.scenarios?.[k] }))} />
        {ws.transfer?.purpose?.startsWith('Bilimsel') ? <Pill>Deney modu</Pill> : <Pill tone="amber">Keşifsel simülasyon</Pill>}
      </div>
      <Stats compact>
        <Stat label="Ortalama seyahat" value={live?.meanTravelTimeS != null ? `${Math.round(live.meanTravelTimeS)} sn` : '—'} hint={inWarmup ? 'Isınma sürüyor; ölçüm 60. sn’de başlar' : 'Ölçüm penceresinde tamamlanan'} />
        <Stat label="Ortalama hız" value={live ? `${fmt.dec(live.meanSpeedKmh, 1)} km/sa` : '—'} hint="Ağdaki araçların anlık ortalaması" />
        <Stat label="Aktif araç" value={fmt.int(live?.vehicles)} hint={live?.backlog ? `${live.backlog} araç girişte bekliyor` : 'Ağdaki araç sayısı'} />
        <Stat label="Tamamlanma" value={fmt.pct(completion)} hint="Tamamlanan / ağa giren" />
      </Stats>
      <div className="gs-cols sim">
        <div>
          <div className="gs-mapframe sim">
            <GeoMap variant="traffic" area={ws.transfer?.marginM ? ws.transfer.ring : undefined} buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} pickable={false}
              vehicles={['playing', 'paused'].includes(sim.status) || t > 0 ? smooth.frame : sim.frame} view3d={view3d} cameraCmd={cameraCmd} heightScale={heightScale} leftDrag={leftDrag} trails={showTrails ? smooth.trails : null} network={mapNetwork}
              followId={followId} onFollowEnd={endFollow} overlayLayers={overlayLayers} cursor={guiding ? 'crosshair' : editingJunctions ? 'pointer' : undefined}
              editingJunctions={!research && s.junctionControl === 'rules' && editingJunctions} selectedJunctionKey={selectedJunctionKey}
              onClick={info => {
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
              <div className="gs-maptoolbar" role="toolbar" aria-label="Görünüm">
                <div className="gs-maptoggle">
                  <button type="button" className={!view3d ? 'on' : ''} aria-pressed={!view3d} onClick={() => setView3d(false)}>2B</button>
                  <button type="button" className={view3d ? 'on' : ''} aria-pressed={view3d} onClick={() => setView3d(true)}>3B</button>
                </div>
                <div className="gs-maptoggle">
                  <button type="button" title="Sola döndür (30°)" aria-label="Sola döndür" onClick={() => turn({ rotate: -30 })}>⟲</button>
                  <button type="button" title="Kuzeye çevir" aria-label="Kuzeye çevir" onClick={() => turn({ north: true })}>N</button>
                  <button type="button" title="Sağa döndür (30°)" aria-label="Sağa döndür" onClick={() => turn({ rotate: 30 })}>⟳</button>
                </div>
                {view3d && <div className="gs-maptoggle" title="Sol fare tuşunun işi: döndür/eğ ya da kaydır. Sağ tuş öteki işi yapar.">
                  <button type="button" className={leftDrag === 'rotate' ? 'on' : ''} aria-pressed={leftDrag === 'rotate'} onClick={() => setLeftDrag('rotate')}>↻ Döndür</button>
                  <button type="button" className={leftDrag === 'pan' ? 'on' : ''} aria-pressed={leftDrag === 'pan'} onClick={() => setLeftDrag('pan')}>✥ Kaydır</button>
                </div>}
                {view3d && <div className="gs-maptoggle" title="Bina yüksekliği: kısaltınca yollar ve araçlar daha az örtülür">
                  {[[0.3, 'Bina %30'], [0.6, '%60'], [1, '%100']].map(([v, l]) => (
                    <button key={v} type="button" className={heightScale === v ? 'on' : ''} aria-pressed={heightScale === v} onClick={() => setHeightScale(v)}>{l}</button>
                  ))}
                </div>}
                <button type="button" className={showTrails ? 'on' : ''} aria-pressed={showTrails} onClick={() => setShowTrails(v => !v)}>İzler</button>
                <button type="button" className={showCongestion ? 'on' : ''} aria-pressed={showCongestion} onClick={() => setShowCongestion(v => !v)}>Yoğunluk</button>
                {!research && s.junctionControl === 'rules' && (
                  <button type="button" className={editingJunctions ? 'on' : ''} aria-pressed={editingJunctions} title="Haritada kavşaklara tıklayıp trafik ışığı ekleyin veya inceleyin" onClick={() => setEditingJunctions(v => !v)}>Kavşaklar</button>
                )}
                <button type="button" className={showCharts ? 'on' : ''} aria-pressed={showCharts} onClick={() => setShowCharts(v => !v)}>Grafik</button>
                <button type="button" className={showLegend ? 'on' : ''} aria-pressed={showLegend} onClick={() => setShowLegend(v => !v)}>Lejant</button>
              </div>
              <div className="gs-maptip">{view3d ? (leftDrag === 'rotate' ? 'Sol sürükle: döndür ve eğ · Sağ sürükle: kaydır · Tekerlek: yakınlaş' : 'Sol sürükle: kaydır · Sağ sürükle: döndür ve eğ · Tekerlek: yakınlaş') : 'Sol sürükle: kaydır · Sağ sürükle ya da ⟲ ⟳: döndür · Tekerlek: yakınlaş'}</div>
              {showCharts && (t > 0 || running) && <LiveCharts live={live} frame={sim.frame} />}
              {showLegend && <div className="gs-densitylegend vehicles">
                <b>Yolda (dur çizgisinden geriye)</b>
                {CONGESTION_CLASSES.map(c => <span key={c.label}><i style={{ background: `rgb(${c.rgb.join(',')})` }} />{c.label}</span>)}
                <b>Araç hızı</b>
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
                  <span><i style={{ background: 'rgb(92,118,130)' }} />Koyu bina: yüksekliği veride var</span>
                  <span><i style={{ background: 'rgb(138,152,158)' }} />Açık bina: yüksekliği bilinmiyor, 3 kat çizildi</span>
                  <span>Binanın arkasında kalan araç gizlenir; görmek için bina yüksekliğini kısaltın ya da aracı takip edin (çevresindeki binalar alçalır).</span>
                </>}
                {showTrails && <><b>İz</b><span>Aracın arkasındaki solan çizgi: son ~1 sn'de geçtiği yol, hız renginde</span></>}
                <small>Kırmızı stop lambası: duran araç · Takip için araca tıklayın</small>
              </div>}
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
          <div className="gs-buttonrow" style={{ alignItems: 'center' }}><FpsTest sim={sim} areaName={name} notify={ws.notify} drawing={`tüm araçlar · ${view3d ? '3B' : '2B'}${showTrails ? ' · izli' : ''} · yumuşatma açık`} /></div>
          <div className="gs-player">
            <Button primary={!running} disabled={!report || sim.status === 'error' || (finished && !running)} onClick={running ? sim.pause : sim.play}>
              {running ? '❚❚ Duraklat' : t > 0 ? '▶ Sürdür' : '▶ Başlat'}
            </Button>
            <Button disabled={!report} onClick={() => { setFollowId(null); sim.reset(); }}>↺ Sıfırla</Button>
            {followId != null ? <Button onClick={() => setFollowId(null)}>Takibi bırak</Button>
              : <Button disabled={!sim.frame?.count} onClick={followRandom}>◎ Bir aracı takip et</Button>}
            <time>{fmt.clock(t)}</time>
            <div className="gs-track"><span style={{ width: `${Math.min(1, t / total) * 100}%` }} /></div>
            <time>{fmt.clock(total)}</time>
            <select className="gs-input" style={{ width: 70 }} aria-label="Oynatma hızı" value={s.speed} onChange={e => sim.configure({ speed: Number(e.target.value) })}>
              {[1, 2, 5, 10].map(v => <option key={v} value={v}>{v}×</option>)}
            </select>
            <Button onClick={() => ws.setScreen(8)}>Sonuçları karşılaştır →</Button>
          </div>
          <p className="gs-footnote">Gösterim: temsili araç konumları · Model: IDM / {s.routing === 'dynamic' ? 'dinamik rota' : 'statik Dijkstra'} · Fizik adımı {fmt.dec(DT, 1)} sn · Sonuçlar göreli senaryo karşılaştırması içindir.</p>
        </div>
        <div>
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
            <Detail label="Isınma">{WARMUP_S} sn</Detail>
            <Detail label="Ölçüm">{MEASURE_S} sn</Detail>
            <Detail label="Toplam süre">{total} sn</Detail>
            <Button small onClick={() => setDialog(true)}>Gelişmiş model ayarları</Button>
          </Panel>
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
      {dialog && <ModelSettingsDialog name={name} settings={s} profile={s.profile} onClose={() => setDialog(false)} />}
    </>
  );
}
