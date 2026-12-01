import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { Button, Check, Detail, Empty, Field, Note, Panel } from '../app/ui';
import { DENSITY_LABELS, SCENARIO_LABELS, STUDY_DENSITIES, fmt } from '../app/constants';
import { buildRoadGraph, closeEdges, connectivity } from '../simulation/roadGraph';
import { graphOptions } from '../simulation/simController';
import { SEEDS } from '../simulation/rng';
import useClosureImpact from '../simulation/useClosureImpact';
import { lineLengthM } from '../app/geometry';
import { flowChangeLayer } from '../app/flowLayer';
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
  const connector = c ? [c.fromLonLat, c.toLonLat] : null;
  return { scenarios, closure, connector, closureId };
}

export default function Screen06ScenarioStudio() {
  const ws = useWorkspace();
  const { sim } = ws;
  const { scenarios, closure, connector, closureId } = useScenarioGeometry();
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState('Yayalaştırma alternatifi');
  const [check, setCheck] = useState(null);
  const [showFlow, setShowFlow] = useState(true);
  const [flowLevel, setFlowLevel] = useState('medium');
  const impact = useClosureImpact();
  const active = sim.settings.scenario;
  const s1info = scenarios.S1?.closure;
  // Ölçümün ait olduğu kapatma seçimi ve model ayarları; biri değişince eski sonuç gösterilmez. Seçim ayarlardan
  // alınır (motorun yeni raporunu beklemeden), böylece ağ kurulurken başlatılan ölçüm de doğru kapatmaya bağlanır.
  const impactKey = JSON.stringify([sim.settings.closeAt, sim.settings.closeWayId, sim.settings.closureRank, sim.settings.profile, sim.settings.routing, sim.settings.laneMode, sim.settings.junctionControl,
    sim.settings.floorsMode, ws.transfer?.revision, ws.simRoads.length, ws.simBuildings.length]);
  const fresh = impact.key === impactKey && impact.status === 'done' ? impact.result : null;
  const extraLayers = useMemo(() => {
    const layer = fresh && showFlow ? flowChangeLayer(fresh.flows?.[flowLevel]) : null;
    return layer ? [layer] : [];
  }, [fresh, showFlow, flowLevel]);
  const graph = useMemo(() => (ws.simRoads.length > 1
    ? buildRoadGraph(ws.simRoads, graphOptions({ profile: sim.settings.profile, boundary: ws.transfer?.simRing ?? ws.transfer?.ring ?? 'auto', laneMode: sim.settings.laneMode }))
    : null), [ws.simRoads, ws.transfer?.simRing, ws.transfer?.ring, sim.settings.laneMode, sim.settings.profile]);

  if (ws.simRoads.length < 2) {
    return <Panel><Empty action={<Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>}>Senaryo tasarlamak için önce bir alanı analiz edip simülasyona aktarın.</Empty></Panel>;
  }

  // Tıklanan noktadaki sokak parçası (iki kavşak arası) kapatılır; ağı bölüyorsa motor S1'i kurmaz ve nedenini bildirir
  const pickRoad = info => {
    if (!picking || !info.object?.geometry || info.object.properties?.type === 'building' || info.object.properties?._source) return;
    sim.configure({ closeAt: { wayId: String(info.object.id), lonLat: info.coordinate ? [info.coordinate[0], info.coordinate[1]] : null }, closeWayId: null, scenario: 'S1' });
    setPicking(false); setCheck(null); impact.clear();
    ws.notify('Tıkladığınız sokak parçası (iki kavşak arası) kapatılıyor; ağ yeniden kuruluyor.');
  };
  const runImpact = () => impact.run({
    roads: ws.simRoads, buildings: ws.simBuildings, boundary: ws.transfer?.simRing ?? ws.transfer?.ring ?? undefined,
    profile: sim.settings.profile, routing: sim.settings.routing, laneMode: sim.settings.laneMode, junctionControl: sim.settings.junctionControl,
    floorsMode: sim.settings.floorsMode, closeAt: sim.settings.closeAt ?? undefined, closeWayId: sim.settings.closeWayId ?? undefined,
    closureRank: sim.settings.closureRank ?? 0, densities: STUDY_DENSITIES, seeds: SEEDS,
  }, impactKey);
  const rejected = sim.report?.closureRejected;
  const runCheck = () => {
    if (!graph || closureId == null) return;
    const ids = new Set(scenarios.S1?.closure?.edgeIds ?? []);
    const result = connectivity(ids.size ? closeEdges(graph, e => ids.has(e.id)) : closeEdges(graph, new Set([String(scenarios.S1?.closure?.wayId)])));
    setCheck(result.connected);
  };
  const highlight = { closure: active === 'S1' ? closure : [], connector: active === 'S2' ? connector : null };
  const s1 = scenarios.S1?.closure, s2 = scenarios.S2?.connector;
  const tName = ws.transfer ? `${ws.transfer.regionName} / ${ws.transfer.id}` : `${ws.regionName} · tüm alan`;

  return (
    <>
      <div className="gs-scenario-tabs">
        {['S0', 'S1', 'S2'].map(k => (
          <button key={k} type="button" className={active === k ? 'active' : ''} disabled={k !== 'S0' && !scenarios[k]} onClick={() => sim.configure({ scenario: k })}>
            <span>{k}</span><b>{SCENARIO_LABELS[k]}</b>
            <small>{k === 'S0' ? 'Referans senaryo' : k === 'S1' ? (s1 ? (s1.lengthM ? `${fmt.int(s1.lengthM)} m sokak kapalı` : '1 yol kapalı') : 'Uygun kapatma yok') : (s2 ? `${fmt.int(s2.euclidM)} m yeni yol` : 'Uygun bağlantı yok')}</small>
          </button>
        ))}
      </div>
      <div className="gs-cols wide">
        <div className="gs-mapframe tall">
          <GeoMap variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight} extraLayers={extraLayers}
            fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} onClick={pickRoad} cursor={picking ? 'crosshair' : undefined}>
            <div className="gs-maptools">
              <button type="button" className={`gs-button${picking ? ' chosen' : ''}`} onClick={() => setPicking(p => !p)}>Yol seç / kapat</button>
              <button type="button" className={`gs-button${active === 'S2' ? ' chosen' : ''}`} disabled={!s2} onClick={() => sim.configure({ scenario: 'S2' })}>Bağlantı yolu</button>
              <button type="button" className="gs-button" disabled={sim.settings.closeWayId == null && !sim.settings.closeAt} onClick={() => { sim.configure({ closeWayId: null, closeAt: null }); setCheck(null); impact.clear(); }}>Geri al</button>
            </div>
            {picking && <div className="gs-maphint">Kapatmak istediğiniz sokağa tıklayın (iki kavşak arası kapanır)</div>}
            {fresh && showFlow && <div className="gs-maphint" style={{ top: 'auto', bottom: 12 }}>Kırmızı: trafiği artan sokak · Mavi: azalan · {DENSITY_LABELS[flowLevel]} yoğunluk</div>}
            <div className="gs-maptag">
              {active} / {SCENARIO_LABELS[active]}
              <span>{active === 'S0' ? 'Değiştirilmemiş temel ağ' : active === 'S1' ? 'Turuncu çizgi: kapatılacak yol' : 'Yeşil çizgi: yeni bağlantı yolu'}</span>
            </div>
          </GeoMap>
        </div>
        <div>
          <Panel title="Senaryo değişikliği">
            <div className="gs-region-id">
              <span className="gs-eyebrow">Aktif seçim</span><strong>{tName}</strong>
              <span>Harita {fmt.version(ws.transfer?.revision)} · {fmt.int(ws.simBuildings.length)} bina · {fmt.int(ws.simRoads.length)} yol parçası</span>
            </div>
            {active !== 'S2' ? <>
              <Detail label="Seçili yol">{s1 ? `${s1.name || 'Adsız sokak'}${s1.highway ? ` · ${s1.highway}` : ''}` : '—'}</Detail>
              <Detail label="İşlem">İki kavşak arası, iki yönde araç trafiğine kapat</Detail>
              <Detail label="Seçim kuralı">{s1?.manual ? 'Elle seçildi' : s1 ? `Otomatik öneri · ${(s1.rank ?? 0) + 1}. aday` : '—'}</Detail>
              {s1?.routeShare != null && <Detail label="Bu yoldan geçen yolculuk (S0)">{fmt.pct(s1.routeShare)}</Detail>}
              <Detail label="Alternatif rota" tone={check === false ? 'red' : check ? 'green' : undefined}>{check === null ? 'Kontrol edilecek' : check ? 'Ağ bağlı kalıyor' : 'Ağı bölüyor'}</Detail>
              {!s1?.manual && s1?.candidates?.length > 0 && <div className="gs-field"><span>Önerilen kapatmalar</span>
                {s1.candidates.map((c, i) => (
                  <button key={c.id} type="button" className={`gs-button sm${(s1.rank ?? 0) === i ? ' chosen' : ''}`} style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 4 }}
                    onClick={() => { sim.configure({ closureRank: i, closeWayId: null, closeAt: null, scenario: 'S1' }); setCheck(null); impact.clear(); }}>
                    {i + 1}. {c.name || 'Adsız sokak'} · {fmt.int(c.lengthM)} m · yolculukların {fmt.pct(c.routeShare)}'i
                  </button>
                ))}</div>}
            </> : <>
              <Detail label="Bağlantı uzunluğu">{fmt.int(s2?.euclidM)} m</Detail>
              <Detail label="Mevcut ağda mesafe">{fmt.int(s2?.networkM)} m</Detail>
              <Detail label="Dolambaç oranı">{fmt.dec(s2?.detour, 2)}×</Detail>
              <Detail label="Bina ve yol kesişimi">{s2?.buildingCheck === false ? 'Binalar denetlenemedi' : 'Binadan geçmiyor, yolu kavşaksız kesmiyor'}</Detail>
              {s2?.candidates?.length > 0 && <div className="gs-field"><span>Önerilen bağlantılar</span>
                {s2.candidates.map((c, i) => (
                  <button key={`${c.from}-${c.to}`} type="button" className={`gs-button sm${(s2.rank ?? 0) === i ? ' chosen' : ''}`} style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 4 }}
                    onClick={() => sim.configure({ connectorRank: i, scenario: 'S2' })}>
                    {i + 1}. {fmt.int(c.euclidM)} m yeni yol · bugün {fmt.int(c.networkM)} m dolanılıyor
                  </button>
                ))}</div>}
            </>}
            <Note>Kapatma: ana arter olmayan, iki kavşak arası 60–400 m'lik sokak; ağı bölmez. Yeni yol: 60–300 m, binadan geçmez, mevcut yolu kavşaksız kesmez. Seçim sonuçları görmeden yapılmalı.</Note>
            <Field label="Senaryo notu"><input className="gs-input" value={note} onChange={e => setNote(e.target.value)} /></Field>
            <Button disabled={active === 'S2' || closureId == null} onClick={runCheck}>Ağ bağlantısını kontrol et</Button>
            {closure.length > 0 && active !== 'S2' && <p className="gs-footnote">Kapatılan uzunluk: {fmt.int(s1?.lengthM ?? closure.reduce((s, r) => s + lineLengthM(r.geometry.coordinates), 0))} m</p>}
          </Panel>
          <Panel title="Kapatmanın etkisi">
            {rejected && <Note tone="warning">{rejected.notFound ? 'Tıklanan yol simülasyon ağında bulunamadı.' : `${rejected.name || 'Seçilen sokak'} kapatılırsa bazı yerlere hiç ulaşılamıyor (ağ bölünüyor); bu yüzden kapatılmadı. Alternatif yolu olan bir sokak seçin.`}</Note>}
            {!s1info ? <p className="gs-muted" style={{ margin: 0 }}>Önce "Yol seç / kapat" ile bir sokak kapatın ya da önerilen kapatmalardan birini seçin.</p> : <>
              <p className="gs-muted" style={{ marginTop: 0 }}>Mevcut ağ ile kapatılmış ağ aynı araç talebiyle karşılaştırılır: 3 yoğunluk × 10 tohum × 2 durum = 60 koşu.</p>
              {impact.status === 'running'
                ? <Button block onClick={impact.stop}>Ölçülüyor… {impact.done} / {impact.total} · durdur</Button>
                : <Button primary block disabled={sim.status === 'building'} onClick={runImpact}>{sim.status === 'building' ? 'Ağ kuruluyor…' : fresh ? 'Yeniden ölç' : 'Etkiyi ölç'}</Button>}
              {impact.status === 'error' && impact.key === impactKey && <Note tone="warning">{impact.error}</Note>}
              {fresh && <>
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
                <p className="gs-footnote">Fark, aynı tohumdaki iki koşunun farkıdır (eşleştirilmiş). Güven aralığı 0'ı içermiyorsa renkli gösterilir. Tamamlanan oranı düşüyorsa süre yalnız varabilen araçları kapsar; birlikte okuyun.</p>
                {fresh.gainers?.length > 0 && <>
                  <Detail label="Trafiğin kaydığı sokaklar">{DENSITY_LABELS[fresh.reference]} yoğunlukta, saatlik araç</Detail>
                  {fresh.gainers.map((g, i) => <Detail key={i} label={g.name || 'Adsız sokak'}>{fmt.int(g.s0)} → {fmt.int(g.s1)} ({signed(g.diff, 0)})</Detail>)}
                </>}
                <label className="gs-checkbox" style={{ marginTop: 8 }}><input type="checkbox" checked={showFlow} onChange={e => setShowFlow(e.target.checked)} />Haritada akış değişimini göster</label>
                {showFlow && <Field label="Haritadaki yoğunluk"><select className="gs-input" value={flowLevel} onChange={e => setFlowLevel(e.target.value)}>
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
