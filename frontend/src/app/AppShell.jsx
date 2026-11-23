import React, { useEffect } from 'react';
import { useWorkspace } from './WorkspaceContext';
import { NAV_GROUPS, SCREENS, crumbOf } from './screens';
import { PRESET_LOCATIONS, fmt } from './constants';
import { Button } from './ui';

function Header() {
  const ws = useWorkspace();
  const { regions, loadRegions } = ws.editor;
  useEffect(() => { loadRegions(); }, [loadRegions]);
  const busy = ws.isAnalyzing || ws.isAiEnriching || ws.editor.busy;
  const status = ws.backendOnline === false ? { cls: 'off', text: 'Sunucu bağlantısı yok' }
    : busy ? { cls: 'busy', text: ws.isAiEnriching ? 'Uydu görüntüsü taranıyor' : 'İşleniyor' } : { cls: '', text: 'Yerel çalışma' };

  const onContext = value => {
    if (value.startsWith('region:')) { ws.editor.openRegion(value.slice(7)); return; }
    const preset = PRESET_LOCATIONS[Number(value.slice(7))];
    if (preset) ws.analyze({ lat: preset.lat, lon: preset.lon, zoom: preset.zoom, name: preset.short });
  };
  const current = ws.editor.region ? `region:${ws.editor.region.id}` : '';

  return (
    <header className="gs-header">
      <div className="gs-brand"><span className="gs-brandmark">G</span>GEO<span>SIM</span><small>KENTSEL DİJİTAL İKİZ</small></div>
      <div className="gs-context">
        <span>Çalışma alanı</span>
        <select aria-label="Çalışma alanı" value={current} disabled={ws.editor.dirty || busy} onChange={e => onContext(e.target.value)}>
          {!ws.editor.region && <option value="">{ws.regionName}</option>}
          <optgroup label="Hazır bölgeler">
            {PRESET_LOCATIONS.map((p, i) => <option key={p.name} value={`preset:${i}`}>{p.short}</option>)}
          </optgroup>
          {regions.length > 0 && (
            <optgroup label="Kayıtlı çalışma alanları">
              {regions.map(r => <option key={r.id} value={`region:${r.id}`}>{r.name}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      <div className="gs-header-right">
        <span className={`gs-statusdot ${status.cls}`} />
        <span>{status.text}</span>
        <span className="gs-avatar" title="Kullanıcı">EB</span>
      </div>
    </header>
  );
}

function Sidebar() {
  const { screen, setScreen } = useWorkspace();
  return (
    <nav className="gs-sidebar" aria-label="Ekranlar">
      {NAV_GROUPS.map(g => (
        <div className="gs-navgroup" key={g.title}>
          <h4>{g.title.toLocaleUpperCase('tr-TR')}</h4>
          {g.items.map(id => (
            <button key={id} type="button" className={screen === id ? 'active' : ''} aria-current={screen === id ? 'page' : undefined}
              onClick={() => setScreen(id)}>
              <span>{String(id).padStart(2, '0')}</span>{SCREENS[id].nav}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

export default function AppShell({ children, actions }) {
  const ws = useWorkspace();
  const meta = SCREENS[ws.screen];
  const areaText = ws.transfer
    ? `${ws.transfer.regionName} ${ws.transfer.id} · ${fmt.version(ws.transfer.revision)}`
    : ws.area ? `${ws.regionName} ${ws.area.id} · aktarılmadı` : `${ws.regionName} · alan seçilmedi`;
  return (
    <div className="gs">
      <Header />
      <Sidebar />
      <main className="gs-main">
        <div className="gs-pagehead">
          <div>
            <div className="gs-breadcrumb"><span>GEOSIM</span><span>/</span><span>{crumbOf(ws.screen)}</span></div>
            <h1>{meta.title}</h1>
            <p>{meta.subtitle}</p>
          </div>
          <div className="gs-pageactions">
            <span>{String(ws.screen).padStart(2, '0')} / 16</span>
            {actions}
            {ws.screen !== 16 && <Button onClick={() => ws.setScreen(16)}>Rapor oluştur</Button>}
          </div>
        </div>
        <div className="gs-page">{children}</div>
        <footer className="gs-footer">
          <span>GEOSIM / ARAŞTIRMA PROTOTİPİ</span>
          <span>{areaText}</span>
          <span>{new Date().toLocaleDateString('tr-TR')}</span>
        </footer>
      </main>
      {ws.toast && <div className={`gs-toast${ws.toast.kind === 'error' ? ' error' : ''}`} role="status">{ws.toast.text}</div>}
    </div>
  );
}
