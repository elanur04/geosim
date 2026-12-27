import React, { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap from '../app/GeoMap';
import { Button, Detail, Field, Legend, Note, Pill } from '../app/ui';
import { SOURCE_STYLES, fmt } from '../app/constants';
import { rectangleRing, ringAreaKm2, zoomForKm } from '../app/geometry';

const css = rgb => `rgb(${rgb.join(',')})`;
const MIN_BOX_PX = 12; // bundan küçük sürükleme tıklama sayılır, alan seçilmez

function LocationPanel() {
  const ws = useWorkspace();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  // null: kullanıcı yazmadı, alan haritanın anlık merkezini gösterir (gerçek metin; seçilip kopyalanabilir)
  const [coords, setCoords] = useState(null);
  const [zoomMode, setZoom] = useState(17); // sayı (yakınlaştırma) ya da 'km2' (2×2 km kutu)
  const boxRef = useRef(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults([]); return undefined; }
    let alive = true;
    const t = setTimeout(async () => { const r = await ws.searchLocations(q); if (alive) { setResults(r); setOpen(true); } }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [query, ws.searchLocations]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const close = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const center = `${ws.viewState.latitude.toFixed(6)}, ${ws.viewState.longitude.toFixed(6)}`;
  const pick = item => {
    setQuery(item.name); setOpen(false);
    ws.analyze({ lat: item.lat, lon: item.lon, zoom: zoomMode === 'km2' ? zoomForKm(item.lat, 2) : (item.zoom || zoomMode), name: item.name });
  };
  const analyzeHere = () => {
    const raw = (coords ?? '').trim();
    if (raw) {
      const parts = raw.replace(';', ',').split(',').map(s => s.trim()).filter(Boolean);
      const [lat, lon] = parts.map(Number);
      if (parts.length !== 2 || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) {
        ws.notify('Geçerli bir koordinat girin: enlem −85..85, boylam −180..180 (ör. "41.0317, 28.9476").', 'error'); return;
      }
      ws.analyze({ lat, lon, zoom: zoomMode === 'km2' ? zoomForKm(lat, 2) : zoomMode, name: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
      setCoords(null);
    } else ws.analyze({ zoom: zoomMode === 'km2' ? zoomForKm(ws.viewState.latitude, 2) : zoomMode });
  };

  return (
    <section className="gs-panel">
      <div className="gs-panelhead"><h3>Bölge & konum</h3></div>
      <div ref={boxRef} style={{ position: 'relative' }}>
        <Field label="Konum ara">
          <input className="gs-input" type="search" placeholder="Mahalle, cadde ya da adres" value={query} onChange={e => setQuery(e.target.value)}
            onFocus={() => results.length && setOpen(true)}
            onKeyDown={e => { if (e.key === 'Enter' && results[0]) pick(results[0]); }} />
        </Field>
        {open && results.length > 0 && (
          <div className="gs-searchresults">
            {results.map(r => <button key={r.id} type="button" onClick={() => pick(r)}>{r.name}<small>{r.full_name}</small></button>)}
          </div>
        )}
      </div>
      <Field label="Merkez koordinatı">
        <input className="gs-input" value={coords ?? center} spellCheck={false}
          onFocus={e => e.target.select()} onChange={e => setCoords(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') analyzeHere(); }} />
      </Field>
      <Field label="Yakınlaştırma">
        <select className="gs-input" value={zoomMode} onChange={e => setZoom(e.target.value === 'km2' ? 'km2' : Number(e.target.value))}>
          <option value="km2">Çok uzak · 2×2 km</option>
          <option value={16}>Uzak · geniş alan (~1,2 km)</option>
          <option value={17}>Orta · mahalle (~600 m)</option>
          <option value={18}>Yakın · sokak (~300 m)</option>
        </select>
      </Field>
      <label className="gs-checkbox" style={{ padding: '4px 0 10px' }}>
        <input type="checkbox" checked={ws.alignOsmOffset} onChange={e => ws.setAlignOsmOffset(e.target.checked)} />
        <span>OSM çatı kaymasını hizala (FFT)</span>
      </label>
      <Button primary block disabled={ws.isAnalyzing} onClick={analyzeHere}>{ws.isAnalyzing ? 'Taranıyor…' : 'Bölgeyi analiz et'}</Button>
      {ws.isAiEnriching && <p className="gs-footnote gs-amber">Uydu görüntüsü yapay zekâ ile taranıyor…</p>}
      <hr />
      <h3 style={{ fontSize: 12, marginBottom: 8 }}>Alan seçimi</h3>
      <Button block primary={ws.selectionActive} aria-pressed={ws.selectionActive} onClick={ws.selectionActive ? ws.cancelSelection : ws.startSelection}>{ws.selectionActive ? 'Seçimden vazgeç' : 'Fareyle alan seç'}</Button>
      <p style={{ fontSize: 11, marginTop: 10 }} className="gs-muted">{ws.selectionActive ? 'Haritada sol tuşa basılı tutup sürükleyin; bırakınca alan seçilir.' : 'Ya da hazır bir alan kullanın:'}</p>
      {/* İki düğme yan yana: dar panelde alt alta sığmayıp kaydırma alanının dışında kalıyordu */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <Button small onClick={ws.selectView} disabled={!ws.geoJson}>Görünen alan</Button>
        <Button small onClick={() => ws.selectSquareKm(2)} disabled={!ws.geoJson}>2×2 km kare</Button>
      </div>
      <Legend items={[[SOURCE_STYLES.osm.label, css(SOURCE_STYLES.osm.rgb)], [SOURCE_STYLES.ai.label, css(SOURCE_STYLES.ai.rgb)], ['Yol ağı', '#ffb35c']]} />
    </section>
  );
}

function SelectedAreaPanel() {
  const ws = useWorkspace();
  const c = ws.areaContent;
  const [saveName, setSaveName] = useState('');
  const regionShort = ws.areaName.split('/').pop().trim();
  // Kayıtlı alan zaten bu sınırla açıksa yeniden kaydetmek yerine sürüm düzenleyiciden kaydedilir
  const savedHere = !!ws.editor.region?.collection?.meta?.area_ring && JSON.stringify(ws.editor.region.collection.meta.area_ring) === JSON.stringify(ws.area?.ring);
  const busyAnalysis = ws.isAnalyzing || ws.isAiEnriching;
  if (!ws.area) {
    return (
      <section className="gs-panel">
        <div className="gs-panelhead"><h3>Seçili alan</h3></div>
        <Pill tone="muted">Seçim bekleniyor</Pill>
        <p className="gs-muted" style={{ fontSize: 11, marginTop: 14 }}>Soldaki “Fareyle alan seç” düğmesine basıp haritada sürükleyin. Alan, sınırı ve harita sürümüyle simülasyon bölümüne taşınır.</p>
      </section>
    );
  }
  const go = () => { if (ws.transferArea()) ws.setScreen(5); };
  return (
    <section className="gs-panel">
      <div className="gs-panelhead"><h3>Seçili alan</h3></div>
      <Pill>Seçim hazır</Pill>
      <div className="gs-region-id" style={{ marginTop: 18 }}><strong style={{ fontSize: 26 }}>{ws.areaName.split('/').pop().trim()} / {ws.area.id}</strong></div>
      {/* Asıl eylem önce: ayrıntıların ve kayıt bölümünün altında, kaydırma alanının dışında kalıyordu */}
      <div className="gs-buttonrow" style={{ margin: '0 0 10px' }}>
        <Button primary block onClick={go}>Seçimi simülasyonda aç →</Button>
      </div>
      <Detail label="Seçim biçimi">{ws.area.kind}</Detail>
      <Detail label="Alan">{fmt.dec(ringAreaKm2(ws.area.ring), 3)} km²</Detail>
      <Detail label="Binalar">{fmt.int(c?.buildings.length)}</Detail>
      <Detail label="Yol parçaları">{fmt.int(c?.roads.length)}</Detail>
      <Detail label="Harita sürümü">{ws.editor.region ? fmt.version(ws.editor.region.revision) : 'kaydedilmedi'}</Detail>
      <Note>Alan sınırında kesilen {fmt.int(c?.clippedRoads)} yol, aktarım öncesinde giriş/çıkış düğümü olarak kontrol edilecek.</Note>
      <hr />
      <h3 style={{ fontSize: 12, marginBottom: 8 }}>Çalışma alanını kaydet</h3>
      {savedHere ? <Note>Bu alan "{ws.editor.region.name}" adıyla kayıtlı · sürüm {fmt.version(ws.editor.region.revision)}. Değişiklikleri düzenleyicide yeni sürüm olarak kaydedebilirsiniz.</Note> : (
        <>
          <Field label="Çalışma alanı adı">
            <input className="gs-input" value={saveName} maxLength={160} placeholder={`${regionShort} çalışma alanı`}
              onChange={ev => setSaveName(ev.target.value)} />
          </Field>
          <Button block disabled={ws.editor.busy || busyAnalysis || ws.editor.dirty}
            onClick={async () => { if (await ws.saveArea(saveName.trim() || `${regionShort} çalışma alanı`)) setSaveName(''); }}>
            {ws.editor.busy ? 'Kaydediliyor…' : busyAnalysis ? 'Analiz bitince kaydedilebilir' : 'Çalışma alanını kaydet'}
          </Button>
          {ws.editor.dirty && <p className="gs-footnote gs-amber">Düzenleyicide kaydedilmemiş değişiklik var; önce onları kaydedin.</p>}
          <p className="gs-footnote">Kayıtlı alanlar Çalışma alanları ekranında listelenir ve aynı sınırla yeniden açılır.</p>
        </>
      )}
      <div className="gs-buttonrow">
        <Button block onClick={() => ws.setScreen(4)}>Haritayı düzenle</Button>
        <Button block small onClick={() => ws.setArea(null)}>Seçimi kaldır</Button>
      </div>
    </section>
  );
}

export default function Screen02AreaSelection() {
  const ws = useWorkspace();
  const drawing = ws.selectionActive, { setSelectionDraft, commitArea, cancelSelection } = ws;
  const drag = useRef(null); // { from, ring }: basılan nokta ve o anki dikdörtgen
  // Ekrandaki dikdörtgen: harita dönükse dört köşe ekrandan çevrilir, seçim ekranda da düz durur
  const boxTo = info => {
    const { from } = drag.current, vp = info.viewport;
    if (!vp || Math.min(Math.abs(info.x - from[0]), Math.abs(info.y - from[1])) < MIN_BOX_PX) return null;
    const at = (x, y) => vp.unproject([x, y]).slice(0, 2);
    if (!vp.bearing) return rectangleRing(at(...from), at(info.x, info.y));
    const a = at(...from);
    return [a, at(info.x, from[1]), at(info.x, info.y), at(from[0], info.y), a];
  };
  const onDragStart = (info, event) => { if (drawing && !event?.rightButton) drag.current = { from: [info.x, info.y], ring: null }; };
  const onDrag = info => { if (!drag.current) return; drag.current.ring = boxTo(info); setSelectionDraft(drag.current.ring ?? []); };
  const onDragEnd = info => {
    if (!drag.current) return;
    const ring = boxTo(info) ?? drag.current.ring;
    drag.current = null;
    if (ring) commitArea(ring, 'Dikdörtgen'); else setSelectionDraft([]);
  };
  useEffect(() => {
    if (!drawing) { drag.current = null; return undefined; }
    const esc = e => { if (e.key === 'Escape') cancelSelection(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [drawing, cancelSelection]);
  return (
    <div className="gs-mapwork">
      <GeoMap variant="satellite" area={ws.area?.ring} draft={ws.selectionDraft}
        cursor={drawing ? 'crosshair' : undefined} pickable={!drawing}
        dragPan={!drawing} onDragStart={onDragStart} onDrag={onDrag} onDragEnd={onDragEnd} compass="rotated">
        {drawing && (
          <div className="gs-maphint low">
            Sol tuşa basılı tutup sürükleyin, bırakınca alan seçilir
            {' · '}<button type="button" className="gs-linkbtn" style={{ color: '#fff', textDecoration: 'underline' }} onClick={ws.cancelSelection}>İptal</button>
          </div>
        )}
        {!ws.geoJson && !ws.isAnalyzing && ws.error && <div className="gs-mapempty"><div className="gs-note error">{ws.error}</div></div>}
        {ws.isAnalyzing && <div className="gs-maphint" style={{ top: 'auto', bottom: 90 }}>Bina ve yol katmanları yükleniyor…</div>}
      </GeoMap>
      <div className="gs-floating left"><LocationPanel /></div>
      <div className="gs-floating right"><SelectedAreaPanel /></div>
      <div className="gs-mapbottom">
        {ws.area ? <Pill>{ws.area.id} aynı sınırla aktarılır</Pill> : <Pill tone="muted">Alan seçilmedi</Pill>}
        {ws.error && ws.geoJson ? <span className="gs-amber">{ws.error}</span> : <span>Harita → Hazırlık → Ayrı simülasyon çalışma alanı</span>}
      </div>
    </div>
  );
}
