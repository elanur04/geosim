import React, { useEffect, useMemo, useRef } from 'react';
import { GeoJsonLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap from '../app/GeoMap';
import EditTabs from '../app/EditTabs';
import { Button, Detail, Field, Legend, Note, Panel, Pill } from '../app/ui';
import { fmt, roadClassLabel } from '../app/constants';
import { rotateHandle } from '../app/buildingShapes';
import { footprintArea, lineLengthM, polygonIssues } from '../app/geometry';

const SOURCE_LABELS = { osm: 'OpenStreetMap', manual: 'Elle çizildi', roboflow: 'Yapay zekâ tespiti' };

function BuildingForm({ f, e, medianFloors }) {
  const p = f.properties;
  const area = footprintArea(f.geometry);
  const floors = Number(p.floors) > 0 ? Number(p.floors) : null;
  const usedFloors = floors && (p.source === 'osm' || p.floors_source === 'manual') ? floors : medianFloors;
  const issues = polygonIssues(f.geometry);
  return (
    <>
      <Pill>Bina / {String(f.id).slice(-8)}</Pill>
      <h3 style={{ margin: '14px 0 10px', fontSize: 16 }}>{p.name || 'Konut yapısı'}</h3>
      <Field label="Nesne adı"><input className="gs-input" value={p.name ?? ''} onChange={ev => e.patchSelected({ name: ev.target.value })} /></Field>
      <Detail label="Taban alanı">{fmt.int(area)} m²</Detail>
      <Field label="Kat sayısı">
        <input className="gs-input" type="number" min="1" max="80" value={floors ?? ''} placeholder={`${medianFloors} · tahmin`}
          onChange={ev => e.patchSelected({ floors: ev.target.value === '' ? null : Number(ev.target.value), floors_source: ev.target.value === '' ? null : 'manual' })} />
      </Field>
      <Detail label="Kat bilgisi kaynağı">{p.floors_source === 'manual' ? 'Elle girildi' : floors && p.source === 'osm' ? 'OSM etiketi' : 'Mahalle medyanı'}</Detail>
      <Detail label="Geometri kaynağı">{SOURCE_LABELS[p.source] ?? 'Yapay zekâ tespiti'}</Detail>
      <Detail label="Talep ağırlığı">{fmt.int(area * usedFloors)} m² × kat</Detail>
      <Detail label="Poligon" tone={issues.length ? 'amber' : 'green'}>{issues.length ? issues.join(', ') : 'Kapalı / geçerli'}</Detail>
      <Detail label="İnceleme" tone={p.review_status === 'reviewed' ? 'green' : 'amber'}>
        {p.review_status === 'reviewed' ? 'Onaylandı' : 'Bekliyor'}
      </Detail>
      <div className="gs-buttonrow">
        <Button small primary={p.review_status !== 'reviewed'} onClick={() => e.patchSelected({ review_status: p.review_status === 'reviewed' ? 'unreviewed' : 'reviewed' })}>
          {p.review_status === 'reviewed' ? 'İnceleme onayını kaldır' : 'Nesneyi onaylı işaretle'}
        </Button>
      </div>
      <Note>Kat bilgisi değiştiğinde bu binanın çevresindeki trafik talebi (75 m) yeniden hesaplanır.</Note>
    </>
  );
}

function RoadForm({ f, e }) {
  const p = f.properties;
  return (
    <>
      <Pill tone="amber">Yol / {String(f.id).slice(-8)}</Pill>
      <h3 style={{ margin: '14px 0 10px', fontSize: 16 }}>{p.name || 'İsimsiz yol'}</h3>
      <Field label="Nesne adı"><input className="gs-input" value={p.name ?? ''} onChange={ev => e.patchSelected({ name: ev.target.value })} /></Field>
      <Field label="Yön">
        <select className="gs-input" value={p.oneway ?? 'no'} onChange={ev => e.patchSelected({ oneway: ev.target.value })}>
          <option value="no">Çift yön</option><option value="yes">Çizim yönünde tek yön</option><option value="-1">Çizimin tersine tek yön</option>
        </select>
      </Field>
      <Field label="Yol genişliği (m)">
        <input className="gs-input" type="number" min="0.5" max="100" step="0.5" value={p.width ?? 3} onChange={ev => e.patchSelected({ width: Number(ev.target.value) })} />
      </Field>
      <Detail label="Sınıf">{roadClassLabel(p.highway || p.class || 'residential')}</Detail>
      <Detail label="Uzunluk">{fmt.int(lineLengthM(f.geometry.coordinates))} m</Detail>
      <Detail label="Bağlantı bilgisi">{p.bridge && p.bridge !== 'no' ? 'Köprü' : p.tunnel && p.tunnel !== 'no' ? 'Tünel' : `Katman ${p.layer ?? 0}`}{p.osm_nodes ? ' · OSM düğümleri' : ' · 1,5 m tolerans'}</Detail>
      <Detail label="İnceleme" tone={p.review_status === 'reviewed' ? 'green' : 'amber'}>
        {p.review_status === 'reviewed' ? 'Onaylandı' : 'Bekliyor'}
      </Detail>
      <div className="gs-buttonrow">
        <Button small primary={p.review_status !== 'reviewed'} onClick={() => e.patchSelected({ review_status: p.review_status === 'reviewed' ? 'unreviewed' : 'reviewed' })}>
          {p.review_status === 'reviewed' ? 'İnceleme onayını kaldır' : 'Yolu onaylı işaretle'}
        </Button>
      </div>
    </>
  );
}

// ── Paint tarzı araç çubuğu ────────────────────────────────────────────────────────────────
const ICONS = {
  select: <path d="M5 3l12 8-5 1.2L14.5 18l-2.3 1-2.5-5.6L6 16.5z" />,
  move: <><path d="M12 3v18M3 12h18" /><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></>,
  building: <><rect x="4" y="6" width="16" height="12" rx="1" /><circle cx="4" cy="6" r="1.6" /><circle cx="20" cy="18" r="1.6" /></>,
  redraw: <><path d="M4 20l4-1 10-10-3-3L5 16z" /><path d="M13 7l3 3" /></>,
  remove: <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />,
  undo: <><path d="M9 5L4 10l5 5" /><path d="M4 10h10a5 5 0 010 10h-3" /></>,
  cancel: <path d="M6 6l12 12M18 6L6 18" />,
  save: <><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></>,
  download: <><path d="M12 4v11M7 10l5 5 5-5" /><path d="M5 20h14" /></>,
  play: <path d="M8 5l11 7-11 7z" />,
};
const Icon = ({ name }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>
);
function Tool({ icon, label, active, disabled, onClick, title, tone }) {
  return (
    <button type="button" className={`gs-tool${active ? ' active' : ''}${tone ? ` ${tone}` : ''}`} aria-pressed={active ?? undefined}
      disabled={disabled} onClick={onClick} title={title ?? label}>
      <Icon name={icon} /><span>{label}</span>
    </button>
  );
}
const ToolGroup = ({ caption, children }) => (
  <div className="gs-toolgroup"><div className="gs-toolgroup-items">{children}</div><div className="gs-toolgroup-caption">{caption}</div></div>
);

const MIDPOINT_MIN_PX = 34; // daha kısa kenarda ortadaki nokta köşelerin üstüne biner, gösterilmez

export default function Screen04Editor() {
  const ws = useWorkspace();
  const e = ws.editor, f = e.selected;
  const drawing = e.mode.startsWith('add_') || e.mode.startsWith('replace_');
  const tool = e.mode === 'add_building' ? 'building' : e.mode === 'move_vertex' ? 'vertex' : 'select';
  const medianFloors = ws.sim.report?.demand?.medianFloors ?? 1;

  const vertices = useMemo(() => {
    if (!f || e.mode !== 'select') return [];
    const found = [];
    const visit = (coords, path = []) => {
      if (typeof coords[0]?.[0] === 'number') {
        const count = coords.length - (f.properties.type === 'building' ? 1 : 0);
        for (let i = 0; i < count; i++) found.push({ position: coords[i], vertexPath: [...path, i] });
      } else coords.forEach((part, i) => visit(part, [...path, i]));
    };
    visit(f.geometry.coordinates);
    return found;
  }, [f, e.mode]);

  // Kenar ortasındaki küçük noktalar (sürüklenince yeni köşe) ve binanın üstündeki döndürme tutamacı
  const { zoom, bearing = 0, latitude } = ws.viewState;
  const metersPerPx = 78271.517 * Math.cos(latitude * Math.PI / 180) / 2 ** zoom;
  const handles = useMemo(() => {
    if (!vertices.length || !f) return { mids: [], rotate: null };
    const mids = [], closed = f.properties.type === 'building';
    vertices.forEach((v, k) => {
      const i = v.vertexPath.at(-1), same = n => n && n.vertexPath.slice(0, -1).join() === v.vertexPath.slice(0, -1).join();
      const next = same(vertices[k + 1]) ? vertices[k + 1] : closed ? vertices[k - i] : null;
      if (!next || lineLengthM([v.position, next.position]) < MIDPOINT_MIN_PX * metersPerPx) return;
      mids.push({ position: [(v.position[0] + next.position[0]) / 2, (v.position[1] + next.position[1]) / 2], insertPath: [...v.vertexPath.slice(0, -1), i + 1] });
    });
    return { mids, rotate: closed ? rotateHandle(f.geometry, bearing, 30 * metersPerPx) : null };
  }, [vertices, f, metersPerPx, bearing]);

  const extraLayers = useMemo(() => {
    // Sürüklenirken taslak: bina için kapalı biçim, yol için serbest çizgi (+ uç noktalar)
    const pts = e.polyDrawing && e.cursorPoint ? [...e.points, e.cursorPoint] : e.points, building = e.mode.endsWith('building'), draft = [];
    const idle = !e.dragPreview; // sürüklerken eski yerdeki noktalar gizlenir
    if (building && pts.length >= 3) draft.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...pts, pts[0]]] } });
    else if (pts.length > 1) draft.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
    for (const p of building ? pts : [pts[0], pts.at(-1)].filter(Boolean)) draft.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } });
    if (e.dragPreview) draft.push({ type: 'Feature', properties: {}, geometry: e.dragPreview });
    return [
      new GeoJsonLayer({ id: 'draft-feature', data: { type: 'FeatureCollection', features: draft }, pointType: 'circle',
        getPointRadius: 5, pointRadiusUnits: 'pixels', getFillColor: [244, 205, 111, 110], getLineColor: [244, 205, 111], getLineWidth: 3, lineWidthUnits: 'pixels', pickable: false }),
      new PathLayer({ id: 'rotate-stem', data: idle && handles.rotate ? [handles.rotate] : [], getPath: d => [d.top, d.handle], getColor: [244, 205, 111, 200], getWidth: 1.5, widthUnits: 'pixels', pickable: false }),
      new ScatterplotLayer({ id: 'edge-midpoints', data: idle ? handles.mids : [], getPosition: d => d.position, getRadius: 3.5, radiusUnits: 'pixels',
        getFillColor: [84, 63, 24], getLineColor: [249, 221, 156], stroked: true, getLineWidth: 1.5, lineWidthUnits: 'pixels', pickable: true }),
      new ScatterplotLayer({ id: 'rotate-handle', data: idle && handles.rotate ? [{ rotate: true, position: handles.rotate.handle }] : [], getPosition: d => d.position, getRadius: 8, radiusUnits: 'pixels',
        getFillColor: [94, 234, 212], getLineColor: [6, 32, 28], stroked: true, getLineWidth: 2, lineWidthUnits: 'pixels', pickable: true }),
      new ScatterplotLayer({ id: 'editable-vertices', data: idle ? vertices : [], getPosition: d => d.position, getRadius: 5, radiusUnits: 'pixels',
        getFillColor: [249, 221, 156], getLineColor: [84, 63, 24], stroked: true, getLineWidth: 1, lineWidthUnits: 'pixels', pickable: true }),
    ];
  }, [e.points, e.polyDrawing, e.cursorPoint, e.mode, e.dragPreview, vertices, handles]);

  // Düzenlenmiş harita (kaydedilmemiş olsa da) dondurulmuş kopya olarak aktarılır; aktarım ekranı sürüm durumunu gösterir
  const goToSimulation = () => {
    if (!ws.transferEditorMap()) return;
    if (e.dirty) ws.notify('Kaydedilmemiş düzenlemeler simülasyona aktarıldı; kalıcı olması için sürüm kaydedin.');
    ws.setScreen(5);
  };

  const setTool = t => {
    if (t === 'select') e.cancelDrawing();
    else e.beginDrawing(t);
  };

  // Klavye kısayolları (Paint gibi); yazı alanındayken devre dışı. Güncel durum ref üzerinden okunur.
  const keysRef = useRef(null);
  keysRef.current = { e, f, drawing, setTool, enabled: !!ws.geoJson };
  useEffect(() => {
    const onKey = ev => {
      const { e: ed, f: sel, drawing: inDraw, setTool: pick, enabled } = keysRef.current;
      const t = ev.target;
      if (!enabled || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t?.tagName) || t?.isContentEditable) return;
      const k = ev.key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); if (ed.polyDrawing) { ed.removeLastPoint(); return; } if (ed.undoCount && !ed.busy) ed.undo(); return; }
      if ((ev.ctrlKey || ev.metaKey) && k === 's') { ev.preventDefault(); if (!ed.busy) ed.save(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ed.polyDrawing && k === 'enter' && t?.tagName !== 'BUTTON') { ev.preventDefault(); ed.finishDrawing(); }
      else if (ed.polyDrawing && (k === 'backspace' || k === 'delete')) { ev.preventDefault(); ed.removeLastPoint(); }
      else if (ed.mode === 'move_vertex' && (k === 'backspace' || k === 'delete')) { ev.preventDefault(); ed.removeCorner(); }
      else if (k === 'escape') ed.cancelDrawing();
      else if (k === 'v') pick('select');
      else if (k === 'b') pick('building');
      else if (k === 'm' && sel && !inDraw) ed.beginMove();
      else if ((k === 'delete' || k === 'backspace') && sel && !inDraw && !ed.busy) { ev.preventDefault(); ed.removeSelected(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hint = drawing ? (e.polyDrawing ? (e.points.length < 3 ? 'Sıradaki köşeye tıklayın · Geri al son köşeyi siler' : 'Bitirmek için ilk köşeye tıklayın · Geri al son köşeyi siler')
    : e.mode.endsWith('building') ? 'Dikdörtgen bina: basılı tutup sürükleyin · Başka biçim: köşelerine sırayla tıklayın'
    : 'Basılı tutup yolu çizin: bırakınca yol eklenir')
    : e.mode === 'move_vertex' ? 'Köşenin yeni konumuna tıklayın ya da Delete ile köşeyi silin'
      : e.mode === 'move_feature' ? 'Nesneyi yeni yerine sürükleyin'
        : tool === 'select' && f ? (f.properties.type === 'building' ? 'Yeşil nokta: döndür · sarı nokta: köşeyi taşı · kenardaki küçük nokta: yeni köşe' : 'Sarı nokta: köşeyi taşı · küçük nokta: yeni köşe') : null;

  return (
    <>
      <EditTabs />
      <div className="gs-ribbon" role="toolbar" aria-label="Harita düzenleme araçları">
        <ToolGroup caption="Dosya">
          <Tool icon="save" label={e.busy ? 'Kaydediliyor…' : 'Kaydet'} title="Sürüm kaydet (Ctrl+S)" disabled={e.busy || !ws.geoJson} onClick={e.save} />
          <Tool icon="download" label="İndir" title="GeoJSON olarak indir" disabled={!ws.geoJson} onClick={e.exportData} />
        </ToolGroup>
        <ToolGroup caption="Araçlar">
          <Tool icon="select" label="Seç" title="Seç; köşeleri sürükleyerek düzelt (V)" active={e.mode === 'select'} onClick={() => setTool('select')} />
          <Tool icon="move" label="Taşı" title="Seçili nesneyi sürükleyerek taşı (M)" active={e.mode === 'move_feature'} disabled={!f || drawing} onClick={e.beginMove} />
        </ToolGroup>
        <ToolGroup caption="Çiz">
          <Tool icon="building" label="Bina" title="Bina çiz: sürükle ya da köşelerine tıkla (B)" active={e.mode === 'add_building'} disabled={!ws.geoJson} onClick={() => setTool('building')} />
        </ToolGroup>
        <ToolGroup caption="Nesne">
          <Tool icon="redraw" label="Yeniden çiz" title="Seçili nesnenin sınırını yeniden çiz" active={e.mode.startsWith('replace_')}
            disabled={!f || drawing} onClick={() => e.beginDrawing(f.properties.type, true)} />
          <Tool icon="remove" label={e.mode === 'move_vertex' ? 'Köşeyi sil' : 'Sil'} title={e.mode === 'move_vertex' ? 'Seçili köşeyi sil (Delete)' : 'Seçili nesneyi sil (Delete)'} tone="danger" disabled={!f || e.busy || drawing} onClick={e.mode === 'move_vertex' ? e.removeCorner : e.removeSelected} />
        </ToolGroup>
        <ToolGroup caption="Düzen">
          <Tool icon="undo" label={`Geri al${e.undoCount ? ` (${e.undoCount})` : ''}`} title={e.polyDrawing ? 'Son köşeyi sil (Ctrl+Z)' : 'Geri al (Ctrl+Z)'} disabled={(!e.undoCount && !e.polyDrawing) || e.busy} onClick={e.polyDrawing ? e.removeLastPoint : e.undo} />
          <Tool icon="cancel" label="İptal" title="Çizimi / taşımayı iptal et (Esc)" disabled={e.mode === 'select'} onClick={e.cancelDrawing} />
        </ToolGroup>
        <div className="gs-ribbon-spacer" />
        <ToolGroup caption="Simülasyon">
          <Tool icon="play" label="Simülasyona geç" tone="primary" disabled={e.busy || !ws.geoJson || drawing} onClick={goToSimulation}
            title={ws.area ? 'Seçili alan simülasyona aktarılır' : 'Haritanın tamamı simülasyona aktarılır'} />
        </ToolGroup>
      </div>
      <div className="gs-cols editor">
        <div className="gs-mapframe tall">
          <GeoMap variant="vector" onClick={e.onMapClick} selectedId={e.selectedId} extraLayers={extraLayers}
            onHover={e.onMapHover} onDragStart={e.onDragStart} onDrag={e.onDrag} onDragEnd={e.onDragEnd} onPress={e.onMapPress} dragPan={e.dragPan}
            cursor={drawing ? 'crosshair' : e.mode === 'move_feature' ? 'move' : e.mode === 'select' ? undefined : 'crosshair'}>
            {hint && <div className="gs-maphint">{hint}</div>}
            {!ws.geoJson && <div className="gs-mapempty">Düzenlenecek harita yok. Önce bir bölge analiz edin veya kayıtlı alan açın.</div>}
            <div className="gs-mapbottom">
              <Legend items={[['Vektör bina', '#418099'], ['YZ ekleme', '#69bc91'], ['Elle çizilen', '#d8b968'], ['Yol ağı', '#64838c']]} />
              {e.dirty ? <Pill tone="amber">{e.undoCount} düzenleme · kaydedilmedi</Pill>
                : e.region ? <Pill>Kayıtlı sürüm {fmt.version(e.region.revision)}</Pill> : <Pill tone="muted">Henüz kaydedilmedi</Pill>}
            </div>
          </GeoMap>
        </div>
        <div>
          <Panel title="Nesne özellikleri">
            {f ? (f.properties.type === 'building' ? <BuildingForm f={f} e={e} medianFloors={medianFloors} /> : <RoadForm f={f} e={e} />)
              : <p className="gs-muted" style={{ fontSize: 11 }}>Düzenlemek için haritadaki bir bina veya yola tıklayın. Yeni yol çizmek için “Yol kapat / yol ekle” sekmesine geçin.</p>}
          </Panel>
          <Panel title="Çalışma alanı kaydı">
            <Field label="Çalışma alanı adı"><input className="gs-input" value={e.name} onChange={ev => e.setName(ev.target.value)} /></Field>
            <Detail label="Durum" tone={e.dirty ? 'amber' : undefined}>{e.dirty ? 'Kaydedilmemiş değişiklik' : e.region ? `Sürüm ${fmt.version(e.region.revision)}` : 'Kaydedilmedi'}</Detail>
            <Detail label="Bina / yol">{fmt.int(ws.counts.building)} / {fmt.int(ws.counts.road)}</Detail>
            <Detail label="İncelenen nesne" tone={(ws.geoJson?.features?.length ?? 0) > 0 && ws.geoJson.features.every(x => x.properties?.review_status === 'reviewed') ? 'green' : 'amber'}>
              {fmt.int(ws.geoJson?.features?.filter(x => x.properties?.review_status === 'reviewed').length ?? 0)} / {fmt.int(ws.geoJson?.features?.length ?? 0)}
            </Detail>
            <Detail label="Kapsam onayı" tone={e.coverageReviewed ? 'green' : 'amber'}>{e.coverageReviewed ? 'Onaylandı' : 'Bekliyor'}</Detail>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, margin: '8px 0', cursor: 'pointer' }}>
              <input type="checkbox" checked={!!e.coverageReviewed} disabled={!ws.geoJson}
                onChange={ev => e.setCoverageReviewed(ev.target.checked)} />
              <span>Bölgedeki eksik bina/yol kapsamı denetlendi</span>
            </label>
            <div className="gs-buttonrow">
              <Button small disabled={!ws.geoJson} onClick={e.nextUnreviewed}>Sıradaki incelenmemiş nesne</Button>
              {e.region?.revision > 1 && <Button small disabled={e.dirty} onClick={e.restorePrevious}>Önceki sürüme dön</Button>}
            </div>
            {ws.error && <Note tone="error">{ws.error}</Note>}
          </Panel>
        </div>
      </div>
    </>
  );
}
