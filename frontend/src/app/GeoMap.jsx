// Ekranlarda ortak kullanılan harita: uydu (Mapbox/Esri) ya da vektör görünüm üzerinde Deck.gl katmanları.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Map from 'react-map-gl/mapbox';
import DeckGL from '@deck.gl/react';
import { GeoJsonLayer, PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { WebMercatorViewport } from '@deck.gl/core';
import 'mapbox-gl/dist/mapbox-gl.css';
import { useWorkspace } from './WorkspaceContext';
import { heightInfo, congestionLayer, prepareNetwork, roadLayers, roadLevels, signalLayers, stopLineLayers, laneArrowLayers, junctionMarkerLayers, vehicleLayers, vehicleState } from './trafficLayers';
import { roadLevel } from '../simulation/roadGraph';
import { PALETTE } from './palette';
import { cutBuildingsByRoads } from './buildingCut';
import { ESRI_SATELLITE_STYLE, HAS_MAPBOX, MAPBOX_SATELLITE_STYLE, MAPBOX_TOKEN, ROAD_RGB, SOURCE_STYLES } from './constants';

const hex = (h, a = 255) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];

// Tasarım setindeki harita stilleri (style.css: .map.satellite / .vector / .traffic / .scenario)
const VARIANTS = {
  satellite: { bg: '#11212b', road: [...ROAD_RGB, 235], roadWidth: 2, buildingAlpha: 40 },
  vector: { bg: '#11212b', road: hex('#64838c'), roadWidth: 2.8, building: { fill: hex('#183c4c'), line: hex('#418099') }, ai: { fill: hex('#265e50'), line: hex('#69bc91') } },
  traffic: { bg: '#0f1d25', road: hex('#3d8d80', 200), roadWidth: 5, building: { fill: hex('#16313b'), line: hex('#28515f') } },
  scenario: { bg: '#11212b', road: hex('#69999a'), roadWidth: 3, building: { fill: hex('#183c4c'), line: hex('#418099') } },
};

function fitView(bounds, width, height, padding = 30) {
  if (!bounds || !width || !height) return null;
  try {
    const vp = new WebMercatorViewport({ width, height }).fitBounds([[bounds.west, bounds.south], [bounds.east, bounds.north]],
      { padding: Math.min(padding, width / 4, height / 4) });
    return { longitude: vp.longitude, latitude: vp.latitude, zoom: Math.min(vp.zoom, 19), pitch: 0, bearing: 0 };
  } catch { return null; }
}

export function boundsOfFeatures(features) {
  let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
  const visit = c => {
    if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); }
    else c.forEach(visit);
  };
  for (const f of features ?? []) if (f.geometry) visit(f.geometry.coordinates);
  return Number.isFinite(w) ? { west: w, east: e, south: s, north: n } : null;
}

export default function GeoMap({
  variant = 'satellite', buildings, roads, area, draft, fitBounds, interactive = true, onClick, onHover,
  cursor, extraLayers = [], overlayLayers = [], vehicles, network, followId = null, onFollowEnd, highlight, selectedId, pickable = true, credit = true, compass = true,
  view3d = false, trails = null,
  cameraCmd = null, // { id, rotate } döndür (derece) ya da { id, north: true }
  heightScale = 1, // 3B bina yüksekliği ölçeği (1 = gerçek / tahmini yükseklik)
  leftDrag = 'rotate', // 3B'de sol sürükleme: 'rotate' (Sketchfab gibi döndür/eğ) ya da 'pan' (kaydır); sağ tuş her zaman ötekini yapar
  editingJunctions = false, selectedJunctionKey = null,
  syncView = null, // { view, setView } — iki harita aynı kamerayı paylaşır (öncesi/sonrası)
  children, className = '', style, onDragStart, onDrag, onDragEnd, onPress, dragPan = true,
}) {
  const ws = useWorkspace();
  const v = VARIANTS[variant] ?? VARIANTS.satellite;
  const b = buildings ?? ws.buildings, r = roads ?? ws.roads;
  const hostRef = useRef(null);
  const deckRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [localView, setLocalView] = useState(null);
  const [hover, setHover] = useState(null);
  const shared = !fitBounds;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const boundsKey = fitBounds ? `${fitBounds.west},${fitBounds.south},${fitBounds.east},${fitBounds.north}` : '';
  useEffect(() => {
    if (!fitBounds || !size.width) return;
    const fitted = fitView(fitBounds, size.width, size.height);
    if (fitted && syncView) { if (!syncView.view) syncView.setView(fitted); } else if (fitted) setLocalView(fitted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey, size.width > 0]);

  const viewState = syncView ? (syncView.view ?? localView ?? ws.viewState) : shared ? ws.viewState : (localView ?? ws.viewState);
  const setViewState = syncView ? syncView.setView : shared ? ws.setViewState : setLocalView;
  const satellite = variant === 'satellite';
  const traffic = variant === 'traffic';
  // Trafik görünümünde yollar asfalt genişliğinde çizilir; katmanlar yalnız yol verisi değişince yeniden kurulur
  // Alt/üst geçit: katmanlar alttan üste (yol → yoğunluk → araç) sırayla çizilir; üst yol alttaki araçları örter
  const levels = useMemo(() => (traffic && r.length ? [...new Set([0, ...roadLevels(r)])].sort((x, y) => x - y) : [0]), [traffic, r]);
  const trafficRoads = useMemo(() => (traffic && r.length ? Object.fromEntries(levels.map(l => [l, roadLayers(r, `traffic${l}`, l, view3d)])) : null), [traffic, r, levels, view3d]);
  const preparedNetwork = useMemo(() => (traffic ? prepareNetwork(network) : null), [traffic, network]);

  // 3B: kamera eğilir ve hafif döner; 2B'ye dönünce tam üstten bakış
  const was3d = useRef(false);
  useEffect(() => {
    if (!view3d && !was3d.current) return; // ilk açılışta diğer ekranların kamerasına dokunma
    was3d.current = view3d;
    // 3B'de kamera yere daha yakın eğilebilir (80°): yollara yandan da bakılır
    setViewState(prev => ({ ...prev, pitch: view3d ? 45 : 0, maxPitch: view3d ? 80 : 60, bearing: view3d ? (prev.bearing || -20) : 0, transitionDuration: 700 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view3d]);

  // Döndürme düğmeleri: her yeni komut kamerayı yumuşak geçişle çevirir
  useEffect(() => {
    if (!cameraCmd) return;
    setViewState(prev => ({ ...prev, bearing: cameraCmd.north ? 0 : ((prev.bearing ?? 0) + (cameraCmd.rotate ?? 0)), transitionDuration: 450 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCmd?.id]);

  // Takip başlarken araca yakınlaş
  useEffect(() => {
    if (followId != null) setViewState(prev => ({ ...prev, zoom: Math.max(prev.zoom, 18.3) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followId]);

  // Araç takibi: her karede kamera takip edilen aracın üstüne ortalanır (yakınlaştırma kullanıcıda kalır)
  useEffect(() => {
    if (followId == null || !vehicles) return;
    const st = vehicleState(vehicles, followId);
    if (!st) { onFollowEnd?.('arrived'); return; }
    setViewState(prev => ({ ...prev, longitude: st.lon, latitude: st.lat, transitionDuration: 0 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicles, followId]);

  // Yoğunluk ve sinyal katmanları yalnız yeni simülasyon karesinde değişir (≈10/sn); araçlar arada yumuşatılıp
  // ekran hızında çizildiğinde bunlar yeniden hesaplanmasın. Yumuşatılmış kareler aynı level/signals dizisini taşır.
  const simLevel = vehicles?.level, simSignals = vehicles?.signals, hideCongestion = !!network?.hideCongestion;
  const congestionByLevel = useMemo(() => {
    if (!preparedNetwork || !vehicles || hideCongestion) return null;
    return Object.fromEntries(levels.map(l => [l, congestionLayer(preparedNetwork, vehicles, viewState.zoom, l)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preparedNetwork, simLevel, hideCongestion, levels, viewState.zoom]);

  // Bina koleksiyonu bir kez kurulur: her karede yeni nesne verilirse deck.gl bütün binaları baştan hazırlıyordu
  // 3B'de bina tabanları yol koridorunda kesilir (yalnız çizim; veri aynı kalır)
  const solidBuildings = useMemo(() => (traffic && view3d ? cutBuildingsByRoads(b, r) : b), [traffic, view3d, b, r]);
  const buildingCollection = useMemo(() => ({ type: 'FeatureCollection', features: solidBuildings }), [solidBuildings]);
  // 3B: bina tabanı merkezleri (metre) ve takip edilen aracın çevresini açma (odak kesiti, ~60 m)
  const centres = useMemo(() => {
    const out = new WeakMap();
    for (const f of solidBuildings) {
      const ring = f.geometry?.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates[0][0] : null;
      if (!ring?.length) continue;
      let sx = 0, sy = 0;
      for (const [x, y] of ring) { sx += x; sy += y; }
      out.set(f, [sx / ring.length, sy / ring.length]);
    }
    return out;
  }, [solidBuildings]);
  const focus = traffic && view3d && followId != null ? vehicleState(vehicles, followId) : null;
  const focusKey = focus ? `${Math.round(focus.lon * 5000)},${Math.round(focus.lat * 5000)}` : ''; // ~15 m adımla güncellenir
  const signalsByLevel = useMemo(() => (vehicles ? Object.fromEntries(levels.map(l => [l, signalLayers(network, vehicles, viewState.zoom, l, { selectedJunctionKey, solid: traffic && view3d })])) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [network, simSignals, levels, viewState.zoom, selectedJunctionKey, traffic, view3d]);
  const stopLinesByLevel = useMemo(() => (traffic && network ? Object.fromEntries(levels.map(l => [l, stopLineLayers(network, viewState.zoom, l)])) : null),
    [traffic, network, levels, viewState.zoom]);
  const laneArrowsByLevel = useMemo(() => (traffic && network ? Object.fromEntries(levels.map(l => [l, laneArrowLayers(network, viewState.zoom, l)])) : null),
    [traffic, network, levels, viewState.zoom]);
  const junctionMarkers = useMemo(() => (traffic && network ? junctionMarkerLayers(network, viewState.zoom, { editingJunctions, selectedJunctionKey }) : []),
    [traffic, network, viewState.zoom, editingJunctions, selectedJunctionKey]);

  const layers = useMemo(() => {
    const out = [];
    const buildingColor = f => {
      const src = f.properties._source ?? 'osm';
      if (satellite) return { fill: [...SOURCE_STYLES[src].rgb, v.buildingAlpha], line: [...SOURCE_STYLES[src].rgb, 255] };
      if (variant === 'vector' && src !== 'osm') return src === 'ai' ? v.ai : { fill: hex('#4a4630'), line: hex('#d8b968') };
      return v.building;
    };
    const solid = traffic && view3d;
    // 3B binalar opak, kenar çizgisiz: yüzler ışıkla ayrışır; renk yoldan açık, zeminden belirgin.
    // Binanın arkasında kalan yol gerçekteki gibi gizlenir, önündekiler net görünür.
    const buildings3d = b.length && solid ? new GeoJsonLayer({
      id: 'traffic-buildings-3d', data: buildingCollection, filled: true, extruded: true, wireframe: false,
      getElevation: f => {
        if (focus) { // takip edilen aracın çevresindeki binalar alçaltılır: araç ve yolu görünür kalır
          const c = centres.get(f), k = 111320 * Math.cos(focus.lat * Math.PI / 180);
          if (c && Math.hypot((c[0] - focus.lon) * k, (c[1] - focus.lat) * 111320) < 60) return 1;
        }
        return heightInfo(f.properties).h * heightScale;
      },
      // Yüksekliği bilinmeyen (tahmini) binalar daha açık ve soluk tonda, 3 kat çizilir
      getFillColor: f => (heightInfo(f.properties).known ? [92, 118, 130, 255] : [138, 152, 158, 255]),
      material: { ambient: 0.42, diffuse: 0.7, shininess: 12, specularColor: [40, 60, 66] }, pickable: false,
      updateTriggers: { getElevation: [heightScale, focusKey] },
    }) : null;
    if (buildings3d) {
      // 3B binalar önce çizilir; derinlik testi arkadaki yolu gizler, x-ray katmanları (araç silüeti, yoğunluk) üstte kalır
      out.push(buildings3d);
    } else if (b.length) {
      out.push(new GeoJsonLayer({
        id: `${variant}-buildings`, data: buildingCollection, stroked: true, filled: true,
        getFillColor: f => buildingColor(f).fill, getLineColor: f => buildingColor(f).line,
        lineWidthMinPixels: satellite ? 1.2 : 1, pickable: pickable && interactive, autoHighlight: pickable && interactive,
        highlightColor: [255, 255, 255, 60], updateTriggers: { getFillColor: variant, getLineColor: variant },
      }));
    }
    // Araç ve yoğunluk katmanları bir kez kurulur, aşağıda kendi yolunun hemen üstüne yerleştirilir
    const vehicleOpts = { solid, trails };
    const vehicleByLevel = trafficRoads ? vehicleLayers(vehicles, viewState.zoom, interactive, followId, levels, vehicleOpts) : null;
    const pushTraffic = l => {
      out.push(...(stopLinesByLevel?.[l] ?? []));
      out.push(...(laneArrowsByLevel?.[l] ?? []));
      out.push(...(congestionByLevel?.[l] ?? []));
      out.push(...(vehicleByLevel.get(l) ?? []));
      out.push(...(signalsByLevel?.[l] ?? []));
    };
    if (trafficRoads) {
      for (const l of levels.filter(x => x < 0)) { out.push(...trafficRoads[l]); pushTraffic(l); }
      out.push(...trafficRoads[0]);
    } else if (r.length) {
      out.push(new PathLayer({
        id: `${variant}-roads`, data: r, getPath: d => d.geometry.coordinates, getColor: v.road, getWidth: v.roadWidth,
        widthUnits: 'pixels', widthMinPixels: 1.5, capRounded: true, jointRounded: true,
        pickable: pickable && interactive, autoHighlight: pickable && interactive, highlightColor: [140, 240, 206, 230],
      }));
    }
    if (highlight?.closure?.length) {
      out.push(new PathLayer({ id: 'closure-glow', data: highlight.closure, getPath: d => d.geometry.coordinates,
        getColor: [...PALETTE.closure, 60], getWidth: 10, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
      out.push(new PathLayer({ id: 'closure', data: highlight.closure, getPath: d => d.geometry.coordinates,
        getColor: [...PALETTE.closure, 255], getWidth: 4.5, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
    }
    if (highlight?.connector) {
      out.push(new PathLayer({ id: 'connector', data: [highlight.connector], getPath: d => d,
        getColor: [...PALETTE.accent, 255], getWidth: 5, widthUnits: 'pixels', capRounded: true }));
      out.push(new ScatterplotLayer({ id: 'connector-ends', data: [highlight.connector[0], highlight.connector[highlight.connector.length - 1]], getPosition: d => d,
        getRadius: 6, radiusUnits: 'pixels', getFillColor: PALETTE.accent, stroked: true, getLineColor: PALETTE.ink, lineWidthMinPixels: 2 }));
    }
    if (area) {
      out.push(new PolygonLayer({ id: 'area', data: [area], getPolygon: d => d, stroked: true, filled: true,
        getFillColor: [85, 229, 187, 22], getLineColor: [120, 239, 197, 255], lineWidthUnits: 'pixels', getLineWidth: 2.5 }));
      out.push(new ScatterplotLayer({ id: 'area-handles', data: area.slice(0, -1), getPosition: d => d, getRadius: 5,
        radiusUnits: 'pixels', getFillColor: [120, 239, 197] }));
    }
    if (draft?.length) {
      out.push(new PathLayer({ id: 'draft-line', data: [draft], getPath: d => d, getColor: [120, 239, 197, 255], getWidth: 2, widthUnits: 'pixels' }));
      out.push(new ScatterplotLayer({ id: 'draft-points', data: draft, getPosition: d => d, getRadius: 5, radiusUnits: 'pixels', getFillColor: [120, 239, 197] }));
    }
    if (selectedId) {
      const sel = [...b, ...r].find(f => f.id === selectedId);
      if (sel) out.push(new GeoJsonLayer({ id: 'selected', data: { type: 'FeatureCollection', features: [sel] }, filled: true, stroked: true,
        getFillColor: [244, 205, 111, 70], getLineColor: [243, 207, 125], getLineWidth: 3, lineWidthUnits: 'pixels', pickable: false }));
    }
    out.push(...extraLayers);
    if (trafficRoads) {
      pushTraffic(0);
      for (const l of levels.filter(x => x > 0)) {
        out.push(...trafficRoads[l]);
        // Kapatılan yol köprüyse işareti köprünün üstünde de görünsün
        const closed = (highlight?.closure ?? []).filter(d => roadLevel(d.properties) === l);
        if (closed.length) out.push(new PathLayer({ id: `closure-${l}`, data: closed, getPath: d => d.geometry.coordinates,
          getColor: [...PALETTE.closure, 255], getWidth: 6, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
        pushTraffic(l);
      }
    } else out.push(...vehicleLayers(vehicles, viewState.zoom, interactive, followId, null, vehicleOpts));
    out.push(...junctionMarkers);
    out.push(...overlayLayers);
    return out;
  }, [b, r, variant, v, satellite, area, draft, highlight, selectedId, extraLayers, overlayLayers, vehicles, pickable, interactive, trafficRoads, levels, congestionByLevel, signalsByLevel, stopLinesByLevel, laneArrowsByLevel, junctionMarkers, traffic, followId, viewState.zoom, view3d, trails, buildingCollection, centres, focusKey, heightScale]);

  const handleHover = info => {
    onHover?.(info);
    const o = info.object;
    if (o?.isSignalHead) {
      const src = o.source === 'osm' ? 'OSM' : o.source === 'guess' ? 'Tahmin' : 'Elle';
      const st = o.s === 2 ? 'Yeşil' : o.s === 1 ? 'Sarı' : 'Kırmızı';
      setHover({ x: info.x, y: info.y, text: `Trafik ışığı (${src}) · ${st} · Tıkla: incele / düzenle` });
      return;
    }
    if (o?.isJunctionMarker) {
      const j = o.junction;
      const lbl = j.type === 'signal' ? 'Sinyalli kavşak' : j.type === 'priority' ? 'Ana-tali kavşak' : 'Eşit kavşak';
      setHover({ x: info.x, y: info.y, text: `${lbl} · Tıkla: ${j.type === 'signal' ? 'incele / ışığı kaldır' : 'trafik ışığı ekle'}` });
      return;
    }
    if (o && o.v != null && !o.properties) {
      setHover({ x: info.x, y: info.y, text: `Araç · ${Math.round(o.v * 3.6)} km/sa${o.v < 0.5 ? ' · duruyor' : ''}` });
      return;
    }
    if (!o?.properties) { setHover(null); return; }
    const p = o.properties;
    const text = p.type === 'building' || p._source
      ? `Bina #${(p._idx ?? 0) + 1} · ${SOURCE_STYLES[p._source ?? 'osm'].label}${p.floors ? ` · ${p.floors} kat` : ''}`
      : `Yol · ${p.name || 'isimsiz'} (${p.highway || p.class || 'yol'})`;
    setHover({ x: info.x, y: info.y, text });
  };

  return (
    <div ref={hostRef} className={`gs-mapcanvas ${className}`} style={{ background: v.bg, ...style }}
      onPointerDownCapture={onPress && interactive ? ev => {
        // Dokunmatik/kalemde hover yoktur: parmak değdiği anda köşe var mı bakılır ki sürükleme haritayı kaydırmasın.
        // Parmak ucu geniş olduğundan seçim yarıçapı fare için kullanılandan büyüktür.
        if (ev.pointerType === 'mouse') return;
        const box = hostRef.current.getBoundingClientRect();
        const x = ev.clientX - box.left, y = ev.clientY - box.top;
        const info = deckRef.current?.deck?.pickObject({ x, y, radius: 18 });
        onPress({ ...info, x, y });
      } : undefined}
      onPointerUpCapture={onPress && interactive ? () => onPress(null) : undefined}
      onPointerCancelCapture={onPress && interactive ? () => onPress(null) : undefined}>
      {size.width > 0 && (
        <DeckGL
          ref={deckRef}
          viewState={viewState}
          onViewStateChange={interactive ? ({ viewState: next, interactionState }) => {
            // Haritayı elle sürüklemek takibi bırakır
            // Haritayı kaydırmak takibi bırakır; döndürmek ve yakınlaşmak bırakmaz (araç etrafında dönülebilir)
            if (followId != null && interactionState?.isPanning) onFollowEnd?.('drag');
            setViewState(next);
          } : undefined}
          // 2B: sol sürükle kaydırır, sağ sürükle ya da Ctrl döndürür (eğim kilitli). 3B: sol sürükleme leftDrag'e göre
          // döndürür/eğer (Sketchfab gibi) ya da kaydırır; sağ tuş ya da Ctrl öteki işi yapar (eğim en çok 80°).
          // Tekerlek imlecin olduğu yere yakınlaşır, bırakınca kısa süzülme olur.
          controller={interactive ? { doubleClickZoom: !onClick, dragRotate: true, touchRotate: true, dragPan,
            ...(traffic ? (view3d ? { dragMode: leftDrag, inertia: 300, maxPitch: 80 } : { inertia: 300, maxPitch: 0, minPitch: 0 }) : {}) } : false}
          layers={layers}
          onClick={onClick}
          onDragStart={onDragStart}
          onDrag={onDrag}
          onDragEnd={onDragEnd}
          onHover={interactive ? handleHover : undefined}
          getCursor={({ isDragging, isHovering }) => cursor ?? (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab')}
        >
          {satellite && HAS_MAPBOX && (
            <Map mapboxAccessToken={MAPBOX_TOKEN} reuseMaps
              mapStyle={ws.basemap === 'esri' ? ESRI_SATELLITE_STYLE : MAPBOX_SATELLITE_STYLE}
              onError={e => {
                const status = e?.error?.status;
                if (ws.basemap === 'mapbox' && [401, 403, 429].includes(status)) ws.setBasemap('esri');
              }} />
          )}
        </DeckGL>
      )}
      {satellite && !HAS_MAPBOX && <div className="gs-mapempty" style={{ zIndex: 0 }}>Mapbox anahtarı tanımlı değil (VITE_MAPBOX_TOKEN); uydu altlığı gösterilemiyor.</div>}
      {satellite && HAS_MAPBOX && ws.basemap === 'esri' && (
        <div className="gs-basemapwarn" role="status">
          Mapbox uydu görüntüsü şu an alınamıyor (istek sınırı). Yedek uydu (Esri) gösteriliyor; bina çizgileri bu görüntüyle birkaç metre kayık durabilir.
          <button type="button" onClick={() => ws.setBasemap('mapbox')}>Mapbox'u yeniden dene</button>
        </div>
      )}
      {hover && <div className="gs-maptooltip" style={{ left: hover.x, top: hover.y }}>{hover.text}</div>}
      {compass && <div className="gs-mapcompass" style={viewState.bearing ? { transform: `rotate(${-viewState.bearing}deg)` } : undefined}>N<br />↑</div>}
      {credit && <div className="gs-mapcredit">{satellite ? (ws.basemap === 'esri' ? 'Esri uydu' : 'Mapbox uydu') + ' · ' : ''}Bina/yol: OSM · Mapbox · YZ</div>}
      {children}
    </div>
  );
}
