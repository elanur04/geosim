import React from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap from '../app/GeoMap';
import { Button, Check, Detail, Legend, Note, Panel, Pill, Stat, Stats } from '../app/ui';
import { MODEL_CONFIDENCE, SOURCE_STYLES, fmt } from '../app/constants';

const css = rgb => `rgb(${rgb.join(',')})`;
const PROVIDERS = { dinov3: 'DINOv3s · HOTOSM (yerel)', roboflow: 'Bulut model', geoai: 'GeoAI · yerel', yolo: 'Yerel YOLOv8-seg' };

export default function Screen03HybridAnalysis() {
  const ws = useWorkspace();
  const m = ws.meta;
  const tiles = m?.tiles ?? 0, failed = m?.failed_tiles ?? 0;
  const aiDone = !!m && m.ai_scan_scale != null;
  const osmOk = m?.osm_layer_source === 'original_osm';
  const partial = aiDone && (failed > 0 || !!m.roboflow_error || !m.osm_input_complete);
  const retry = () => ws.analyze({ lat: m?.center?.lat, lon: m?.center?.lon, zoom: m?.zoom ?? 17, name: ws.regionName });

  return (
    <>
      <Stats>
        <Stat label="Bina katmanı" value={fmt.int(ws.counts.building)} hint={`OSM ${fmt.int(ws.counts.osm)} · YZ ${fmt.int(ws.counts.ai)} · elle ${fmt.int(ws.counts.manual)}`} />
        <Stat label="YZ ile eklenen" value={aiDone ? fmt.int(ws.counts.ai) : '—'} hint={m?.from_archive ? 'Kayıtlı analizden' : aiDone ? `${fmt.int(m.ai_processed_detections)} işlenmiş / ${fmt.int(m.ai_raw_detections)} ham tespitten` : 'YZ taraması bekleniyor'} />
        <Stat label="Tamamlanan karo" value={tiles ? `${tiles - failed} / ${tiles}` : '—'} hint={failed ? `${failed} karo yeniden denenmeli` : tiles ? 'Tüm karolar işlendi' : 'Karo bilgisi yok'} tone={failed ? 'amber' : undefined} />
        <Stat label="Yol ağı" value={fmt.int(ws.counts.road)} hint="Kayıtlı yol geometrisi" />
      </Stats>
      <div className="gs-cols wide">
        <div>
          <Panel title="Hibrit katman önizlemesi" action={!m ? <Pill tone="muted">Veri yok</Pill> : partial ? <Pill tone="amber">Kısmi sonuç</Pill> : aiDone ? <Pill>Tamamlandı</Pill> : <Pill tone="amber">YZ bekleniyor</Pill>}>
            <div className="gs-mapframe medium">
              <GeoMap variant="satellite">
                {!ws.geoJson && <div className="gs-mapempty">{ws.isAnalyzing ? 'Analiz sürüyor…' : 'Henüz analiz yok. Harita ekranından bir bölge analiz edin.'}</div>}
              </GeoMap>
            </div>
            <Legend items={[[SOURCE_STYLES.osm.label, css(SOURCE_STYLES.osm.rgb)], [SOURCE_STYLES.ai.label, css(SOURCE_STYLES.ai.rgb)], [SOURCE_STYLES.manual.label, css(SOURCE_STYLES.manual.rgb)], ['Yol ağı', '#ffb35c']]} />
          </Panel>
          {m && !osmOk && <Note tone="warning">OSM sunucusuna ulaşılamadı. Yedek vektör katmanı kullanılıyor; bu kayıt bilimsel OSM karşılaştırmasına alınamaz.</Note>}
          {ws.error && <Note tone="error">{ws.error}</Note>}
        </div>
        <div>
          <Panel title="İşlem hattı">
            <Check state={m ? 'ok' : ws.isAnalyzing ? 'wait' : 'fail'} title="Görüntü alındı">{m ? `zoom ${m.scan_zoom ?? m.zoom} · ölçek @${m.ai_scan_scale ?? 1}x` : 'Bekleniyor'}</Check>
            <Check state={tiles ? 'ok' : 'wait'} title="Örtüşmeli karolama">{tiles ? `${tiles} karo · ${m.tile_size} × ${m.tile_size} · ${m.tile_overlap} px örtüşme` : 'YZ taramasıyla oluşur'}</Check>
            <Check state={!aiDone ? 'wait' : failed || m.roboflow_error ? 'warn' : 'ok'} title="Bina çıkarımı">{aiDone ? `${tiles - failed} / ${tiles} tamamlandı` : ws.isAiEnriching ? 'Sürüyor…' : 'Bekleniyor'}</Check>
            <Check state={aiDone ? 'ok' : 'wait'} title="Hibrit birleştirme">{m?.hybrid_gapfill ? 'Belirsiz adaylar ayrı tutuldu' : 'OSM tabanı + YZ boşluk doldurma'}</Check>
            <Check state={!aiDone ? 'wait' : partial ? 'warn' : 'ok'} title="Kalite kontrolü">{!aiDone ? 'Bekleniyor' : partial ? 'Eksik girdi var' : 'Girdiler eksiksiz'}</Check>
            <Button disabled={!m || ws.isAnalyzing || ws.isAiEnriching} onClick={retry}>{failed ? `Eksik ${failed} karoyu yeniden dene` : 'Analizi yeniden çalıştır'}</Button>
          </Panel>
          <Panel title="Kaynak & model">
            <Detail label="Bina verisi">{!m ? '—' : osmOk ? 'Özgün OSM' : 'Mapbox yedek katman'}</Detail>
            <Detail label="Çıkarım">{PROVIDERS[m?.model_provider] ?? '—'}</Detail>
            <Detail label="Güven eşiği">{fmt.dec(m?.confidence ?? MODEL_CONFIDENCE, 2)}</Detail>
            <Detail label="OSM zaman damgası">{m?.osm_timestamp ? fmt.date(m.osm_timestamp) : 'Sağlayıcıda yok'}</Detail>
            <Detail label="Sunucu süresi">{m?.timings?.total_s != null ? `${fmt.dec(m.timings.total_s, 1)} sn` : '—'}</Detail>
            <div className="gs-buttonrow">
              <Button onClick={() => ws.setScreen(14)}>Kaynak arşivini incele</Button>
              <Button primary onClick={() => ws.setScreen(4)}>Düzenleyicide aç →</Button>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
