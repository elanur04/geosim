import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { Button, Check, Detail, Empty, Field, Note, Panel } from '../app/ui';
import { SCENARIO_LABELS, fmt } from '../app/constants';
import { buildRoadGraph, closeEdges, connectivity } from '../simulation/roadGraph';
import { graphOptions } from '../simulation/simController';
import { lineLengthM } from '../app/geometry';

export function useScenarioGeometry() {
  const ws = useWorkspace();
  const scenarios = ws.sim.report?.scenarios ?? {};
  const closureId = scenarios.S1?.closure?.wayId;
  const closure = useMemo(() => (closureId == null ? [] : ws.simRoads.filter(r => String(r.id) === String(closureId))), [ws.simRoads, closureId]);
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
  const active = sim.settings.scenario;
  const graph = useMemo(() => (ws.simRoads.length > 1
    ? buildRoadGraph(ws.simRoads, graphOptions({ boundary: ws.transfer?.ring ?? 'auto', laneMode: sim.settings.laneMode }))
    : null), [ws.simRoads, ws.transfer?.ring, sim.settings.laneMode]);

  if (ws.simRoads.length < 2) {
    return <Panel><Empty action={<Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>}>Senaryo tasarlamak için önce bir alanı analiz edip simülasyona aktarın.</Empty></Panel>;
  }

  const pickRoad = info => {
    if (!picking || !info.object?.geometry || info.object.properties?.type === 'building' || info.object.properties?._source) return;
    sim.configure({ closeWayId: String(info.object.id), scenario: 'S1' });
    setPicking(false); setCheck(null);
    ws.notify('Seçilen yol S1 senaryosunda kapatıldı; ağ yeniden kuruluyor.');
  };
  const runCheck = () => {
    if (!graph || closureId == null) return;
    const result = connectivity(closeEdges(graph, new Set([String(closureId)])));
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
            <small>{k === 'S0' ? 'Referans senaryo' : k === 'S1' ? (s1 ? '1 yol devre dışı' : 'Hazırlanıyor') : (s2 ? `${fmt.int(s2.euclidM)} m yeni yol` : 'Uygun bağlantı yok')}</small>
          </button>
        ))}
      </div>
      <div className="gs-cols wide">
        <div className="gs-mapframe tall">
          <GeoMap variant="scenario" buildings={ws.simBuildings} roads={ws.simRoads} highlight={highlight}
            fitBounds={ws.transfer?.bounds ?? boundsOfFeatures(ws.simRoads)} onClick={pickRoad} cursor={picking ? 'crosshair' : undefined}>
            <div className="gs-maptools">
              <button type="button" className={`gs-button${picking ? ' chosen' : ''}`} onClick={() => setPicking(p => !p)}>Yol seç / kapat</button>
              <button type="button" className={`gs-button${active === 'S2' ? ' chosen' : ''}`} disabled={!s2} onClick={() => sim.configure({ scenario: 'S2' })}>Bağlantı yolu</button>
              <button type="button" className="gs-button" disabled={sim.settings.closeWayId == null} onClick={() => { sim.configure({ closeWayId: null }); setCheck(null); }}>Geri al</button>
            </div>
            {picking && <div className="gs-maphint">S1'de kapatılacak yola tıklayın</div>}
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
              <Detail label="Seçili yol">{closure[0]?.properties?.name || (closureId != null ? String(closureId).slice(-10) : '—')}</Detail>
              <Detail label="İşlem">Araç trafiğine kapat</Detail>
              <Detail label="Seçim kuralı">{sim.settings.closeWayId ? 'Elle seçildi' : 'En çok kullanılan, ağı bölmeyen yol'}</Detail>
              {s1?.routeShare != null && <Detail label="Rota payı (S0)">{fmt.pct(s1.routeShare)}</Detail>}
              <Detail label="Alternatif rota" tone={check === false ? 'red' : check ? 'green' : undefined}>{check === null ? 'Kontrol edilecek' : check ? 'Ağ bağlı kalıyor' : 'Ağı bölüyor'}</Detail>
            </> : <>
              <Detail label="Bağlantı uzunluğu">{fmt.int(s2?.euclidM)} m</Detail>
              <Detail label="Mevcut ağda mesafe">{fmt.int(s2?.networkM)} m</Detail>
              <Detail label="Dolambaç oranı">{fmt.dec(s2?.detour, 2)}×</Detail>
            </>}
            <Note>Kapatılacak yol ağı bölmemeli. Yeni yolun uçları mevcut düğümlere bağlanmalı.</Note>
            <Field label="Senaryo notu"><input className="gs-input" value={note} onChange={e => setNote(e.target.value)} /></Field>
            <Button disabled={active === 'S2' || closureId == null} onClick={runCheck}>Ağ bağlantısını kontrol et</Button>
            {closure.length > 0 && active !== 'S2' && <p className="gs-footnote">Kapatılan uzunluk: {fmt.int(closure.reduce((s, r) => s + lineLengthM(r.geometry.coordinates), 0))} m</p>}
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
