import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWorkspace } from './WorkspaceContext';
import { NAV_GROUPS, SCREENS, SCREEN_COUNT, SIM_SCREENS, crumbOf, navIdOf } from './screens';
import { fmt } from './constants';
import { loadPresets } from './presets';
import { Button } from './ui';
import { ChevronDown, Layers, FileText } from 'lucide-react';

function Header() {
  const ws = useWorkspace();
  const { regions, loadRegions } = ws.editor;
  useEffect(() => { loadRegions(); }, [loadRegions]);
  const busy = ws.isAnalyzing || ws.isAiEnriching || ws.editor.busy;
  // Sağ üstte yalnız bir sorun ya da süren iş varken durum gösterilir (boşta "Yerel çalışma" yazısı ve avatar kaldırıldı)
  const status = ws.backendOnline === false ? { cls: 'off', text: 'Sunucu bağlantısı yok' }
    : busy ? { cls: 'busy', text: ws.isAiEnriching ? 'Uydu görüntüsü taranıyor' : 'İşleniyor' } : null;
  // Hazır bölgeler: Çalışma alanları ekranındaki (kullanıcının düzenlediği) liste
  const presets = loadPresets();

  // Seçilen alan açılır. Simülasyon ekranlarındayken orada kalınır; değilse hazır konum harita ekranında (yalnız OSM),
  // kayıtlı alan düzenleyicide açılır
  const onContext = async value => {
    const regionId = value.startsWith('region:') ? value.slice(7) : presets.find(p => p.id === value.slice(7))?.regionId;
    const stay = SIM_SCREENS.includes(ws.screen);
    if (regionId) { if (await ws.editor.openRegion(regionId) && !stay) ws.setScreen(4); return; }
    const preset = presets.find(p => p.id === value.slice(7));
    if (!preset) return;
    ws.analyze({ lat: preset.lat, lon: preset.lon, zoom: preset.zoom, name: preset.short, osmOnly: true });
    if (!stay) ws.setScreen(2);
  };
  const current = ws.editor.region ? `region:${ws.editor.region.id}` : '';

  return (
    <header className="gs-header">
      <div className="gs-brand"><span className="gs-brandmark"><Layers size={24} /></span>GEO<span>SIM</span><small>KENTSEL DİJİTAL İKİZ</small></div>
      <div className="gs-context">
        <span>Çalışma alanı</span>
        <select aria-label="Çalışma alanı" value={current} disabled={ws.editor.dirty || ws.editor.busy} title={ws.editor.dirty ? 'Önce düzenlemeleri kaydedin veya geri alın' : undefined} onChange={e => onContext(e.target.value)}>
          {!ws.editor.region && <option value="">{ws.regionName}</option>}
          <optgroup label="Hazır bölgeler">
            {presets.map(p => <option key={p.id} value={`preset:${p.id}`}>{p.short}</option>)}
          </optgroup>
          {regions.length > 0 && (
            <optgroup label="Kayıtlı çalışma alanları">
              {regions.map(r => <option key={r.id} value={`region:${r.id}`}>{r.name}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      {status && (
        <div className="gs-header-right" role="status">
          <span className={`gs-statusdot ${status.cls}`} />
          <span>{status.text}</span>
        </div>
      )}
    </header>
  );
}

function NavButton({ id, active, onSelect }) {
  const { icon: Icon, nav } = SCREENS[id];
  return (
    <button type="button" className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}
      title={`${String(id).padStart(2, '0')} · ${nav}`} onClick={() => onSelect(id)}>
      <Icon size={17} aria-hidden="true" />{nav}
    </button>
  );
}

const FOLD_KEY = 'geosim.nav.research';

function Sidebar() {
  const { screen, setScreen } = useWorkspace();
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(FOLD_KEY) === '1'; } catch { return false; } });
  const toggle = () => setOpen(v => { try { localStorage.setItem(FOLD_KEY, v ? '0' : '1'); } catch { /* saklanamadı: yalnız bu oturumda geçerli */ } return !v; });
  return (
    <nav className="gs-sidebar" aria-label="Ekranlar">
      {NAV_GROUPS.map(g => {
        const title = g.title.toLocaleUpperCase('tr-TR');
        // Kapalı grupta yalnız açık olan ekran görünür; başka ekrandan bağlantıyla gelinse de menüde yeri belli olur
        const items = !g.folded || open ? g.items : g.items.filter(id => id === screen);
        return (
          <div className="gs-navgroup" key={g.title}>
            {g.folded ? <button type="button" className="gs-navfold" aria-expanded={open} title="Deney, doğruluk ve arşiv ekranları" onClick={toggle}>{title}<ChevronDown size={14} aria-hidden="true" /></button> : <h4>{title}</h4>}
            {items.map(id => <NavButton key={id} id={id} active={navIdOf(screen) === id} onSelect={setScreen} />)}
          </div>
        );
      })}
    </nav>
  );
}

export default function AppShell({ children, actions }) {
  const ws = useWorkspace();
  const meta = SCREENS[ws.screen];
  // Her ekran en üstten açılır; kaydırma kabı ortak olduğu için önceki ekranın konumu taşınıyordu
  const mainRef = useRef(null);
  useLayoutEffect(() => { if (mainRef.current) mainRef.current.scrollTop = 0; }, [ws.screen]);
  const areaText = ws.transfer
    ? `${ws.transfer.regionName} ${ws.transfer.id} · ${fmt.version(ws.transfer.revision)}`
    : ws.area ? `${ws.areaName} ${ws.area.id} · aktarılmadı` : `${ws.regionName} · alan seçilmedi`;
  return (
    <div className="gs" data-screen={ws.screen}>
      <Header />
      <Sidebar />
      <main className="gs-main" ref={mainRef}>
        <div className="gs-pagehead">
          <div>
            <div className="gs-breadcrumb"><span>GEOSIM</span><span>/</span><span>{crumbOf(ws.screen)}</span></div>
            <h1>{meta.title}</h1>
            <p>{meta.subtitle}</p>
          </div>
          <div className="gs-pageactions">
            <span>{String(ws.screen).padStart(2, '0')} / {SCREEN_COUNT}</span>
            {actions}
            {ws.screen !== 16 && <Button onClick={() => ws.setScreen(16)}><FileText size={15} />Rapor oluştur</Button>}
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
