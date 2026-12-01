import React, { useState } from 'react';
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
import { PROFILE_LABELS, RESEARCH_PROFILE, applyProfile } from '../simulation/profiles';

const ROUTING_LABELS = {
  dynamic: 'Dinamik · güncel kenar süreleriyle, yolda yeniden rotalama',
  static: 'Statik · serbest akış en kısa yol, ağa girişte bir kez',
};

function ModelSettingsDialog({ onClose, name, routing, profile }) {
  const p = IDM_DEFAULTS, research = profile === 'research';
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
            <dt>Sinyal</dt><dd>Yalnız OSM'de işaretli ışıklar · süreler varsayım: {JUNCTION_DEFAULTS.cycle} sn döngü, {JUNCTION_DEFAULTS.yellow} sn sarı, {JUNCTION_DEFAULTS.allRed} sn tüm-kırmızı</dd>
            <dt>Sinyalsiz kavşak</dt><dd>Ana yol önceliği; eş sınıfta sağdan gelen; sola dönen karşıdan gelene yol verir</dd>
            <dt>Yol verme</dt><dd>Kritik boşluk {fmt.dec(JUNCTION_DEFAULTS.criticalGap, 1)} sn · ardışık geçiş {fmt.dec(JUNCTION_DEFAULTS.followUp, 1)} sn</dd>
            </>}
          </dl>
        </section>
      </div>
      <div className="gs-protocol"><span>Fizik adımı<b>{fmt.dec(DT, 1)} sn</b></span><span>Rastgelelik<b>Mulberry32</b></span><span>Tekrar<b>{SEEDS.length} sabit tohum</b></span></div>
      <Note>{research ? 'Önerideki sade model: sinyalizasyon, şerit değiştirme ve dinamik yeniden rotalama yoktur.' : <>Araç yola girerken en boş şeridi seçer, yol boyunca şerit değiştirmez. Sinyaller sabit sürelidir (uyarlamalı değil); dönüş şeritleri ve dönüş hızı modellenmez. Alan sınırında kesilen yollar dış giriş/çıkış kapısı sayılır.</>}</Note>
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
  const followed = vehicleState(sim.frame, followId);
  const endFollow = reason => {
    setFollowId(null);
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
              vehicles={['playing', 'paused'].includes(sim.status) || t > 0 ? sim.frame : null} network={sim.network ? (showCongestion ? sim.network : { ...sim.network, hideCongestion: true }) : null}
              followId={followId} onFollowEnd={endFollow} onClick={info => { if (info.object?.vid != null) setFollowId(info.object.vid); }}
              fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)}>
              <div className="gs-mapoverlay">
                <Pill tone={inWarmup ? 'amber' : undefined}>{inWarmup ? 'Isınma' : finished ? 'Tamamlandı' : 'Ölçüm'} · {fmt.clock(t)} / {fmt.clock(total)}</Pill>
                <span>{ws.transfer ? `${ws.transfer.id} sınırı${ws.transfer.marginM ? ` + ${ws.transfer.marginM} m bağlantı yolu` : ''}` : 'Tüm alan'} · {s.scenario}</span>
                <button type="button" className="gs-linkbtn" style={{ marginLeft: 8, fontSize: 11, color: '#cfe7ec' }} onClick={() => setShowCongestion(v => !v)}>{showCongestion ? 'Yoğunluk: Açık' : 'Yoğunluk: Kapalı'}</button>
                <button type="button" className="gs-linkbtn" style={{ marginLeft: 8, fontSize: 11, color: '#cfe7ec' }} onClick={() => setShowLegend(v => !v)}>{showLegend ? 'Lejantı gizle' : 'Lejant'}</button>
              </div>
              {showLegend && <div className="gs-densitylegend vehicles">
                <b>Yolda (dur çizgisinden geriye)</b>
                {CONGESTION_CLASSES.map(c => <span key={c.label}><i style={{ background: `rgb(${c.rgb.join(',')})` }} />{c.label}</span>)}
                <b>Araç hızı</b>
                {SPEED_CLASSES.map(c => <span key={c.label}><i style={{ background: `rgb(${c.rgb.join(',')})` }} />{c.label}</span>)}
                {sim.network?.signals?.length > 0 && <>
                  <b>Trafik ışığı</b>
                  <span><i style={{ background: `rgb(${SIGNAL_COLORS[2].join(',')})`, borderRadius: '50%' }} />Yeşil</span>
                  <span><i style={{ background: `rgb(${SIGNAL_COLORS[1].join(',')})`, borderRadius: '50%' }} />Sarı</span>
                  <span><i style={{ background: `rgb(${SIGNAL_COLORS[0].join(',')})`, borderRadius: '50%' }} />Kırmızı</span>
                </>}
                {sim.network?.levels?.some(l => l > 0) && <>
                  <b>Üst geçit</b>
                  <span><i style={{ background: 'rgb(58,72,79)', outline: '1.5px solid rgb(176,194,200)' }} />Açık kenarlı, gölgeli yol: köprü (alttaki araç görünmez)</span>
                </>}
                <small>Kırmızı stop lambası: duran araç · Takip için araca tıklayın</small>
              </div>}
              {followed && (
                <div className="gs-followcard">
                  <b>Araç #{followed.id} takipte</b>
                  <span>{Math.round(followed.v * 3.6)} km/sa · {followed.v < 0.5 ? 'duruyor' : followed.v < 2 ? 'kuyrukta ilerliyor' : 'hareket halinde'}</span>
                  <button type="button" className="gs-linkbtn" onClick={() => setFollowId(null)}>Takibi bırak</button>
                </div>
              )}
              {sim.status === 'building' && <div className="gs-mapempty">Yol grafı ve talep kuruluyor…</div>}
              {sim.status === 'error' && <div className="gs-mapempty"><div className="gs-note error">{sim.error}</div></div>}
            </GeoMap>
          </div>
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
            <Detail label="Kavşaklar">{report?.junctions
              ? `${fmt.int(report.junctions.signal)} sinyalli${report.junctions.signalOsm ? ` (${fmt.int(report.junctions.signalOsm)} OSM)` : ''} · ${fmt.int(report.junctions.priority)} ana-tali · ${fmt.int(report.junctions.equal)} sağdan gelen`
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
      {dialog && <ModelSettingsDialog name={name} routing={s.routing} profile={s.profile} onClose={() => setDialog(false)} />}
    </>
  );
}
