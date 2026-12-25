import React from 'react';
import { Maximize, Minimize, Move, Rotate3d, Scan } from 'lucide-react';
import { HEIGHT_SCALES } from './useSimView';
import { LIGHT_MODES } from './daylight';
import { HAS_MAPBOX } from './constants';

// Tek seçimli düğme: açıkken vurgulanır, ekran okuyucuya basılı durumunu bildirir
function Toggle({ on, onClick, children, ...rest }) {
  return <button type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={onClick} {...rest}>{children}</button>;
}

const Group = ({ children, ...rest }) => <div className="gs-maptoggle" {...rest}>{children}</div>;

// Trafik haritasının görünüm çubuğu. `view`, useSimView'in döndürdüğü durum ve ayarlayıcılardır.
// compare: önce / sonra görünümünde kendi grafikleri olduğundan Grafik ve Lejant düğmeleri gizlenir
export default function SimToolbar({ view, showJunctions, compare = false }) {
  const { view3d, setView3d, turn, leftDrag, setLeftDrag, heightScale, setHeightScale, expanded, setExpanded } = view;
  const { toggle } = view;
  return (
    <div className="gs-maptoolbar" role="toolbar" aria-label="Görünüm">
      <Group>
        <Toggle on={!view3d} onClick={() => setView3d(false)}>2B</Toggle>
        <Toggle on={view3d} onClick={() => setView3d(true)}>3B</Toggle>
      </Group>
      <Group>
        <button type="button" title="Sola döndür (30°)" aria-label="Sola döndür" onClick={() => turn({ rotate: -30 })}>⟲</button>
        <button type="button" title="Kuzeye çevir" aria-label="Kuzeye çevir" onClick={() => turn({ north: true })}>N</button>
        <button type="button" title="Sağa döndür (30°)" aria-label="Sağa döndür" onClick={() => turn({ rotate: 30 })}>⟳</button>
        <button type="button" title="Alana sığdır (F)" aria-label="Alana sığdır" onClick={() => turn({ fit: true })}><Scan size={13} /></button>
      </Group>
      {view3d && (
        <Group title="Sol fare tuşunun işi: döndür/eğ ya da kaydır. Sağ tuş öteki işi yapar.">
          <Toggle on={leftDrag === 'rotate'} title="Sol tuş döndürür ve eğer" aria-label="Sol tuş: döndür" onClick={() => setLeftDrag('rotate')}><Rotate3d size={14} /></Toggle>
          <Toggle on={leftDrag === 'pan'} title="Sol tuş kaydırır" aria-label="Sol tuş: kaydır" onClick={() => setLeftDrag('pan')}><Move size={14} /></Toggle>
        </Group>
      )}
      {view3d && (
        <select className="gs-input gs-toolselect" aria-label="Bina yüksekliği" title="Bina yüksekliği: kısaltınca yollar ve araçlar daha az örtülür" value={heightScale} onChange={e => setHeightScale(Number(e.target.value))}>
          {HEIGHT_SCALES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      )}
      {view3d && (
        <select className="gs-input gs-toolselect" aria-label="3B ışık" title="Güneşin yeri ve ışık (yalnız görünüm)" value={view.lightMode} onChange={e => view.setLightMode(e.target.value)}>
          {LIGHT_MODES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      )}
      <Group title="Araç rengi: gerçek boya ya da hız sınıfı">
        <Toggle on={view.carColors === 'real'} onClick={() => view.setCarColors('real')}>Gerçek araç</Toggle>
        <Toggle on={view.carColors === 'speed'} onClick={() => view.setCarColors('speed')}>Hız rengi</Toggle>
      </Group>
      {view3d && HAS_MAPBOX && (
        <Toggle on={view.groundMode === 'photo'} title="Zeminde uydu görüntüsü" onClick={() => view.setGroundMode(view.groundMode === 'photo' ? 'plain' : 'photo')}>Uydu zemin</Toggle>
      )}
      <Toggle on={view.showTrails} onClick={toggle.showTrails}>İzler</Toggle>
      <Toggle on={view.showCongestion} onClick={toggle.showCongestion}>Yoğunluk</Toggle>
      {showJunctions && (
        <Toggle on={view.editingJunctions} onClick={toggle.editingJunctions} title="Haritada kavşaklara tıklayıp trafik ışığı ekleyin veya inceleyin">Kavşaklar</Toggle>
      )}
      {!compare && <Toggle on={view.showCharts} onClick={toggle.showCharts}>Grafik</Toggle>}
      {!compare && <Toggle on={view.showLegend} onClick={toggle.showLegend}>Lejant</Toggle>}
      <Toggle on={expanded} title={expanded ? 'Küçült (Esc)' : 'Haritayı tam pencereye genişlet'} aria-label={expanded ? 'Küçült' : 'Genişlet'} onClick={() => setExpanded(v => !v)}>
        {expanded ? <><Minimize size={15} /><span>Küçült</span></> : <><Maximize size={15} /><span>Genişlet</span></>}
      </Toggle>
    </div>
  );
}
