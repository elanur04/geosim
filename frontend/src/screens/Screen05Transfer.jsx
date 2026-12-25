import React from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap from '../app/GeoMap';
import { Button, Check, Detail, Empty, Field, Note, Panel, Steps } from '../app/ui';
import { fmt } from '../app/constants';
import { ringBounds } from '../app/geometry';

export default function Screen05Transfer() {
  const ws = useWorkspace();
  const t = ws.transfer;
  const report = ws.sim.report;
  const stale = ws.transferStale ?? (t && ws.area && t.ring !== ws.area.ring);

  if (!t) {
    return (
      <>
        <Steps items={[ws.area ? 'Alan seçildi' : 'Alan seç', 'Aktarım kontrolü', 'Senaryo hazırla', 'Simülasyonu aç']} current={ws.area ? 1 : 0} />
        <Panel>
          <Empty action={ws.area
            ? <Button primary onClick={() => ws.transferArea()}>{ws.areaName} / {ws.area.id} alanını aktar →</Button>
            : <Button primary onClick={() => ws.setScreen(2)}>Haritada alan seç →</Button>}>
            {ws.area ? `Seçili alan hazır: ${fmt.int(ws.areaContent?.buildings.length)} bina, ${fmt.int(ws.areaContent?.roads.length)} yol parçası.` : 'Henüz simülasyona aktarılmış bir çalışma alanı yok.'}
            <br />Aktarımda alan sınırı, bina/yol geometrisi ve harita sürümü ayrı bir kopya olarak dondurulur.
          </Empty>
        </Panel>
      </>
    );
  }

  const graph = report?.graph;
  const connected = t.connectedShare == null ? null : t.connectedShare >= 0.9;
  const scientific = t.osmLayer === 'original_osm' && !t.failedTiles;
  return (
    <>
      <Steps items={['Alan seçildi', 'Aktarım kontrolü', 'Senaryo hazırla', 'Simülasyonu aç']} current={1} />
      <div className="gs-cols wide">
        <div className="gs-mapframe tall">
          <GeoMap variant="vector" buildings={t.buildings} roads={t.roads} area={t.ring} fitBounds={ringBounds(t.simRing ?? t.ring)}>
            <div className="gs-maptag">{t.regionName} / {t.id}<span>{t.marginM ? `Seçili alan + çevreden ${t.marginM} m bağlantı yolu` : 'Seçili alanın aynı sınırı ve aynı geometri sürümü'}</span></div>
          </GeoMap>
        </div>
        <div>
          <Panel title="Aktarılacak çalışma alanı">
            <div className="gs-region-id">
              <span className="gs-eyebrow">Aktif seçim</span>
              <strong>{t.regionName} / {t.id}</strong>
              <span>Harita {fmt.version(t.revision)} · {fmt.int(t.buildings.length)} bina · {fmt.int(t.roads.length)} yol parçası</span>
            </div>
            <Detail label="Bina">{fmt.int(t.buildings.length)}</Detail>
            <Detail label="Yol parçası">{fmt.int(t.roads.length)}</Detail>
            <Detail label="Aktarım zamanı">{fmt.date(t.at)}</Detail>
            <Field label="Kullanım">
              <select className="gs-input" value={t.purpose} onChange={e => {
                // Bilimsel kullanımda çevre yolu eklenmez: seçili sınır aynen uygulanır
                if (!e.target.value.startsWith('Keşifsel') && t.marginM) ws.transferArea({ purpose: e.target.value, studyName: t.studyName });
                else ws.setTransfer({ ...t, purpose: e.target.value });
              }}>
                <option>Keşifsel simülasyon</option><option>Bilimsel deney (T2)</option><option>Duyarlılık analizi</option>
              </select>
            </Field>
            <Field label="Çalışma adı"><input className="gs-input" value={t.studyName} onChange={e => ws.setTransfer({ ...t, studyName: e.target.value })} /></Field>
          </Panel>
          <Panel title="Başlangıç kontrolleri">
            <Check state={t.revision && !t.unsaved ? 'ok' : 'warn'} title="Geometri sürümü sabit">
              {t.revision && !t.unsaved ? `${fmt.version(t.revision)} anlık kopyası kullanılacak` : 'Kaydedilmemiş harita; aktarım anındaki kopya kullanılır'}
            </Check>
            <label className="gs-checkbox"><input type="checkbox" checked={!!t.context} disabled={!t.purpose.startsWith('Keşifsel')}
              onChange={e => ws.transferArea({ purpose: t.purpose, studyName: t.studyName, context: e.target.checked })} />Sokakları bağlamak için çevredeki yolları ekle</label>
            <Check state="ok" title="Sınırdaki yollar">{fmt.int(t.clippedRoads)} kırpılan uç giriş / çıkış düğümü oldu</Check>
            <Check state={connected === null ? 'wait' : connected ? 'ok' : 'warn'} title="Yol bağlantıları">
              {connected !== null && `Seçili yolların %${Math.round(t.connectedShare * 100)}'i birbirine bağlı${t.marginM ? ` (çevreden ${t.marginM} m eklenmeden %${Math.round(t.baseConnectedShare * 100)})` : ''} · `}
              {graph ? `${graph.nodes} düğüm · ${graph.edges} kenar` : ws.sim.status === 'error' ? ws.sim.error : 'Yol grafı kuruluyor…'}
            </Check>
            {connected === false && <Note tone="warning">Seçili sokakların bir bölümü birbirine bağlanamadı. Haritada daha geniş bir alan seçin ya da daha geniş bir bölge analiz edin.</Note>}
            <Check state={scientific ? 'ok' : 'warn'} title="Bilimsel deney uygunluğu">{scientific ? 'Özgün OSM + tam karo' : 'Özgün OSM + tam karo gerekli'}</Check>
            {!scientific && <Note tone="warning">Eksik kaynaklı alan keşifsel modda açılır. Bilimsel deney kuyruğu, veri kontrolü tamamlanınca etkinleşir.</Note>}
            {stale && <Note tone="warning">Haritadaki alan veya nesne özellikleri aktarımdan sonra değişti. Güncel kopyayı kullanmak için yeniden aktarın.</Note>}
            <div className="gs-buttonrow">
              {stale && <Button onClick={() => ws.transferArea({ purpose: t.purpose, studyName: t.studyName, context: t.context })}>Yeniden aktar</Button>}
              <Button primary onClick={() => ws.setScreen(6)}>Senaryoları hazırla →</Button>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
