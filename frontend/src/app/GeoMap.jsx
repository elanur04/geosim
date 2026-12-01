// Ekranlarda ortak kullanılan harita: uydu (Mapbox/Esri) ya da vektör görünüm üzerinde Deck.gl katmanları.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Map from 'react-map-gl/mapbox';
import DeckGL from '@deck.gl/react';
import { GeoJsonLayer, PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { WebMercatorViewport } from '@deck.gl/core';
import 'mapbox-gl/dist/mapbox-gl.css';
import { useWorkspace } from './WorkspaceContext';
import { congestionLayer, prepareNetwork, roadLayers, roadLevels, signalLayers, vehicleLayers, vehicleState } from './trafficLayers';
import { roadLevel } from '../simulation/roadGraph';
import { ESRI_SATELLITE_STYLE, HAS_MAPBOX, MAPBOX_TOKEN, ROAD_RGB, SOURCE_STYLES } from './constants';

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
  cursor, extraLayers = [], vehicles, network, followId = null, onFollowEnd, highlight, selectedId, pickable = true, credit = true, compass = true,
  children, className = '', style, onDragStart, onDrag, onDragEnd, dragPan = true,
}) {
  const ws = useWorkspace();
  const v = VARIANTS[variant] ?? VARIANTS.satellite;
  const b = buildings ?? ws.buildings, r = roads ?? ws.roads;
  const hostRef = useRef(null);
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
    if (fitted) setLocalView(fitted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey, size.width > 0]);

  const viewState = shared ? ws.viewState : (localView ?? ws.viewState);
  const setViewState = shared ? ws.setViewState : setLocalView;
  const satellite = variant === 'satellite';
  const traffic = variant === 'traffic';
  // Trafik görünümünde yollar asfalt genişliğinde çizilir; katmanlar yalnız yol verisi değişince yeniden kurulur
  // Alt/üst geçit: katmanlar alttan üste (yol → yoğunluk → araç) sırayla çizilir; üst yol alttaki araçları örter
  const levels = useMemo(() => (traffic && r.length ? [...new Set([0, ...roadLevels(r)])].sort((x, y) => x - y) : [0]), [traffic, r]);
  const trafficRoads = useMemo(() => (traffic && r.length ? Object.fromEntries(levels.map(l => [l, roadLayers(r, `traffic${l}`, l)])) : null), [traffic, r, levels]);
  const preparedNetwork = useMemo(() => (traffic ? prepareNetwork(network) : null), [traffic, network]);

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

  const layers = useMemo(() => {
    const out = [];
    const buildingColor = f => {
      const src = f.properties._source ?? 'osm';
      if (satellite) return { fill: [...SOURCE_STYLES[src].rgb, v.buildingAlpha], line: [...SOURCE_STYLES[src].rgb, 255] };
      if (variant === 'vector' && src !== 'osm') return src === 'ai' ? v.ai : { fill: hex('#4a4630'), line: hex('#d8b968') };
      return v.building;
    };
    if (b.length) {
      out.push(new GeoJsonLayer({
        id: `${variant}-buildings`, data: { type: 'FeatureCollection', features: b }, stroked: true, filled: true,
        getFillColor: f => buildingColor(f).fill, getLineColor: f => buildingColor(f).line,
        lineWidthMinPixels: satellite ? 1.2 : 1, pickable: pickable && interactive, autoHighlight: pickable && interactive,
        highlightColor: [255, 255, 255, 60], updateTriggers: { getFillColor: variant, getLineColor: variant },
      }));
    }
    // Araç ve yoğunluk katmanları bir kez kurulur, aşağıda kendi yolunun hemen üstüne yerleştirilir
    const vehicleByLevel = trafficRoads ? vehicleLayers(vehicles, viewState.zoom, interactive, followId, levels) : null;
    const pushTraffic = l => {
      if (preparedNetwork && vehicles && !network?.hideCongestion) out.push(...congestionLayer(preparedNetwork, vehicles, viewState.zoom, l));
      out.push(...(vehicleByLevel.get(l) ?? []));
      if (vehicles) out.push(...signalLayers(network, vehicles, viewState.zoom, l));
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
        getColor: [255, 183, 91, 70], getWidth: 16, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
      out.push(new PathLayer({ id: 'closure', data: highlight.closure, getPath: d => d.geometry.coordinates,
        getColor: [255, 183, 91, 255], getWidth: 6, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
    }
    if (highlight?.connector) {
      out.push(new PathLayer({ id: 'connector', data: [highlight.connector], getPath: d => d,
        getColor: [109, 231, 195, 255], getWidth: 5, widthUnits: 'pixels', capRounded: true }));
      out.push(new ScatterplotLayer({ id: 'connector-ends', data: highlight.connector, getPosition: d => d,
        getRadius: 6, radiusUnits: 'pixels', getFillColor: [109, 231, 195], stroked: true, getLineColor: [13, 50, 43], lineWidthMinPixels: 2 }));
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
          getColor: [255, 183, 91, 255], getWidth: 6, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
        pushTraffic(l);
      }
    } else out.push(...vehicleLayers(vehicles, viewState.zoom, interactive, followId));
    return out;
  }, [b, r, variant, v, satellite, area, draft, highlight, selectedId, extraLayers, vehicles, pickable, interactive, trafficRoads, levels, preparedNetwork, network, traffic, followId, viewState.zoom]);

  const handleHover = info => {
    onHover?.(info);
    const o = info.object;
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
    <div ref={hostRef} className={`gs-mapcanvas ${className}`} style={{ background: v.bg, ...style }}>
      {size.width > 0 && (
        <DeckGL
          viewState={viewState}
          onViewStateChange={interactive ? ({ viewState: next, interactionState }) => {
            // Haritayı elle sürüklemek takibi bırakır
            if (followId != null && interactionState?.isDragging) onFollowEnd?.('drag');
            setViewState(next);
          } : undefined}
          controller={interactive ? { doubleClickZoom: !onClick, dragRotate: !traffic, touchRotate: !traffic, dragPan } : false}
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
              mapStyle={ws.basemap === 'esri' ? ESRI_SATELLITE_STYLE : 'mapbox://styles/mapbox/satellite-v9'}
              onError={e => {
                const status = e?.error?.status;
                if (ws.basemap === 'mapbox' && [401, 403, 429].includes(status)) ws.setBasemap('esri');
              }} />
          )}
        </DeckGL>
      )}
      {satellite && !HAS_MAPBOX && <div className="gs-mapempty" style={{ zIndex: 0 }}>Mapbox anahtarı tanımlı değil (VITE_MAPBOX_TOKEN); uydu altlığı gösterilemiyor.</div>}
      {hover && <div className="gs-maptooltip" style={{ left: hover.x, top: hover.y }}>{hover.text}</div>}
      {compass && <div className="gs-mapcompass">N<br />↑</div>}
      {credit && <div className="gs-mapcredit">{satellite ? (ws.basemap === 'esri' ? 'Esri uydu' : 'Mapbox uydu') + ' · ' : ''}Bina/yol: OSM · Mapbox · YZ</div>}
      {children}
    </div>
  );
}
