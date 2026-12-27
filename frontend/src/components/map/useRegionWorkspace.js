import { useCallback, useRef, useState } from 'react';
import { lineLengthM, polygonIssues, simplifyLine } from '../../app/geometry.js';
import { angleAt, boxSize, insertVertex, pivotOf, removeVertex, rotateGeometry, boxRing, squareUp } from '../../app/buildingShapes.js';

const MIN_ROAD_M = 3, MIN_BUILDING_M = 2, SAMPLE_PX = 4, CLOSE_PX = 12;
// Seçili nesnenin sürüklenen noktaları: köşe, kenar ortası (yeni köşe) ve döndürme tutamacı
const isHandle = o => !!(o?.vertexPath || o?.insertPath || o?.rotate);

export default function useRegionWorkspace({ geoJson, setGeoJson, setRoadsGeoJson, setViewState, setError, setActiveRegionName, cancelAnalysis, backendUrl, onOpen }) {
  const [region, setRegion] = useState(null);
  const [regions, setRegions] = useState([]);
  const [name, setName] = useState('Çalışma alanı');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [mode, setMode] = useState('select');
  const [points, setPoints] = useState([]);
  const [vertex, setVertex] = useState(null);
  const [coverageReviewed, setCoverageReviewed] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [hoverVertex, setHoverVertex] = useState(false);
  const pressedVertex = useRef(null);
  const [cursorPoint, setCursorPoint] = useState(null); // köşe tıklarken imleci izleyen kenarın ucu
  const [dragPreview, setDragPreview] = useState(null); // sürüklenen köşe/nesnenin anlık geometrisi
  const history = useRef([]);
  const drag = useRef(null);
  const selected = geoJson?.features?.find(f => f.id === selectedId) ?? null;
  const loadRegions = useCallback(async () => {
    try {
      const response = await fetch(`${backendUrl}/api/regions`);
      if (response.ok) setRegions((await response.json()).regions);
    } catch { /* Opening a specific region reports connection errors to the user. */ }
  }, [backendUrl]);

  // Kayıtlı çalışma alanını yeniden adlandırır (yeni sürüm) veya tüm sürümleriyle siler
  const renameSaved = useCallback(async (r, newName) => {
    const response = await fetch(`${backendUrl}/api/regions/${r.id}/name`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: r.revision, name: newName }) });
    if (!response.ok) { const d = await response.json().catch(() => ({})); throw new Error(typeof d.detail === 'string' ? d.detail : 'Ad değiştirilemedi.'); }
    await loadRegions();
  }, [backendUrl, loadRegions]);
  const deleteSaved = useCallback(async r => {
    const response = await fetch(`${backendUrl}/api/regions/${r.id}`, { method: 'DELETE' });
    if (!response.ok) { const d = await response.json().catch(() => ({})); throw new Error(typeof d.detail === 'string' ? d.detail : 'Silinemedi.'); }
    await loadRegions();
  }, [backendUrl, loadRegions]);

  const showCollection = useCallback(collection => {
    setGeoJson(collection);
    setRoadsGeoJson({ type: 'FeatureCollection', features: collection.features.filter(f => f.properties?.type === 'road') });
  }, [setGeoJson, setRoadsGeoJson]);

  const reset = useCallback(() => {
    setRegion(null); setName('Çalışma alanı'); setDirty(false); setSelectedId(null);
    setMode('select'); setPoints([]); setVertex(null); setCoverageReviewed(false);
    history.current = []; setUndoCount(0);
  }, []);

  // Açılırsa kaydı, açılamazsa null döndürür. onOpen: önceki alana ait seçim ve simülasyon kopyası temizlensin diye
  const openRegion = useCallback(async (id = 'bartin') => {
    if (dirty) { setError('Önce değişiklikleri kaydedin veya geri alın.'); return null; }
    cancelAnalysis(); setBusy(true); setError('');
    try {
      const response = await fetch(`${backendUrl}/api/regions/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Bölge açılamadı.');
      onOpen?.(data);
      reset(); setRegion(data); setName(data.name); setActiveRegionName(data.name);
      setCoverageReviewed(data.quality.coverage_reviewed);
      showCollection(data.collection);
      const b = data.collection.meta.bounds;
      setViewState(v => ({ ...v, latitude: (b.north + b.south) / 2, longitude: (b.east + b.west) / 2, zoom: 16.5, pitch: 0, bearing: 0 }));
      return data;
    } catch (e) { setError(e.message); return null; }
    finally { setBusy(false); }
  }, [dirty, cancelAnalysis, backendUrl, reset, showCollection, setActiveRegionName, setError, setViewState, onOpen]);

  const change = useCallback(next => {
    if (!geoJson) return;
    cancelAnalysis();
    history.current = [...history.current.slice(-29), { collection: geoJson, coverageReviewed, dirty }];
    setUndoCount(history.current.length);
    setCoverageReviewed(false); setDirty(true); setError('');
    showCollection({ ...next, meta: { ...next.meta, coverage_verified: false, review_status: 'unreviewed' } });
  }, [geoJson, coverageReviewed, dirty, cancelAnalysis, showCollection, setError]);

  const undo = () => {
    const previous = history.current.pop();
    if (!previous) return;
    showCollection(previous.collection); setDirty(previous.dirty); setCoverageReviewed(previous.coverageReviewed);
    setUndoCount(history.current.length); setMode('select'); setPoints([]); setVertex(null);
  };

  const patchSelected = (properties, geometry = null) => {
    if (!selected) return;
    change({ ...geoJson, features: geoJson.features.map(f => f.id === selectedId ? {
      ...f, ...(geometry ? { geometry } : {}),
      properties: { ...f.properties, ...properties,
        ...(geometry ? { geometry_source: 'manual', osm_nodes: undefined, review_status: 'unreviewed', ai_confidence: null } : {}) },
    } : f) });
  };

  const beginDrawing = (kind, replace = false) => {
    if (!geoJson) { setError('Önce bir bölge açın veya tarayın.'); return; }
    cancelAnalysis(); setMode(`${replace ? 'replace' : 'add'}_${kind}`); setPoints([]); setCursorPoint(null); setVertex(null);
  };

  const finishDrawing = (drawn = points) => {
    const building = mode.endsWith('building');
    if (drawn.length < (building ? 3 : 2)) { setError(building ? 'Bina için en az üç köşe tıklayın ya da basılı tutup sürükleyin.' : 'Yol için haritada basılı tutup sürükleyin.'); return; }
    const pts = drawn;
    if (building && polygonIssues({ type: 'Polygon', coordinates: [[...pts, pts[0]]] }).length) { setError('Bina kenarları birbirini kesiyor. Son köşeyi silip yeniden çizin.'); return; }
    setError('');
    const geometry = { type: building ? 'Polygon' : 'LineString', coordinates: building ? [[...pts, pts[0]]] : pts };
    if (mode.startsWith('replace') && selected) patchSelected({}, geometry);
    else {
      const feature = { type: 'Feature', id: `manual_${crypto.randomUUID()}`, geometry,
        properties: { type: building ? 'building' : 'road', source: 'manual', geometry_source: 'manual',
          name: building ? 'Yeni bina' : 'Yeni yol', review_status: 'unreviewed',
          ...(building ? { height: 9, height_source: 'display_default', floors: null } : { width: 3, highway: 'residential', class: 'residential', oneway: 'no' }) } };
      change({ ...geoJson, features: [...geoJson.features, feature] }); setSelectedId(feature.id);
    }
    setMode('select'); setPoints([]); setCursorPoint(null);
  };

  // Gerçekte var olup haritada eksik kalan yolu ekler (çizim "Yol kapat / yol ekle" sekmesinde yapılır)
  const addRoad = coordinates => {
    if (!geoJson || coordinates.length < 2) return;
    change({ ...geoJson, features: [...geoJson.features, { type: 'Feature', id: `manual_${crypto.randomUUID()}`, geometry: { type: 'LineString', coordinates },
      properties: { type: 'road', source: 'manual', geometry_source: 'manual', name: 'Eklenen yol', review_status: 'unreviewed', width: 3, highway: 'residential', class: 'residential', oneway: 'no' } }] });
  };

  // Tek bina aracı: sürüklemek dikdörtgen çizer, tıklamak köşe koyar. İlk köşeye (ya da son köşeye ikinci kez)
  // tıklamak binayı kapatır. polyDrawing: tıklanmış köşe var, çizim sürüyor
  const buildingMode = mode.endsWith('_building');
  const polyDrawing = buildingMode && points.length > 0 && !drag.current;
  const nearPx = (info, p) => {
    const q = p && info.viewport?.project?.(p);
    return !!q && Math.hypot(q[0] - info.x, q[1] - info.y) <= CLOSE_PX;
  };
  const addCorner = info => {
    if (points.length >= 3 && (nearPx(info, points[0]) || nearPx(info, points.at(-1)))) { finishDrawing(points); return; }
    if (nearPx(info, points.at(-1))) return; // çift tıklama aynı yere ikinci köşe koymasın
    setPoints([...points, squareUp(points, info.coordinate.slice(0, 2))]); setCursorPoint(null);
  };

  const onMapClick = info => {
    if (buildingMode) { if (info.coordinate) addCorner(info); return; }
    if (mode === 'move_feature' && selected && info.coordinate) {
      const all = [];
      const collect = c => typeof c[0] === 'number' ? all.push(c) : c.forEach(collect);
      collect(selected.geometry.coordinates);
      const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
      const dx = info.coordinate[0] - (Math.min(...xs) + Math.max(...xs)) / 2;
      const dy = info.coordinate[1] - (Math.min(...ys) + Math.max(...ys)) / 2;
      const move = c => typeof c[0] === 'number' ? [c[0] + dx, c[1] + dy] : c.map(move);
      patchSelected({}, { ...selected.geometry, coordinates: move(selected.geometry.coordinates) });
      setMode('select'); return;
    }
    if (mode === 'move_vertex' && vertex && selected && info.coordinate) {
      const geometry = structuredClone(selected.geometry);
      let ring = geometry.coordinates;
      for (const i of vertex.slice(0, -1)) ring = ring[i];
      const index = vertex.at(-1);
      const closed = selected.properties.type === 'building';
      ring[index] = info.coordinate.slice(0, 2);
      if (closed && index === 0) ring[ring.length - 1] = ring[0];
      patchSelected({}, geometry); setVertex(null); setMode('select'); return;
    }
    if (mode.startsWith('add_') || mode.startsWith('replace_')) return; // yol sürükleyerek çizilir
    if (info.object?.insertPath || info.object?.rotate) return; // bunlar tıklanmaz, sürüklenir
    if (info.object?.vertexPath) { setVertex(info.object.vertexPath); setMode('move_vertex'); return; }
    setSelectedId(info.object?.id ?? null); setVertex(null); setMode('select');
  };

  // ── Sürükle-bırak: bina dikdörtgeni, serbest yol çizgisi, köşe ve nesne taşıma ─────────────────
  const drawing = mode.startsWith('add_') || mode.startsWith('replace_');
  const dragPan = !((drawing && !polyDrawing) || mode === 'move_feature' || hoverVertex || drag.current);
  const coordOf = info => info.coordinate?.slice(0, 2) ?? null;
  const shift = (geometry, dx, dy) => {
    const move = c => typeof c[0] === 'number' ? [c[0] + dx, c[1] + dy] : c.map(move);
    return { ...geometry, coordinates: move(geometry.coordinates) };
  };
  const removeCorner = () => {
    const next = vertex && selected && removeVertex(selected.geometry, vertex);
    if (!next) { setError('Bu köşe silinirse geriye geçerli bir biçim kalmıyor.'); return; }
    patchSelected({}, next); setVertex(null); setMode('select');
  };
  const withVertex = (geometry, path, c) => {
    const next = structuredClone(geometry);
    let ring = next.coordinates;
    for (const i of path.slice(0, -1)) ring = ring[i];
    const index = path.at(-1);
    ring[index] = c;
    if (selected?.properties.type === 'building' && index === 0) ring[ring.length - 1] = ring[0];
    return next;
  };

  // Sürükleme, imleç birkaç piksel hareket edince (eşik) algılanır; info o andaki konumdur. Başlangıç noktası fare
  // basıldığı yerdir: eşik kadar geri gidilir. Yoksa taşınan nesne imleçten ~eşik kadar geride kalır, çizilen
  // dikdörtgen/yol basılan yerden değil biraz ilerisinden başlar (kayma).
  const pressPoint = (info, event) => {
    const dx = Number(event?.deltaX) || 0, dy = Number(event?.deltaY) || 0;
    if (!dx && !dy) return { c: coordOf(info), x: info.x, y: info.y };
    const c = info.viewport?.unproject?.([info.x - dx, info.y - dy])?.slice(0, 2);
    return c?.every(Number.isFinite) ? { c, x: info.x - dx, y: info.y - dy } : { c: coordOf(info), x: info.x, y: info.y };
  };

  const onDragStart = (info, event) => {
    if (event?.rightButton || polyDrawing) return; // sağ tuş haritayı döndürür
    const { c, x, y } = pressPoint(info, event);
    if (!c) return;
    if (drawing) { drag.current = { kind: 'draw', start: c, sx: x, sy: y, path: [c], bearing: info.viewport?.bearing ?? 0 }; setPoints([c]); return; }
    if (mode === 'move_feature' && selected) { drag.current = { kind: 'move', start: c }; return; }
    const handle = isHandle(info.object) ? info.object : pressedVertex.current;
    if (mode !== 'select' || !selected || !handle) return;
    if (handle.rotate) { const pivot = pivotOf(selected.geometry); drag.current = { kind: 'rotate', pivot, from: angleAt(pivot, c) }; return; }
    // Kenar ortasından tutulursa oraya yeni köşe konur ve o köşe sürüklenir
    const vertexPath = handle.vertexPath ?? handle.insertPath;
    const base = handle.insertPath ? insertVertex(selected.geometry, vertexPath, handle.position) : selected.geometry;
    {
      // Köşe, tutulduğu noktadan taşınır: köşe merkezi ile basılan nokta arasındaki fark korunur (köşe imlece sıçramaz)
      let ring = base.coordinates;
      for (const i of vertexPath.slice(0, -1)) ring = ring[i];
      const orig = ring[vertexPath.at(-1)];
      drag.current = { kind: 'vertex', base, path: vertexPath, grab: orig ? [orig[0] - c[0], orig[1] - c[1]] : [0, 0] };
    }
  };

  const onDrag = info => {
    const d = drag.current, c = coordOf(info);
    if (!d || !c) return;
    if (d.kind === 'draw') {
      if (mode.endsWith('building')) { d.end = c; setPoints(boxRing(d.start, c, d.bearing).slice(0, -1)); return; }
      if (Math.hypot(info.x - d.sx, info.y - d.sy) < SAMPLE_PX) return; // çok sık örneklemeyi önle
      d.sx = info.x; d.sy = info.y; d.path.push(c); setPoints([...d.path]);
    } else if (d.kind === 'move') setDragPreview(shift(selected.geometry, c[0] - d.start[0], c[1] - d.start[1]));
    else if (d.kind === 'rotate') setDragPreview(rotateGeometry(selected.geometry, d.pivot, angleAt(d.pivot, c) - d.from));
    else setDragPreview(withVertex(d.base, d.path, [c[0] + d.grab[0], c[1] + d.grab[1]]));
  };

  const onDragEnd = info => {
    const d = drag.current, c = coordOf(info);
    drag.current = null; setDragPreview(null); setHoverVertex(false);
    if (!d) return;
    if (d.kind === 'draw') {
      if (mode.endsWith('building')) {
        // Tıklarken el biraz kaydıysa sürükleme değil, köşe sayılır
        if (Math.hypot(info.x - d.sx, info.y - d.sy) < CLOSE_PX) { setPoints([d.start]); return; }
        const end = c ?? d.end ?? d.start, ring = boxRing(d.start, end, d.bearing);
        if (Math.min(...boxSize(d.start, end, d.bearing)) < MIN_BUILDING_M) {
          setPoints([]); setError('Bina çok küçük; basılı tutup daha geniş sürükleyin.'); return;
        }
        finishDrawing(ring.slice(0, -1)); return;
      }
      if (c) d.path.push(c);
      const line = simplifyLine(d.path, 1.5);
      if (line.length < 2 || lineLengthM(line) < MIN_ROAD_M) { setPoints([]); setError('Yol çok kısa; basılı tutup sürükleyin.'); return; }
      finishDrawing(line); return;
    }
    if (!c || !selected) return;
    if (d.kind === 'move') { patchSelected({}, shift(selected.geometry, c[0] - d.start[0], c[1] - d.start[1])); setMode('select'); }
    else if (d.kind === 'rotate') patchSelected({}, rotateGeometry(selected.geometry, d.pivot, angleAt(d.pivot, c) - d.from));
    else patchSelected({}, withVertex(d.base, d.path, [c[0] + d.grab[0], c[1] + d.grab[1]]));
  };

  // Dokunmatik basış: köşe üstündeyse hover gibi davranır (haritayı kaydırma kapanır) ve köşe yolu saklanır;
  // sürükleme eşiği aşıldığında parmak köşeden uzaklaşmış olabileceğinden onDragStart bu yolu kullanır.
  const onMapPress = info => {
    pressedVertex.current = isHandle(info?.object) ? info.object : null;
    setHoverVertex(!!pressedVertex.current);
  };
  const onMapHover = info => {
    if (polyDrawing) setCursorPoint(info.coordinate && points.length ? (points.length >= 3 && nearPx(info, points[0]) ? points[0] : squareUp(points, info.coordinate.slice(0, 2))) : null);
    const over = isHandle(info.object);
    if (over !== hoverVertex && !drag.current) setHoverVertex(over);
  };

  const save = async () => {
    if (!geoJson || mode !== 'select') { setError('Önce çizimi tamamlayın veya iptal edin.'); return; }
    cancelAnalysis(); setBusy(true); setError('');
    try {
      const id = region?.id ?? `study_${crypto.randomUUID()}`;
      const response = await fetch(`${backendUrl}/api/regions/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: region?.revision ?? 0, name, collection: geoJson, coverage_reviewed: coverageReviewed }) });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Kayıt doğrulanamadı.');
      setRegion(data); showCollection(data.collection); setDirty(false); history.current = []; setUndoCount(0);
      // Liste özeti GET /api/regions ile aynı alanları taşımalı (ekran 01 sürüm/tarih/kalite gösterir)
      const summary = { id: data.id, name: data.name, revision: data.revision, updated_at: data.updated_at, quality: data.quality };
      setRegions(items => [...items.filter(item => item.id !== data.id), summary]);
      setActiveRegionName(data.name);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // Haritada seçilen alanı yeni bir kayıtlı çalışma alanı olarak saklar ve düzenleyicide etkin yapar.
  // Başarılıysa kaydın özetini, değilse null döndürür.
  const saveNew = async (newName, collection) => {
    const title = (newName ?? '').trim();
    if (!title) { setError('Çalışma alanına bir ad verin.'); return null; }
    if (dirty) { setError('Önce düzenleyicideki değişiklikleri kaydedin veya geri alın.'); return null; }
    cancelAnalysis(); setBusy(true); setError('');
    try {
      const id = `study_${crypto.randomUUID()}`;
      const response = await fetch(`${backendUrl}/api/regions/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: 0, name: title, collection, coverage_reviewed: false }) });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Kayıt doğrulanamadı.');
      reset(); setRegion(data); setName(data.name); setActiveRegionName(data.name);
      showCollection(data.collection);
      const summary = { id: data.id, name: data.name, revision: data.revision, updated_at: data.updated_at, quality: data.quality };
      setRegions(items => [...items.filter(item => item.id !== data.id), summary]);
      return summary;
    } catch (e) { setError(e.message); return null; }
    finally { setBusy(false); }
  };

  const focusFeature = feature => {
    const values = [];
    const collect = c => typeof c[0] === 'number' ? values.push(c) : c.forEach(collect);
    collect(feature.geometry.coordinates);
    const xs = values.map(p => p[0]), ys = values.map(p => p[1]);
    setViewState(v => ({ ...v, latitude: (Math.min(...ys) + Math.max(...ys)) / 2,
      longitude: (Math.min(...xs) + Math.max(...xs)) / 2, zoom: 19, pitch: 0, bearing: 0 }));
  };
  const nextUnreviewed = () => {
    const all = geoJson?.features ?? [], index = all.findIndex(f => f.id === selectedId);
    const feature = [...all.slice(index + 1), ...all.slice(0, index + 1)].find(f => f.properties?.review_status !== 'reviewed');
    if (feature) { setSelectedId(feature.id); focusFeature(feature); }
    else setError('Denetlenmemiş nesne kalmadı; bölgenin boş alanlarında eksik nesne olup olmadığını da kontrol edin.');
  };

  const removeSelected = () => {
    change({ ...geoJson, features: geoJson.features.filter(f => f.id !== selectedId) });
    setSelectedId(null); setMode('select'); setPoints([]);
  };

  const exportData = () => {
    if (!geoJson) return;
    const blob = new Blob([JSON.stringify({ ...geoJson, meta: { ...geoJson.meta, name, coverage_reviewed: coverageReviewed } }, null, 2)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `${region?.id ?? 'calisma-alani'}.geojson`; a.click(); URL.revokeObjectURL(url);
  };

  const restorePrevious = async () => {
    if (!region || region.revision < 2) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`${backendUrl}/api/regions/${region.id}?revision=${region.revision - 1}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Önceki sürüm açılamadı.');
      change(data.collection); setSelectedId(null);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  };

  return { region, regions, loadRegions, renameSaved, deleteSaved, name, setName: value => { setName(value); setDirty(true); }, dirty, busy, selected, selectedId,
    mode, points, vertex, undoCount, openRegion, reset, onMapClick, saveNew, addRoad, beginDrawing, finishDrawing: () => finishDrawing(),
    onDragStart, onDrag, onDragEnd, onMapHover, onMapPress, dragPan, dragPreview,
    cancelDrawing: () => { setMode('select'); setPoints([]); setVertex(null); setCursorPoint(null); },
    removeLastPoint: () => { setPoints(p => p.slice(0, -1)); setCursorPoint(null); },
    polyDrawing, cursorPoint, removeCorner,
    patchSelected, removeSelected, undo, save, replaceCollection: change, select: id => { setSelectedId(id); setMode('select'); }, nextUnreviewed, focusFeature, exportData, restorePrevious,
    beginMove: () => { cancelAnalysis(); setMode('move_feature'); setPoints([]); },
    coverageReviewed, setCoverageReviewed: value => { cancelAnalysis(); setCoverageReviewed(value); setDirty(true); } };
}
