// Ekranlarda ortak kullanılan harita: uydu (Mapbox/Esri) ya da vektör görünüm üzerinde Deck.gl katmanları.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
// Altlık MapLibre ile çizilir: Mapbox GL, anahtar reddedilince yedek karolar dahil bütün haritayı siliyor
import Map from 'react-map-gl/maplibre';
import DeckGL from '@deck.gl/react';
import { GeoJsonLayer, PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM, WebMercatorViewport } from '@deck.gl/core';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useWorkspace } from './WorkspaceContext';
import { heightInfo, congestionLayer, prepareNetwork, roadLayers, roadLevels, signalLayers, stopLineLayers, laneArrowLayers, junctionMarkerLayers, vehicleLayers, vehicleState } from './trafficLayers';
import { roadLevel } from '../simulation/roadGraph';
import { PALETTE } from './palette';
import { cutBuildingsByRoads } from './buildingCut';
import { CITY_TILE_M, cityParts, cityTileMesh, cityTiles } from './cityMesh';
import { CITY_MATERIAL, CityLayer, createSunEffect } from './meshLayers';
import { closureObjects3d, closurePaint3d, newRoadFeatures, newRoadLayers3d } from './roadworks3d';
import { litColor, sceneLight } from './daylight';
import { placeScenery, sceneryGround, sceneryObjects } from './scenery3d';
import { useScenery } from './useScenery';
import { PROTOCOL, createTileLoader, nextMidnight, tilesLeft } from './mapboxTiles';
import { TTL_MS } from './basemapMemory';
import { ESRI_SATELLITE_STYLE, HAS_MAPBOX, MAPBOX_SATELLITE_STYLE, MAPBOX_TOKEN, ROAD_RGB, SOURCE_STYLES, roadClassLabel } from './constants';

const WHEEL = { speed: 0.015, smooth: true }; // fare tekerleği: varsayılandan biraz hızlı ve süzülerek
const NO_LAYERS = []; // sabit: varsayılan her çizimde yeni dizi olursa katmanlar boşuna yeniden kurulur

// Mapbox karoları önbellekli ve tavanlı yükleyiciden geçer; harita, yükleyici kaydedildikten sonra kurulur
const MAP_LIB = typeof window === 'undefined' ? undefined : import('maplibre-gl').then(m => {
  const lib = 'Map' in m ? m : m.default;
  lib.addProtocol(PROTOCOL, createTileLoader({ token: MAPBOX_TOKEN }));
  return lib;
});

const NO_EFFECTS = [];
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
  cursor, extraLayers = NO_LAYERS, overlayLayers = NO_LAYERS, vehicles, network, followId = null, onFollowEnd, highlight, selectedId, pickable = true, credit = true, compass = true,
  view3d = false, trails = null,
  lightMode = 'auto', lightHour = null, // 3B ışık: LIGHT_MODES (daylight.js) ve 'auto' için günün saati
  carColors = 'speed', // araç rengi: 'speed' (hız sınıfı) ya da 'real' (boya rengi)
  photoGround = false, // 3B'de zemin olarak uydu görüntüsü
  captureRef = null, // verilirse captureRef.current() haritanın o anki görüntüsünü tuval olarak döndürür (ekran görüntüsü)
  cameraCmd = null, // { id, rotate } döndür (derece), { id, north: true }, { id, fit: true } alana sığdır ya da { id, bounds } o kutuya uç
  heightScale = 1, // 3B bina yüksekliği ölçeği (1 = gerçek / tahmini yükseklik)
  editingJunctions = false, selectedJunctionKey = null,
  refitKey = null, // değişince harita sınırlara yeniden sığdırılır (ör. tam ekrana geçince)
  syncView = null, // { view, setView } — iki harita aynı kamerayı paylaşır (öncesi/sonrası)
  children, className = '', style, onDragStart, onDrag, onDragEnd, onPress, dragPan = true,
}) {
  const ws = useWorkspace();
  const v = VARIANTS[variant] ?? VARIANTS.satellite;
  const b = buildings ?? ws.buildings, r = roads ?? ws.roads;
  const hostRef = useRef(null);
  const deckRef = useRef(null);
  const mapRef = useRef(null), skyRef = useRef('#0b1220'), groundFilterRef = useRef('none');
  // Ekran görüntüsü: çizim tamponu kalıcı tutulmaz (performans); bunun yerine aynı adımda zorunlu çizim + kopya alınır
  useEffect(() => {
    if (!captureRef) return undefined;
    captureRef.current = () => {
      const deck = deckRef.current?.deck, src = deck?.getCanvas?.();
      if (!deck || !src) return null;
      deck.redraw('ekran görüntüsü');
      const out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      const ctx = out.getContext('2d');
      ctx.fillStyle = skyRef.current; ctx.fillRect(0, 0, out.width, out.height);
      // Uydu zemini ayrı tuvaldedir; ekrandaki gece karartması (CSS süzgeci) görüntüye de uygulanır
      const base = mapRef.current?.getMap?.();
      if (base) { base.redraw(); ctx.filter = groundFilterRef.current; ctx.drawImage(base.getCanvas(), 0, 0, out.width, out.height); ctx.filter = 'none'; }
      ctx.drawImage(src, 0, 0);
      return out;
    };
    return () => { captureRef.current = null; };
  }, [captureRef]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [localView, setLocalView] = useState(null);
  const [hover, setHover] = useState(null);
  // Yedek uydu notu: kapatılınca bu sekmede bir daha açılmaz
  const [esriNote, setEsriNote] = useState(() => { try { return sessionStorage.getItem('geosim.esriNote') !== '1'; } catch { return true; } });
  const shared = !fitBounds;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Harita kutusu büyüyüp küçülünce (tam ekran, yan yana) uydu zemini de yeniden ölçülür
  useEffect(() => { mapRef.current?.getMap?.()?.resize(); }, [size.width, size.height]);

  // Zemin haritası kutu ölçülmeden kurulduysa tuvali 300 × 150 kalır; hazır olunca gerçek boyuta getirilir
  const fitGround = e => {
    const map = e.target, box = map.getContainer?.(), c = map.getCanvas?.();
    if (box?.clientWidth && c && (Math.abs(c.clientWidth - box.clientWidth) > 1 || Math.abs(c.clientHeight - box.clientHeight) > 1)) map.resize();
  };

  // Mapbox anahtarı yoksa ya da reddediliyorsa Esri karoları kullanılır
  const onEsri = !HAS_MAPBOX || ws.basemap === 'esri';
  const groundStyle = onEsri ? ESRI_SATELLITE_STYLE : MAPBOX_SATELLITE_STYLE;
  const dayUsedUp = tilesLeft() === 0;
  const onGroundError = e => {
    if (onEsri || ![401, 402, 403, 429].includes(e?.error?.status)) return;
    // Günlük pay bittiyse Esri gece yarısına kadar, Mapbox reddettiyse bir gün kullanılır
    ws.setBasemap('esri', tilesLeft() === 0 ? nextMidnight(Date.now()) - TTL_MS : undefined);
  };

  const boundsKey = fitBounds ? `${fitBounds.west},${fitBounds.south},${fitBounds.east},${fitBounds.north}` : '';
  useEffect(() => {
    if (!fitBounds || !size.width) return;
    const fitted = fitView(fitBounds, size.width, size.height);
    // 3B açıkken ilk sığdırma da eğik kamerayla yapılır; yoksa kamera düz kalır
    const start = fitted && view3d ? { ...fitted, pitch: 45, maxPitch: 80, bearing: fitted.bearing || -20 } : fitted;
    if (fitted && syncView) { if (!syncView.view) syncView.setView(start); } else if (fitted) setLocalView(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey, size.width > 0]);

  // refitKey değişince kutu yeni boyutuna geçer; boyut ölçülünce harita yeniden sığdırılır
  const refitPending = useRef(false);
  useEffect(() => { if (refitKey !== null) refitPending.current = true; }, [refitKey]);
  useEffect(() => {
    if (!refitPending.current || !fitBounds || !size.width) return;
    refitPending.current = false;
    const fitted = fitView(fitBounds, size.width, size.height);
    if (!fitted) return;
    const next = view3d ? { ...fitted, pitch: 45, maxPitch: 80, bearing: -20 } : fitted;
    if (syncView) syncView.setView(next); else setLocalView(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height]);

  const baseView = syncView ? (syncView.view ?? localView ?? ws.viewState) : shared ? ws.viewState : (localView ?? ws.viewState);
  // Araç takibi: kamera merkezi her çizimde aracın konumundan türetilir (ayrı state yazımı kare başına ikinci bir çizim
  // başlatıyor, yük altında React'in iç içe güncelleme sınırına takılıyordu). Araç ağdan çıkarsa son konumda kalınır.
  const followed = followId != null && vehicles ? vehicleState(vehicles, followId) : null;
  const followPos = useRef(null);
  if (followId == null) followPos.current = null;
  else if (followed) followPos.current = { longitude: followed.lon, latitude: followed.lat };
  const viewState = followPos.current ? { ...baseView, ...followPos.current, transitionDuration: 0 } : baseView;
  const setViewState = syncView ? syncView.setView : shared ? ws.setViewState : setLocalView;
  const satellite = variant === 'satellite';
  const traffic = variant === 'traffic';
  const scene3d = traffic && view3d;
  // 3B ışık ve gölge. Etki trafik görünümünde baştan kurulur; sonradan eklenirse bütün gölgelendiriciler yeniden derlenir
  const light = useMemo(() => (scene3d ? sceneLight(lightMode, lightHour) : null), [scene3d, lightMode, lightHour]);
  const effects = useMemo(() => (traffic ? [createSunEffect(light ?? { ...sceneLight('day'), shadowAlpha: 0 })] : NO_EFFECTS), [traffic, light]);
  const photo = scene3d && photoGround;
  const sky = light ? `rgb(${light.sky.join(',')})` : v.bg;
  // Uydu görüntüsü koyu ve yeşile çalar: gündüz açılıp yumuşatılır (binalar ve yollarla aynı parlaklıkta dursun), gece kararır
  const nf = light ? light.night : 0;
  const groundFilter = light ? `brightness(${(1.32 - 0.82 * nf).toFixed(2)}) contrast(${(0.82 + 0.1 * nf).toFixed(2)}) saturate(${(0.86 - 0.3 * nf).toFixed(2)})` : 'none';
  skyRef.current = light ? sky : '#0b1220'; groundFilterRef.current = groundFilter;
  // Trafik görünümünde yollar asfalt genişliğinde çizilir; katmanlar yalnız yol verisi değişince yeniden kurulur
  // Alt/üst geçit: katmanlar alttan üste (yol → yoğunluk → araç) sırayla çizilir; üst yol alttaki araçları örter
  const levels = useMemo(() => (traffic && r.length ? [...new Set([0, ...roadLevels(r)])].sort((x, y) => x - y) : [0]), [traffic, r]);
  const trafficRoads = useMemo(() => (traffic && r.length ? Object.fromEntries(levels.map(l => [l, roadLayers(r, `traffic${l}`, l, view3d, light)])) : null), [traffic, r, levels, view3d, light]);
  const preparedNetwork = useMemo(() => (traffic ? prepareNetwork(network) : null), [traffic, network]);

  // 3B: kamera eğilir ve hafif döner; 2B'ye dönünce tam üstten bakış
  const was3d = useRef(false);
  useEffect(() => {
    if (!view3d && !was3d.current) return; // ilk açılışta diğer ekranların kamerasına dokunma
    was3d.current = view3d;
    // 3B'de kamera yere daha yakın eğilebilir (80°): yollara yandan da bakılır
    // Kamera henüz kurulmadıysa (ilk sığdırma sürüyor) dokunma; sığdırma 3B'yi kendisi uygular
    setViewState(prev => (prev ? { ...prev, pitch: view3d ? 45 : 0, maxPitch: view3d ? 80 : 60, bearing: view3d ? (prev.bearing || -20) : 0, transitionDuration: 700 } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view3d]);

  // Döndürme düğmeleri: her yeni komut kamerayı yumuşak geçişle çevirir
  useEffect(() => {
    if (!cameraCmd) return;
    if (cameraCmd.fit || cameraCmd.bounds) {
      // Alana sığdır ya da verilen kutuya (ör. sıkışan yol) uç; bakış açısı ve eğim korunur
      const fitted = fitView(cameraCmd.bounds ?? fitBounds, size.width, size.height, cameraCmd.bounds ? 90 : 30);
      if (fitted) setViewState(prev => ({ ...prev, longitude: fitted.longitude, latitude: fitted.latitude,
        zoom: cameraCmd.bounds ? Math.min(fitted.zoom, 18) : fitted.zoom, transitionDuration: 600 }));
      return;
    }
    setViewState(prev => (prev ? { ...prev, bearing: cameraCmd.north ? 0 : ((prev.bearing ?? 0) + (cameraCmd.rotate ?? 0)), transitionDuration: 450 } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCmd?.id]);

  // Takip başlarken araca yakınlaş
  useEffect(() => {
    if (followId != null) setViewState(prev => (prev ? { ...prev, zoom: Math.max(prev.zoom, 18.3) } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followId]);

  // Araç varınca takip biter
  const followLost = followId != null && !!vehicles && !followed;
  useEffect(() => {
    if (followLost) onFollowEnd?.('arrived');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followLost]);
  // Takip bırakılınca kamera aracın son konumunda kalsın (çizimden önce yazılır, harita geri sıçramaz)
  const lastFollow = useRef(null);
  if (followPos.current) lastFollow.current = followPos.current;
  useLayoutEffect(() => {
    if (followId == null) return undefined;
    lastFollow.current = followPos.current;
    return () => { const last = lastFollow.current; if (last) setViewState(prev => (prev ? { ...prev, ...last, transitionDuration: 0 } : prev)); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followId]);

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
  // 3B şehir: bina ağları (cityMesh) 250 m'lik karolara bölünür; takipte yalnız değişen karo yeniden kurulur
  const roadBounds = useMemo(() => (scene3d ? boundsOfFeatures(r) : null), [scene3d, r]);
  const cityOrigin = useMemo(() => (roadBounds ? [(roadBounds.west + roadBounds.east) / 2, (roadBounds.south + roadBounds.north) / 2] : null), [roadBounds]);
  // Ağaç, yaya geçidi ve sokak lambası (scenery3d); sunucu vermezse sahne bunlarsız çizilir
  const connectors = highlight?.connectors?.length ? highlight.connectors : null; // yeni yolun üstüne ağaç yerleştirilmez
  const scenery = useScenery(roadBounds);
  const placed = useMemo(() => (scenery && cityOrigin ? placeScenery(scenery, { roads: connectors ? [...r, ...connectors.flatMap(newRoadFeatures)] : r, buildings: solidBuildings, origin: cityOrigin }) : null), [scenery, cityOrigin, r, solidBuildings, connectors]);
  const city = useMemo(() => (cityOrigin && solidBuildings.length
    ? cityTiles(cityParts(solidBuildings, cityOrigin, f => heightInfo(f.properties).h * heightScale, heightScale), CITY_TILE_M) : null), [cityOrigin, solidBuildings, heightScale]);
  // Zemin: yol ağının kapladığı alan (+40 m), boş kalan yerler zemin rengiyle dolar
  const ground = useMemo(() => {
    if (!traffic || !view3d || !r.length) return null;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const f of r) for (const [x, y] of f.geometry?.coordinates ?? []) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    if (!Number.isFinite(w)) return null;
    const dy = 40 / 111320, dx = dy / Math.cos(((s + n) / 2) * Math.PI / 180);
    // Yolların 0,3 m altında: aynı düzlemde çizilince titreşmesin
    return [[w - dx, s - dy, -0.3], [e + dx, s - dy, -0.3], [e + dx, n + dy, -0.3], [w - dx, n + dy, -0.3], [w - dx, s - dy, -0.3]];
  }, [traffic, view3d, r]);
  // Takip edilen aracın 60 m çevresindeki binalar alçaltılır (araç ve yolu görünür kalsın); odak ~15 m adımla güncellenir
  const focusLon = scene3d && followed ? Math.round(followed.lon * 5000) / 5000 : null, focusLat = scene3d && followed ? Math.round(followed.lat * 5000) / 5000 : null;
  const cityLayers = useMemo(() => {
    if (!city) return [];
    const k = 6371008.8 * Math.PI / 180, focus = focusLon == null ? null : [(focusLon - cityOrigin[0]) * k * Math.cos(cityOrigin[1] * Math.PI / 180), (focusLat - cityOrigin[1]) * k];
    // Yanan pencere payı saate göre: akşam çok, gece yarısından sonra az
    const share = light.hour >= 23 || light.hour < 6 ? 0.14 : 0.46;
    return city.map(tile => new CityLayer({
      id: `city-${tile.key}`, data: [0], mesh: cityTileMesh(tile, focus), coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [...cityOrigin, 0],
      getPosition: [0, 0, 0], getColor: [255, 255, 255], getFlags: [light.night, share, 0, 0], material: CITY_MATERIAL, pickable: false,
    }));
  }, [city, cityOrigin, focusLon, focusLat, light]);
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
    const solid = scene3d;
    // 3B binalar opaktır: arkalarında kalan yol gerçekteki gibi gizlenir, önündekiler net görünür
    if (solid) {
      // Uydu zemininde de çok ince bir örtü çizilir: bina gölgeleri onun üstüne düşer
      if (ground) out.push(new PolygonLayer({ id: 'traffic-ground', data: [ground], getPolygon: d => d, filled: true, stroked: false, shadowEnabled: false,
        getFillColor: photo ? [0, 0, 0, 3] : litColor([122, 130, 108], light), pickable: false, updateTriggers: { getFillColor: [photo, light] } }));
      out.push(...sceneryGround(placed, light, photo), ...cityLayers);
    } else if (b.length) {
      out.push(new GeoJsonLayer({
        id: `${variant}-buildings`, data: buildingCollection, stroked: true, filled: true,
        getFillColor: f => buildingColor(f).fill, getLineColor: f => buildingColor(f).line,
        lineWidthMinPixels: satellite ? 1.2 : 1, pickable: pickable && interactive, autoHighlight: pickable && interactive,
        highlightColor: [255, 255, 255, 60], updateTriggers: { getFillColor: variant, getLineColor: variant },
      }));
    }
    // Araç ve yoğunluk katmanları bir kez kurulur, aşağıda kendi yolunun hemen üstüne yerleştirilir
    const vehicleOpts = { trails, colorMode: carColors, night: light?.night ?? 0 };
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
    if (solid) {
      const closedGround = (highlight?.closure ?? []).filter(d => roadLevel(d.properties) <= 0);
      if (closedGround.length) out.push(closurePaint3d(closedGround, light));
      if (highlight?.connectors?.length) out.push(...newRoadLayers3d(highlight.connectors, light));
    } else if (highlight?.closure?.length) {
      out.push(new PathLayer({ id: 'closure-glow', data: highlight.closure, getPath: d => d.geometry.coordinates,
        getColor: [...PALETTE.closure, 60], getWidth: 10, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
      out.push(new PathLayer({ id: 'closure', data: highlight.closure, getPath: d => d.geometry.coordinates,
        getColor: [...PALETTE.closure, 255], getWidth: 4.5, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
    }
    if (highlight?.connectors?.length && !solid) {
      out.push(new PathLayer({ id: 'connector', data: highlight.connectors, getPath: d => d,
        getColor: [...PALETTE.newRoad, 255], getWidth: 6, widthUnits: 'pixels', capRounded: true }));
      out.push(new ScatterplotLayer({ id: 'connector-ends', data: highlight.connectors.flatMap(c => [c[0], c[c.length - 1]]), getPosition: d => d,
        getRadius: 6, radiusUnits: 'pixels', getFillColor: PALETTE.newRoad, stroked: true, getLineColor: [255, 255, 255], lineWidthMinPixels: 2 }));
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
        if (closed.length && solid) out.push(closurePaint3d(closed, light, `closed-paint-${l}`));
        else if (closed.length) out.push(new PathLayer({ id: `closure-${l}`, data: closed, getPath: d => d.geometry.coordinates,
          getColor: [...PALETTE.closure, 255], getWidth: 6, widthUnits: 'pixels', capRounded: true, jointRounded: true }));
        pushTraffic(l);
      }
    } else out.push(...vehicleLayers(vehicles, viewState.zoom, interactive, followId, null, vehicleOpts));
    if (solid && placed) out.push(...sceneryObjects(placed, cityOrigin, light));
    // Kapatılan yol: bariyer ve dubalar (3B)
    if (solid && highlight?.closure?.length) out.push(...closureObjects3d(highlight.closure, light));
    out.push(...junctionMarkers);
    out.push(...overlayLayers);
    return out;
  }, [b, r, variant, v, satellite, area, draft, highlight, selectedId, extraLayers, overlayLayers, vehicles, pickable, interactive, trafficRoads, levels, congestionByLevel, signalsByLevel, stopLinesByLevel, laneArrowsByLevel, junctionMarkers, followId, viewState.zoom, scene3d, trails, buildingCollection, cityLayers, ground, light, photo, carColors, placed, cityOrigin]);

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
      : `Yol · ${p.name || 'isimsiz'} (${roadClassLabel(p.highway || p.class)})`;
    setHover({ x: info.x, y: info.y, text });
  };

  return (
    <div ref={hostRef} className={`gs-mapcanvas ${className}`} style={{ background: light && !photo ? `linear-gradient(${sky}, ${sky})` : v.bg, '--gs-ground-filter': groundFilter, ...style }}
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
            // Haritayı elle kaydırmak takibi bırakır; döndürmek ve yakınlaşmak bırakmaz (tekerlek de isPanning bildirir)
            if (followId != null && interactionState?.isPanning && interactionState.isDragging) onFollowEnd?.('drag');
            setViewState(next);
          } : undefined}
          // Bütün ekranlarda aynı: sol sürükle kaydırır, sağ sürükle (ya da Ctrl) döndürür; 3B'de eğer de (en çok 80°), 2B'de
          // eğim kilitli. Tekerlek imlecin olduğu yere yumuşakça yakınlaşır / uzaklaşır.
          controller={interactive ? { doubleClickZoom: !onClick, dragRotate: true, touchRotate: true, dragPan, dragMode: 'pan', scrollZoom: WHEEL,
            ...(traffic ? { inertia: 300 } : {}), ...(view3d ? { maxPitch: 80 } : { maxPitch: 0, minPitch: 0 }) } : false}
          layers={layers}
          effects={effects}
          onClick={onClick}
          onDragStart={onDragStart}
          onDrag={onDrag}
          onDragEnd={onDragEnd}
          onHover={interactive ? handleHover : undefined}
          getCursor={({ isDragging, isHovering }) => cursor ?? (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab')}
        >
          {satellite && <Map mapLib={MAP_LIB} reuseMaps attributionControl={credit ? false : { compact: true }} mapStyle={groundStyle} onError={onGroundError} />}
          {photo && (
            <Map mapLib={MAP_LIB} ref={mapRef} attributionControl={credit ? false : { compact: true }} onStyleData={fitGround} onLoad={fitGround} maxPitch={85} canvasContextAttributes={{ preserveDrawingBuffer: true }} style={{ position: 'absolute', width: '100%', height: '100%' }}
              mapStyle={groundStyle} onError={onGroundError} />
          )}
        </DeckGL>
      )}
      {(satellite || photo) && HAS_MAPBOX && ws.basemap === 'esri' && esriNote && (
        <div className="gs-basemapwarn" role="status">
          {dayUsedUp ? 'Bugünkü Mapbox payı doldu, yarına kadar Esri uydu görüntüsü açık' : 'Yedek uydu görüntüsü (Esri) açık'}; bina çizgileri birkaç metre kayık durabilir.
          {!dayUsedUp && <button type="button" onClick={() => ws.setBasemap('mapbox')}>Mapbox'u yeniden dene</button>}
          <button type="button" onClick={() => { try { sessionStorage.setItem('geosim.esriNote', '1'); } catch { /* depolama kapalı */ } setEsriNote(false); }}>Kapat</button>
        </div>
      )}
      {hover && <div className="gs-maptooltip" style={{ left: hover.x, top: hover.y }}>{hover.text}</div>}
      {/* Pusula: harita döndürülünce düğmeye dönüşür, tıklayınca kuzey yukarı gelir. compass="rotated": yalnız döndürülünce görünür */}
      {compass && (viewState.bearing && interactive
        ? <button type="button" className={`gs-mapcompass on ${compass === 'rotated' ? 'low' : ''}`} title="Kuzeye çevir" aria-label="Kuzeye çevir" style={{ transform: `rotate(${-viewState.bearing}deg)` }}
            onClick={() => setViewState(prev => ({ ...prev, bearing: 0, transitionDuration: 450 }))}>N<br />↑</button>
        : compass !== 'rotated' && <div className="gs-mapcompass" style={viewState.bearing ? { transform: `rotate(${-viewState.bearing}deg)` } : undefined}>N<br />↑</div>)}
      {credit && <div className="gs-mapcredit">{satellite || photo ? (onEsri ? 'Uydu © Esri, Maxar' : 'Uydu © Mapbox, Maxar') + ' · ' : ''}Bina/yol: OSM · Mapbox · YZ</div>}
      {children}
    </div>
  );
}
