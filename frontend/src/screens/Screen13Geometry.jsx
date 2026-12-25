import React, { useMemo } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap from '../app/GeoMap';
import { Button, Detail, Panel, Pill, Stat, Stats } from '../app/ui';
import { fmt } from '../app/constants';
import { polygonIssues } from '../app/geometry';

const GAP_LABELS = { added: 'YZ ile eklenen', rejected_small: 'küçük aday (elendi)', rejected_vegetation: 'bitki örtüsü (elendi)',
  rejected_overlap: 'OSM ile örtüşen (elendi)', uncertain: 'belirsiz aday' };

// Basit onarım: halkayı kapat, ardışık yinelenen köşeleri kaldır. Kendini kesen poligonlar elle düzeltilir.
function repairGeometry(g) {
  const fix = ring => {
    const out = ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1]);
    const a = out[0], b = out[out.length - 1];
    if (a && (a[0] !== b[0] || a[1] !== b[1])) out.push(a);
    return out;
  };
  if (g.type === 'Polygon') return { ...g, coordinates: g.coordinates.map(fix) };
  if (g.type === 'MultiPolygon') return { ...g, coordinates: g.coordinates.map(p => p.map(fix)) };
  return g;
}

export default function Screen13Geometry() {
  const ws = useWorkspace();
  const e = ws.editor;
  const issues = useMemo(() => ws.buildings.map(f => ({ f, issues: polygonIssues(f.geometry) })).filter(x => x.issues.length), [ws.buildings]);
  const total = ws.buildings.length;
  const validShare = total ? (total - issues.length) / total : null;
  const selfCross = issues.filter(x => x.issues.includes('kendini kesen kenar')).length;
  const fixable = issues.filter(x => !x.issues.includes('kendini kesen kenar'));
  const offset = ws.meta?.osm_offset_m;
  const shift = offset ? Math.hypot(offset.east, offset.north) : null;
  // Şema ölçülen yönü gösterir (ölçek abartılıdır); ölçüm yoksa iki iz üst üste durur
  const dir = shift ? { x: offset.east / shift, y: -offset.north / shift } : { x: 0, y: 0 };
  const gap = ws.meta?.hybrid_gapfill;
  const graph = ws.sim.report?.graph;
  const highlight = useMemo(() => issues.map(x => x.f), [issues]);

  const applyRepairs = () => {
    if (!fixable.length || !ws.geoJson) return;
    const ids = new Set(fixable.map(x => x.f.id));
    // Onarım tek bir düzenleme adımı olarak geçmişe yazılır (Geri al ile dönülebilir)
    const next = { ...ws.geoJson, features: ws.geoJson.features.map(f => (ids.has(f.id) ? { ...f, geometry: repairGeometry(f.geometry) } : f)) };
    e.replaceCollection(next);
    ws.notify(`${ids.size} poligon onarıldı; değişiklikleri düzenleyicide kaydedin.`);
  };
  const editFirst = () => {
    const target = issues[0]?.f;
    if (!target) return;
    e.select(target.id);
    e.focusFeature(target);
    ws.setScreen(4);
  };

  return (
    <>
      <Stats>
        <Stat label="Geçerli kapalı poligon" value={validShare == null ? '—' : `%${fmt.dec(validShare * 100, 1)}`} hint="Hedef ≥ %95" tone={validShare != null && validShare < 0.95 ? 'amber' : undefined} />
        <Stat label="Onarım bekleyen" value={fmt.int(issues.length)} hint={`${selfCross} kendini kesen · ${issues.length - selfCross} kapanmamış/eksik`} />
        <Stat label="Kayma büyüklüğü" value={shift == null ? '—' : `${fmt.dec(shift, 1)} m`} hint={shift == null ? 'YZ taramasından sonra ölçülür' : 'OSM taban izi ↔ YZ çatı maskesi'} />
        <Stat label="Duyarlılık" value="2 kol" hint="Ham / kayma düzeltilmiş" />
      </Stats>
      <div className="gs-grid2">
        <Panel title="Geometri kalite incelemesi" action={issues.length ? <Pill tone="amber">{issues.length} sorun</Pill> : <Pill>Sorun yok</Pill>}>
          <div className="gs-mapframe short">
            <GeoMap variant="vector" selectedId={issues[0]?.f.id} credit={false}>
              {issues[0] && <div className="gs-maptag" style={{ left: 15, bottom: 20, padding: '10px 15px', fontSize: 10 }}>
                Bina #{issues[0].f.properties._idx + 1} / köşe denetimi<span>{issues[0].issues.join(', ')}</span></div>}
            </GeoMap>
          </div>
          <div className="gs-buttonrow">
            <Button disabled={!fixable.length} onClick={applyRepairs}>Onarım önerilerini uygula ({fixable.length})</Button>
            <Button disabled={!issues.length} onClick={editFirst}>Elle düzenle</Button>
          </div>
          {highlight.length > 0 && <p className="gs-footnote">Haritada sarı ile işaretli olan ilk sorunlu poligondur; kendini kesen poligonlar düzenleyicide elle düzeltilir.</p>}
        </Panel>
        <Panel title="Çatı–zemin kayması">
          <div className="gs-shift-demo">
            <div className="gs-footprint" /><div className="gs-roofprint" style={{ transform: `translate(${dir.x * 26}px, ${dir.y * 20}px) rotate(-15deg)` }} />
            <div className="gs-shift-arrow">{shift == null ? 'Ölçülmedi' : <><i style={{ transform: `rotate(${Math.atan2(dir.y, dir.x)}rad)` }}>→</i> {fmt.dec(shift, 1)} m</>}</div>
            <small>OSM taban izi / YZ çatı maskesi · şematik gösterim</small>
          </div>
          <Detail label="Yöntem">Çapraz korelasyon (OSM ↔ YZ)</Detail>
          <Detail label="Kayma vektörü">{offset ? `Δx ${offset.east >= 0 ? '+' : ''}${fmt.dec(offset.east, 1)} m · Δy ${offset.north >= 0 ? '+' : ''}${fmt.dec(offset.north, 1)} m` : '—'}</Detail>
          <Detail label="Uygulanan">{ws.meta?.osm_offset_applied ? 'Düzeltme uygulandı' : 'Ham geometri (simülasyon zemin izini kullanır)'}</Detail>
          <p className="gs-footnote">Kayması düzeltilmiş kol, referans çizimi tamamlanınca Doğruluk analizi ekranındaki "Duyarlılık kolu" seçimiyle değerlendirilir.</p>
        </Panel>
      </div>
      <Panel title="Kontrol listesi">
        <div className="gs-tablewrap">
          <table>
            <thead><tr><th>Kontrol</th><th>Kural</th><th>Durum</th></tr></thead>
            <tbody>
              <tr><td>Poligon topolojisi</td><td>Kapalı, geçerli, kendini kesmez</td><td>{issues.length ? <Pill tone="amber">İncele · {issues.length}</Pill> : <Pill>Kontrol edildi</Pill>}</td></tr>
              <tr><td>Birleştirme belirsizliği</td><td>%25–30 örtüşme bandı ayrı tutulur</td><td>{gap ? Object.entries(gap).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${GAP_LABELS[k] ?? k}: ${fmt.int(v)}`).join(' · ') : 'YZ taraması bekleniyor'}</td></tr>
              <tr><td>Kaynak katmanı</td><td>Bilimsel kol için özgün OSM</td><td>{ws.meta?.osm_layer_source === 'original_osm' ? <Pill>Özgün OSM</Pill> : <Pill tone="amber">Yedek vektör</Pill>}</td></tr>
              <tr><td>Yol grafı</td><td>Köprü / tünel / farklı katmanlar bağlanmaz</td><td>{graph ? `${graph.nodes} düğüm · ${graph.components} bileşen · düğüm kimliği yoksa 1,5 m tolerans` : 'Graf kurulmadı'}</td></tr>
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
