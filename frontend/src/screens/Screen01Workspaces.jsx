import React from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import MapPreview from '../app/MapPreview';
import { Button, Pill } from '../app/ui';
import { PRESET_LOCATIONS, fmt } from '../app/constants';

function regionStatus(r) {
  if (r.quality?.coverage_reviewed) return { tone: '', text: 'Simülasyona hazır' };
  return { tone: 'amber', text: 'Harita düzenleme' };
}

export default function Screen01Workspaces() {
  const ws = useWorkspace();
  const { regions } = ws.editor;
  const center = ws.meta?.center ?? { lat: ws.viewState.latitude, lon: ws.viewState.longitude };
  const activeId = ws.editor.region?.id;

  return (
    <>
      <div className="gs-welcome">
        <div>
          <div className="gs-eyebrow">GEOSIM / KENTSEL KARAR DESTEĞİ</div>
          <h2>Bir alan seç.<br /><em>Olasılıkları gör.</em></h2>
          <p>Uydu görüntüsünden hibrit haritaya,<br />haritadan ölçülebilir trafik senaryolarına.</p>
          <Button primary onClick={() => ws.setScreen(2)}>Yeni çalışma alanı oluştur →</Button>
        </div>
        <div className="gs-hero-map">
          <MapPreview buildings={ws.buildings} roads={ws.roads} theme="blueprint" />
          <div className="gs-mapcompass">N<br />↑</div>
          <div className="gs-maptag">{ws.regionName}<span>{center.lat.toFixed(6)}° K · {center.lon.toFixed(6)}° D</span></div>
        </div>
      </div>

      <div className="gs-sectiontitle"><h3>Çalışmaya devam et</h3><span>{regions.length + 1} çalışma alanı</span></div>
      <div className="gs-projects">
        <article className={`gs-project${!activeId ? ' active' : ''}`}>
          <div className="gs-mini-map"><MapPreview buildings={ws.buildings} roads={ws.roads} theme="satellite" ring={ws.area?.ring} /></div>
          <div className="gs-projectbody">
            {ws.isAnalyzing || ws.isAiEnriching ? <Pill tone="amber">Analiz sürüyor</Pill>
              : ws.transfer ? <Pill>Simülasyona hazır</Pill> : ws.area ? <Pill tone="amber">Aktarım bekliyor</Pill> : <Pill>Bölge seçimi bekleniyor</Pill>}
            <h3>{ws.regionName}{ws.area ? ` / ${ws.area.id}` : ''}</h3>
            <p>Etkin oturum · {fmt.int(ws.counts.building)} bina · {fmt.int(ws.counts.road)} yol</p>
            <Button small onClick={() => ws.setScreen(ws.transfer ? 7 : 2)}>Çalışma alanını aç ↗</Button>
          </div>
        </article>
        {regions.map(r => {
          const st = regionStatus(r);
          return (
            <article key={r.id} className={`gs-project${activeId === r.id ? ' active' : ''}`}>
              <div className="gs-mini-map">
                {activeId === r.id ? <MapPreview buildings={ws.buildings} roads={ws.roads} theme="blueprint" />
                  : <div className="gs-mapempty">Önizleme için açın</div>}
              </div>
              <div className="gs-projectbody">
                <Pill tone={st.tone}>{st.text}</Pill>
                <h3>{r.name}</h3>
                <p>Kayıtlı çalışma · sürüm {String(r.revision).padStart(2, '0')} · {fmt.date(r.updated_at)}</p>
                <Button small disabled={ws.editor.dirty || ws.editor.busy}
                  onClick={async () => { await ws.editor.openRegion(r.id); ws.setScreen(4); }}>Çalışma alanını aç ↗</Button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="gs-sectiontitle"><h3>Hazır bölgeler</h3><span>Tek tıkla analiz</span></div>
      <div className="gs-buttonrow">
        {PRESET_LOCATIONS.map(p => (
          <Button key={p.name} disabled={ws.isAnalyzing} onClick={() => { ws.analyze({ lat: p.lat, lon: p.lon, zoom: p.zoom, name: p.short }); ws.setScreen(2); }}>{p.short}</Button>
        ))}
      </div>

      <div className="gs-workflow">
        <span>01 <b>Alan seç</b></span><i>—</i><span>02 <b>Haritayı hazırla</b></span><i>—</i>
        <span>03 <b>Simüle et</b></span><i>—</i><span>04 <b>Karşılaştır</b></span>
      </div>
    </>
  );
}
