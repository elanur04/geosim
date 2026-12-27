// Uygulamanın paylaşılan durumu: analiz, arama, düzenleyici, alan seçimi, simülasyona aktarım,
// canlı simülasyon ve deney koşuları. Ekranlar bu durumu WorkspaceContext üzerinden okur.
import { readBasemap, storeBasemap } from './basemapMemory';
import { applyProfile } from '../simulation/profiles';
import { GRAPH_DEFAULTS } from '../simulation/simController';
import { DEFAULT_EXTERNAL_SHARE } from '../simulation/demand';
import { SEEDS } from '../simulation/rng';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlyToInterpolator } from '@deck.gl/core';
import useRegionWorkspace from '../components/map/useRegionWorkspace';
import useTrafficSimulation from '../simulation/useTrafficSimulation';
import useImpactStudy from './useImpactStudy';
import useExperiments from './useExperiments';
import { buildExperiment } from './experiments';
import { SCREEN_COUNT } from './screens';
import useExperimentBatch from '../simulation/useExperimentBatch';
import {
  BACKEND_URL, INITIAL_VIEW, MAPBOX_TOKEN, HAS_MAPBOX, MODEL_PROVIDER, MODEL_CONFIDENCE, STUDY_DENSITIES,
  buildingSource, originalOsmBuildings, withoutAiBuildings, formatApiDetail, friendlyError, getViewportBoundingBox, areaPlaceName,
} from './constants';
import { connectedAreaRoads } from './areaNetwork';
import { clipCollectionToArea, polygonIssues, rectangleRing, ringBounds, squareRingKm } from './geometry';
import { loadArchivedRun } from './archiveLoad';
import { placeNameAt } from './places';
import { FIRST_WORKSPACE, loadLastWorkspace, saveLastWorkspace } from './lastWorkspace';

export const FROZEN_MODEL_KEY = 'geosim.frozenModel';

export function readFrozenModel() {
  try {
    const raw = JSON.parse(localStorage.getItem(FROZEN_MODEL_KEY));
    if (raw && typeof raw.provider === 'string' && Number.isFinite(Number(raw.threshold))) {
      return { ...raw, threshold: Number(raw.threshold) };
    }
  } catch { /* depolama kapalı veya bozuk */ }
  return null;
}

const splitMulti = features => features.flatMap(f => (f.geometry?.type === 'MultiLineString'
  ? f.geometry.coordinates.map((coordinates, i) => ({ ...f, id: `${f.id}#${i}`, geometry: { type: 'LineString', coordinates } }))
  : [f]));

export default function useGeoWorkspace() {
  // Etkin ekran adres çubuğunda (#/07) tutulur; geri/ileri tuşları ekranlar arasında gezinir
  const hashScreen = () => {
    const n = Number(window.location.hash.replace(/^#\/?/, ''));
    return Number.isInteger(n) && n >= 1 && n <= SCREEN_COUNT ? n : 1;
  };
  const [screen, setScreenState] = useState(hashScreen);
  const navGuardRef = useRef(null);
  const setNavigationGuard = useCallback(fn => { navGuardRef.current = fn; }, []);
  const setScreen = useCallback(n => {
    if (n !== screen && navGuardRef.current && !navGuardRef.current(n)) return;
    setScreenState(n);
    const hash = `#/${String(n).padStart(2, '0')}`;
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  }, [screen]);
  useEffect(() => {
    const onPop = () => setScreenState(hashScreen());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [viewState, setViewState] = useState(INITIAL_VIEW);
  // Mapbox reddettiyse sayfa her açılışta yeniden denemesin
  const [basemap, setBasemapState] = useState(readBasemap);
  const setBasemap = useCallback((next, at) => { storeBasemap(next, undefined, at); setBasemapState(next); }, []);
  const [geoJson, setGeoJson] = useState(null);
  const [roadsGeoJson, setRoadsGeoJson] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isAiEnriching, setIsAiEnriching] = useState(false);
  const [isLoadingRoads, setIsLoadingRoads] = useState(false);
  const [error, setErrorRaw] = useState('');
  const [toast, setToast] = useState(null);
  const [regionName, setRegionName] = useState(() => loadLastWorkspace().name);
  const [analysisLog, setAnalysisLog] = useState([]);
  const [backendOnline, setBackendOnline] = useState(null);
  const [evaluation, setEvaluation] = useState(null); // referans çizimden gelen F1 ölçüm raporu
  const [frozenModel, setFrozenModelState] = useState(readFrozenModel);
  const [alignOsmOffset, setAlignOsmOffset] = useState(true);
  const aiAbortRef = useRef(null);
  const toastTimer = useRef(null);
  const clearRegionScopedRef = useRef(null);

  const setFrozenModel = useCallback(value => {
    setFrozenModelState(value ?? null);
    try {
      if (value) localStorage.setItem(FROZEN_MODEL_KEY, JSON.stringify(value));
      else localStorage.removeItem(FROZEN_MODEL_KEY);
    } catch { /* depolama kapalı */ }
  }, []);

  const setError = useCallback(message => setErrorRaw(friendlyError(message)), []);
  const notify = useCallback((text, kind = 'info') => {
    clearTimeout(toastTimer.current);
    setToast({ text: friendlyError(text), kind });
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const cancelAnalysis = useCallback(() => {
    aiAbortRef.current?.abort();
    setIsAnalyzing(false); setIsAiEnriching(false);
  }, []);

  const clearRegionScoped = useCallback(() => clearRegionScopedRef.current?.(), []);
  const editor = useRegionWorkspace({ geoJson, setGeoJson, setRoadsGeoJson, setViewState, setError,
    setActiveRegionName: setRegionName, cancelAnalysis, backendUrl: BACKEND_URL, onOpen: clearRegionScoped });
  const { region: savedRegion, dirty: hasEdits, reset: resetWorkspace } = editor;

  // Backend erişilebilirliği (üst bardaki durum göstergesi)
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${BACKEND_URL}/model-status`, { signal: controller.signal })
      .then(r => setBackendOnline(r.ok)).catch(e => { if (e.name !== 'AbortError') setBackendOnline(false); });
    return () => controller.abort();
  }, []);

  // ── Analiz: 1) anında vektör katmanı, 2) arka planda YZ zenginleştirmesi ──
  const analyze = useCallback(async ({ lat, lon, zoom = 17, name, osmOnly = false } = {}) => {
    if (hasEdits) { notify('Yeni taramadan önce düzenlemeleri kaydedin veya geri alın.', 'error'); return; }
    resetWorkspace();
    clearRegionScopedRef.current?.();
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    const targetLat = lat ?? viewState.latitude, targetLon = lon ?? viewState.longitude;
    const targetZoom = zoom ?? (viewState.zoom < 16 ? 17 : viewState.zoom);
    const placeName = name || placeNameAt(targetLat, targetLon); // ad verilmediyse önceki bölgenin adı kalmasın
    setRegionName(placeName);
    setIsAnalyzing(true); setError('');
    setGeoJson(null); setRoadsGeoJson(null);
    setViewState(prev => ({ ...prev, latitude: targetLat, longitude: targetLon, zoom: targetZoom,
      transitionDuration: 900, transitionInterpolator: new FlyToInterpolator() }));

    const t0 = performance.now();
    const request = body => fetch(`${BACKEND_URL}/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latitude: targetLat, longitude: targetLon, zoom: targetZoom, ...body }), signal: controller.signal });
    try {
      const fastResp = await request({ include_ai: false });
      if (!fastResp.ok) {
        const errData = await fastResp.json().catch(() => ({}));
        throw new Error(formatApiDetail(errData.detail, `Sunucu hatası: ${fastResp.status}`));
      }
      let fastData = await fastResp.json();
      // Hazır bölgeler: yalnız özgün OSM; YZ tespiti ve Mapbox vektör eki (garip çokgenler) alınmaz
      if (osmOnly) fastData = { ...fastData, features: (fastData.features ?? []).filter(f => f.properties?.geometry_source !== 'mapbox_vector') };
      setGeoJson(fastData);
      setRoadsGeoJson({ type: 'FeatureCollection', features: fastData.features?.filter(f => f.properties?.type === 'road') ?? [] });
      setIsAnalyzing(false); setBackendOnline(true);
      saveLastWorkspace({ kind: 'place', lat: targetLat, lon: targetLon, zoom: targetZoom, name: placeName, osmOnly });
      const fastMs = performance.now() - t0;
      if (osmOnly) {
        setAnalysisLog(log => [{ at: new Date().toISOString(), region: name ?? null, lat: targetLat, lon: targetLon,
          fastMs, totalMs: fastMs, serverS: fastData.meta?.timings?.total_s ?? null,
          features: fastData.features?.length ?? 0, failedTiles: 0 }, ...log].slice(0, 20));
        return;
      }

      setIsAiEnriching(true);
      const activeModel = readFrozenModel() ?? frozenModel;
      const chosenProvider = activeModel?.provider || MODEL_PROVIDER;
      const modelConfidence = Number.isFinite(activeModel?.threshold) ? activeModel.threshold : MODEL_CONFIDENCE;
      const aiResp = await request({ include_ai: true, model_provider: chosenProvider, confidence: modelConfidence, processing_profile: 'conservative', align_osm_offset: alignOsmOffset });
      if (!aiResp.ok) {
        const detail = await aiResp.json().catch(() => ({}));
        throw new Error(formatApiDetail(detail.detail, `Ayrıntılı analiz tamamlanamadı: ${aiResp.status}`));
      }
      const aiData = await aiResp.json();
      setGeoJson(aiData);
      const issues = [];
      if (aiData.meta?.roboflow_error) issues.push(aiData.meta.roboflow_error);
      if (aiData.meta?.imagery_source === 'esri') notify('Mapbox sınırı dolu: bu analiz Esri uydu görüntüsüyle yapıldı.');
      if (aiData.meta?.osm_source_error) issues.push('OSM sunucusuna ulaşılamadı; yedek vektör katmanı kullanılıyor.');
      if (aiData.meta?.failed_tiles) issues.push(`${aiData.meta.failed_tiles} görüntü karosu taranamadı; sonuç eksik olabilir.`);
      setError(issues.join(' '));
      const aiRoads = aiData.features?.filter(f => f.properties?.type === 'road') ?? [];
      if (aiRoads.length) setRoadsGeoJson({ type: 'FeatureCollection', features: aiRoads });
      setAnalysisLog(log => [{ at: new Date().toISOString(), region: name ?? null, lat: targetLat, lon: targetLon,
        fastMs, totalMs: performance.now() - t0, serverS: aiData.meta?.timings?.total_s ?? null,
        features: aiData.features?.length ?? 0, failedTiles: aiData.meta?.failed_tiles ?? 0 }, ...log].slice(0, 20));
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Bağlantı hatası.');
      if (/fetch/i.test(err.message)) setBackendOnline(false);
    } finally {
      if (aiAbortRef.current === controller) { setIsAnalyzing(false); setIsAiEnriching(false); }
    }
  }, [viewState.latitude, viewState.longitude, viewState.zoom, hasEdits, resetWorkspace, setError, notify, frozenModel, alignOsmOffset]);

  // Arşivdeki kaydı aynı girdilerle açar (internet ve model çağrısı yok)
  const openArchive = useCallback(async (manifest, name) => {
    if (hasEdits) { notify('Arşivi açmadan önce düzenlemeleri kaydedin veya geri alın.', 'error'); return false; }
    try {
      const data = await loadArchivedRun(BACKEND_URL, manifest);
      cancelAnalysis();
      resetWorkspace();
      clearRegionScopedRef.current?.();
      if (name) setRegionName(name);
      setError('');
      setGeoJson(data);
      setRoadsGeoJson({ type: 'FeatureCollection', features: data.features.filter(f => f.properties?.type === 'road') });
      setViewState(prev => ({ ...prev, latitude: manifest.request.latitude, longitude: manifest.request.longitude, zoom: manifest.request.zoom }));
      notify('Arşiv kopyası açıldı; internetten yeni veri alınmadı.');
      return true;
    } catch (e) { notify(e.message, 'error'); return false; }
  }, [hasEdits, notify, cancelAnalysis, resetWorkspace, setError]);

  // Açılışta son çalışılan alan yüklenir; kayıtlı alan silinmişse ya da hiç alan açılmadıysa Balat
  useEffect(() => {
    let live = true;
    const last = loadLastWorkspace();
    (async () => {
      if (last.kind === 'region' && await editor.openRegion(last.id)) return;
      if (live) analyze(last.kind === 'place' ? last : FIRST_WORKSPACE);
    })();
    return () => { live = false; aiAbortRef.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (savedRegion?.id) saveLastWorkspace({ kind: 'region', id: savedRegion.id, name: savedRegion.name });
  }, [savedRegion?.id, savedRegion?.name]);

  const fetchRoads = useCallback(async () => {
    if (savedRegion || hasEdits) { notify('Kayıtlı çalışma alanındaki yollar korunuyor; eksik yolu düzenleyicide çizebilirsiniz.'); return; }
    setIsLoadingRoads(true);
    const { latitude: lat, longitude: lon } = viewState, zoom = viewState.zoom < 16 ? 17 : viewState.zoom;
    const params = new URLSearchParams({ ...getViewportBoundingBox(lat, lon, zoom), lat, lon, zoom });
    try {
      const response = await fetch(`${BACKEND_URL}/api/roads?${params}`);
      if (!response.ok) throw new Error(`Yol verisi alınamadı: ${response.status}`);
      const data = await response.json();
      setRoadsGeoJson(data);
      if (data.meta?.overpass_error) setError('Yol verisi eksik: ' + data.meta.overpass_error);
    } catch (err) { setError(err.message || 'Yol verisi alınamadı.'); }
    finally { setIsLoadingRoads(false); }
  }, [viewState, savedRegion, hasEdits, setError, notify]);

  // ── Konum arama (koordinat → backend → Mapbox yedeği) ──
  const searchLocations = useCallback(async query => {
    const q = (query || '').trim();
    if (q.length < 2) return [];
    const parts = q.replace(';', ',').split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length === 2) {
      const [cLat, cLon] = parts.map(Number);
      if (Number.isFinite(cLat) && Number.isFinite(cLon) && Math.abs(cLat) <= 85 && Math.abs(cLon) <= 180) {
        return [{ id: `coord_${cLat}_${cLon}`, name: `${cLat.toFixed(5)}, ${cLon.toFixed(5)}`, full_name: 'Koordinat noktası', lat: cLat, lon: cLon, zoom: 17 }];
      }
    }
    try {
      const resp = await fetch(`${BACKEND_URL}/api/search?q=${encodeURIComponent(q)}&limit=6`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.results?.length) return data.results;
      }
    } catch { /* Mapbox yedeğine geç */ }
    if (HAS_MAPBOX) {
      try {
        const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q)}.json?access_token=${MAPBOX_TOKEN}&language=tr&limit=6&types=poi,address,neighborhood,locality,place,district,region`;
        const resp = await fetch(url);
        if (resp.ok) {
          const data = await resp.json();
          return (data.features || []).map((f, i) => ({ id: f.id || `mb_${i}`, name: f.text_tr || f.text || q,
            full_name: f.place_name_tr || f.place_name || q, lat: f.center[1], lon: f.center[0], zoom: 17 }));
        }
      } catch { /* sonuç yok */ }
    }
    return [];
  }, []);

  // ── Türetilmiş katmanlar ──
  const { buildings, roads, counts } = useMemo(() => {
    const b = [], analyzeRoads = [];
    const bySource = { osm: 0, ai: 0, manual: 0 };
    let idx = 0;
    for (const f of geoJson?.features ?? []) {
      const t = f.properties?.type;
      if (t === 'building') {
        const source = buildingSource(f.properties);
        bySource[source]++;
        b.push({ ...f, properties: { ...f.properties, _idx: idx++, _source: source } });
      } else if (t === 'road') analyzeRoads.push(f);
    }
    const rawRoads = roadsGeoJson?.features?.length ? roadsGeoJson.features : analyzeRoads;
    const r = splitMulti(rawRoads);
    return { buildings: b, roads: r, counts: { building: b.length, road: rawRoads.length, segments: r.length, ...bySource } };
  }, [geoJson, roadsGeoJson]);

  // ── Alan seçimi (A-01) ──
  const [selectionDraft, setSelectionDraft] = useState([]);
  const [selectionActive, setSelectionActive] = useState(false);
  const [area, setArea] = useState(null);

  // Alan, haritada basılı tutup sürüklenerek seçilir; bırakınca seçim tamamlanır (Screen02AreaSelection)
  const startSelection = useCallback(() => { setSelectionDraft([]); setSelectionActive(true); }, []);
  const cancelSelection = useCallback(() => { setSelectionDraft([]); setSelectionActive(false); }, []);
  const commitArea = useCallback((ring, kind) => {
    setArea({ id: 'A-01', kind, ring, createdAt: new Date().toISOString() });
    setSelectionDraft([]); setSelectionActive(false);
  }, []);
  const selectView = useCallback(() => {
    // Görünen alanın ortasındaki kareyi seçer (hızlı başlangıç)
    const b = getViewportBoundingBox(viewState.latitude, viewState.longitude, viewState.zoom, 700, 700);
    commitArea(rectangleRing([b.west, b.north], [b.east, b.south]), 'Dikdörtgen');
  }, [viewState, commitArea]);

  // Taranan bölgenin merkezinde km × km kare (simülasyon alanı). Veri kutusu daha küçükse yalnız veri olan kısım kullanılır.
  const selectSquareKm = useCallback(km => {
    const b = geoJson?.meta?.bounds;
    if (!b) { notify('Önce bir bölge tarayın.', 'error'); return; }
    commitArea(squareRingKm([(b.west + b.east) / 2, (b.north + b.south) / 2], km), `${km}×${km} km kare`);
    const coverKm = Math.min((b.east - b.west) * 111320 * Math.cos(((b.north + b.south) / 2) * Math.PI / 180), (b.north - b.south) * 111320) / 1000;
    if (coverKm < km - 0.05) notify(`Taranan alan yalnız ${coverKm.toFixed(1)} km; ${km} km için "Çok uzak · 2×2 km" ile yeniden tarayın.`, 'error');
  }, [geoJson, commitArea, notify]);

  const areaContent = useMemo(() => {
    if (!area || !geoJson) return null;
    const features = [...buildings, ...roads.map(r => ({ ...r, properties: { ...r.properties, type: 'road' } }))];
    return clipCollectionToArea(features, area.ring);
  }, [area, geoJson, buildings, roads]);

  // ── Seçili alanı kullanıcının adlandırdığı yeni bir çalışma alanı olarak kaydetme ──
  // Alan içindeki binalar ve sınırda kırpılmış yollar saklanır; alan sınırı meta verisinde tutulur,
  // böylece kayıt yeniden açıldığında aynı sınır seçili gelir.
  const saveArea = useCallback(async name => {
    if (!area || !areaContent) { notify('Önce haritada bir alan seçin.', 'error'); return null; }
    if (isAnalyzing || isAiEnriching) { notify('Analiz bitince kaydedin; aksi halde yapay zekâ binaları eksik kalır.', 'error'); return null; }
    const ids = new Set();
    let skipped = 0;
    const features = [];
    for (const f of [...areaContent.buildings, ...areaContent.roads]) {
      if (f.properties.type === 'building' && polygonIssues(f.geometry).length) { skipped++; continue; }
      let id = String(f.id ?? `f_${features.length}`);
      while (ids.has(id)) id = `${id}_`;
      ids.add(id);
      const properties = Object.fromEntries(Object.entries(f.properties).filter(([k, v]) => !k.startsWith('_') && v !== undefined));
      features.push({ type: 'Feature', id, geometry: f.geometry, properties });
    }
    const collection = { type: 'FeatureCollection', features,
      meta: { ...(geoJson?.meta ?? {}), bounds: ringBounds(area.ring), area_ring: area.ring, area_kind: area.kind, source_region: regionName } };
    const saved = await editor.saveNew(name, collection);
    if (saved) notify(`"${saved.name}" kaydedildi${skipped ? ` · ${skipped} geçersiz bina sınırı atlandı` : ''}.`);
    return saved;
  }, [area, areaContent, isAnalyzing, isAiEnriching, geoJson, regionName, editor, notify]);

  // Kayıtlı çalışma alanı açılınca (veya yeni kaydedilince) alan sınırını geri yükle
  const savedRing = savedRegion?.collection?.meta?.area_ring;
  useEffect(() => {
    if (Array.isArray(savedRing) && savedRing.length >= 4) {
      setArea(a => (a && JSON.stringify(a.ring) === JSON.stringify(savedRing) ? a
        : { id: 'A-01', kind: savedRegion.collection.meta.area_kind ?? 'Kayıtlı alan', ring: savedRing, createdAt: savedRegion.updated_at }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedRegion?.id, savedRing]);

  // ── Simülasyona aktarım: alan, geometri sürümüyle birlikte dondurulur ──
  const [transfer, setTransfer] = useState(null);
  // context: açılırsa sokakları bağlamak için çevreden (en çok 400 m) yol eklenir. Varsayılan kapalı: alan, seçilen sınır
  // (ör. 2×2 km kare) aynen kalır; Aktarım ekranındaki kutucukla keşifsel simülasyonda açılabilir.
  const transferArea = useCallback(({ purpose = 'Keşifsel simülasyon', studyName, area: override, context = false } = {}) => {
    const a = override ?? area;
    const content = override
      ? clipCollectionToArea([...buildings, ...roads.map(r => ({ ...r, properties: { ...r.properties, type: 'road' } }))], override.ring)
      : areaContent;
    if (!a || !content) { notify('Önce haritada bir çalışma alanı seçin.', 'error'); return false; }
    if (content.roads.length < 2) {
      const b = geoJson?.meta?.bounds, r = ringBounds(a.ring);
      const outside = b && (r.west > b.east || r.east < b.west || r.south > b.north || r.north < b.south);
      notify(outside ? 'Seçilen yer henüz taranmadı. Önce “Bölgeyi analiz et” düğmesine basın, sonra alanı seçin.' : 'Seçili alanda simülasyon için yeterli yol yok.', 'error');
      return false;
    }
    if (override) setArea(override);
    const net = connectedAreaRoads(roads.map(r => ({ ...r, properties: { ...r.properties, type: 'road' } })), a.ring, { context });
    setTransfer({
      id: a.id, regionName: areaPlaceName(a.ring, regionName), ring: a.ring, simRing: net.simRing, bounds: ringBounds(net.simRing), kind: a.kind,
      roads: net.marginM ? net.roads : content.roads, buildings: content.buildings, clippedRoads: net.marginM ? net.clippedRoads : content.clippedRoads,
      context, marginM: net.marginM, connectedShare: net.share, baseConnectedShare: net.baseShare,
      revision: savedRegion?.revision ?? null, regionId: savedRegion?.id ?? null, unsaved: hasEdits,
      sourceGeoJson: geoJson, sourceRoadsGeoJson: roadsGeoJson, sourceEditCount: editor.undoCount,
      sourceRun: geoJson?.meta?.analysis_run_id ?? null, osmLayer: geoJson?.meta?.osm_layer_source ?? null,
      failedTiles: geoJson?.meta?.failed_tiles ?? 0, purpose,
      studyName: studyName ?? `${areaPlaceName(a.ring, regionName)} · ulaşım senaryoları`, at: new Date().toISOString(),
    });
    if (net.marginM) notify(`Seçilen sokaklar birbirine bağlansın diye çevreden ${net.marginM} m yol eklendi.`);
    return true;
  }, [area, areaContent, buildings, roads, regionName, savedRegion, hasEdits, geoJson, roadsGeoJson, editor.undoCount, notify]);

  const transferStale = useMemo(() => {
    if (!transfer) return false;
    if (area && transfer.ring !== area.ring) return true;
    if (transfer.sourceGeoJson && geoJson && transfer.sourceGeoJson !== geoJson) return true;
    if (transfer.sourceRoadsGeoJson && roadsGeoJson && transfer.sourceRoadsGeoJson !== roadsGeoJson) return true;
    if ((savedRegion?.id ?? null) !== (transfer.regionId ?? null)) return true;
    if ((savedRegion?.revision ?? null) !== (transfer.revision ?? null)) return true;
    if (hasEdits && transfer.sourceEditCount !== editor.undoCount) return true;
    return false;
  }, [transfer, area, geoJson, roadsGeoJson, savedRegion?.id, savedRegion?.revision, hasEdits, editor.undoCount]);

  // Aktarılan alan hâlâ haritadaki alansa, haritada yapılan düzeltme simülasyon kopyasına geçirilebilir
  // (kayıtlı deneyden açılan harita kendi kopyasıdır, ona dokunulmaz)
  const canSyncMap = !transfer || (!!area && transfer.ring === area.ring);
  const mapEditsPending = !!transfer && canSyncMap && editor.mode === 'select' && !isAnalyzing && !isAiEnriching
    && transfer.sourceGeoJson !== geoJson && (hasEdits || !!savedRegion || transfer.sourceEditCount !== editor.undoCount);
  const syncMapEdits = useCallback(() => transferArea({ purpose: transfer?.purpose, studyName: transfer?.studyName, context: transfer?.context }), [transferArea, transfer]);

  // Düzenleyiciden simülasyona geçiş: seçili alan varsa o, yoksa kayıtlı sınır, o da yoksa haritanın tamamı aktarılır
  const transferEditorMap = useCallback(() => {
    if (editor.mode !== 'select') { notify('Önce çizimi bitirin veya iptal edin.', 'error'); return false; }
    if (area) return transferArea();
    const b = geoJson?.meta?.bounds;
    if (!b) { notify('Simülasyon için önce bir alan seçin.', 'error'); return false; }
    return transferArea({ area: { id: 'A-01', kind: 'Haritanın tamamı', ring: rectangleRing([b.west, b.north], [b.east, b.south]), createdAt: new Date().toISOString() } });
  }, [editor.mode, area, geoJson, transferArea, notify]);

  const simRoads = transfer?.roads ?? roads;
  // Deneyin ana kolu yalnız özgün OSM binalarıdır, hibrit harita yan karşılaştırmadır; arayüzdeki simülasyon, senaryo ve 3B görünüm
  // ise yalnız OSM / Mapbox / elle çizilmiş binaları gösterir: yapay zekâ tespitleri (yanlış tespit riski) yansıtılmaz.
  const simBuildingsAll = transfer?.buildings ?? buildings;
  const simBuildings = useMemo(() => withoutAiBuildings(simBuildingsAll), [simBuildingsAll]);
  const simBoundary = transfer?.simRing ?? transfer?.ring ?? null; // aktarılan alanın sınırı; yoksa yolların kutusu ('auto')
  const sim = useTrafficSimulation({ roads: simRoads, buildings: simBuildings, enabled: simRoads.length > 1, initialRate: STUDY_DENSITIES.medium,
    boundary: simBoundary });
  const experiments = useExperiments();
  // Biten her etki ölçümü kendiliğinden kaydedilir: yol yeniden açılsa, ayar değişse ya da sayfa yenilense de etkisi kaybolmaz
  const { save: saveExperiment } = experiments;
  const onMeasured = useCallback(async ({ key, ...m }) => {
    try {
      const r = await saveExperiment(buildExperiment({ ...m, regionName }), key);
      notify(r.again ? 'Ölçüm bitti; bu deney zaten kayıtlı.' : 'Ölçüm bitti ve "Kayıtlı deneyler" ekranına kaydedildi.');
    } catch (e) { notify(`Ölçüm bitti ama kaydedilemedi: ${e.message} Etki sekmesinden yeniden kaydedin.`, 'error'); }
  }, [saveExperiment, regionName, notify]);
  const impactStudy = useImpactStudy({ sim, roads: simRoads, buildings: simBuildings, transfer, onMeasured });
  // Kayıtlı deney kendi haritası, değişiklikleri ve ölçümüyle simülasyona geri yüklenir. compare: önce / sonra açık gelsin
  const [compareRequest, setCompareRequest] = useState(false);
  const { configure: simConfigure } = sim, { restore: restoreImpact } = impactStudy, { remember } = experiments;
  const openExperiment = useCallback((rec, compare = false) => {
    const { area: saved, settings, target, result } = rec.payload;
    setTransfer(saved);
    simConfigure({ ...settings, scenario: target });
    restoreImpact({ target, settings, result }, { revision: saved.revision, roads: saved.roads, buildings: withoutAiBuildings(saved.buildings) });
    remember(result, rec.id);
    setCompareRequest(compare);
    setScreen(7);
    notify(`"${rec.name}" kendi haritasıyla simülasyona yüklendi.`);
  }, [simConfigure, restoreImpact, remember, setScreen, notify]);
  const batch = useExperimentBatch('geosim.batch.main.osm'); // ana kol: özgün OSM. Eski 'geosim.batch.main' hibritti; karışmasın diye anahtar ayrı
  const floorsBatch = useExperimentBatch('geosim.batch.floors.osm'); // S0 · tüm katlar = 1 duyarlılık kolu
  const hybridBatch = useExperimentBatch('geosim.batch.hybrid'); // S0 · hibrit harita (OSM + Mapbox eki + YZ) karşılaştırma kolu

  // Bölge değiştiğinde önceki bölgeye ait seçim, aktarım, deney ve doğruluk sonuçlarını temizle (QA-01/02).
  // Aktarım kalırsa simülasyon yeni bölgede de eski bölgenin yollarını çalıştırır. regionEpoch: simülasyon ekranları yeniden kurulur.
  const [regionEpoch, setRegionEpoch] = useState(0);
  clearRegionScopedRef.current = () => {
    setRegionEpoch(n => n + 1);
    sim.configure({ scenario: 'S0', closeAt: null, closeWayId: null, connector: null, closureRank: 0, connectorRank: 0, signalOverrides: {} });
    setArea(null);
    setSelectionDraft([]);
    setSelectionActive(false);
    setTransfer(null);
    setEvaluation(null);
    batch.clear();
    floorsBatch.clear();
    hybridBatch.clear();
  };

  // Açık kayıtlı alandan yeni bir alan kaydedilince de aktarım düşer
  const prevRegionIdRef = useRef(null);
  useEffect(() => {
    const nextId = savedRegion?.id ?? null;
    if (prevRegionIdRef.current && nextId && prevRegionIdRef.current !== nextId) {
      setTransfer(null);
      setEvaluation(null);
      batch.clear();
      floorsBatch.clear();
      hybridBatch.clear();
    }
    prevRegionIdRef.current = nextId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedRegion?.id]);

  // Ölçüm penceresi bitince canlı oynatmayı durdur (60 sn ısınma + 29 dk ölçüm; bkz. liveSim.js)
  const { status: simStatus, pause: simPause, live: simLive } = sim;
  useEffect(() => {
    if (simStatus === 'playing' && simLive && simLive.t >= simLive.warmup + simLive.measure) simPause();
  }, [simStatus, simLive, simPause]);

  // Bilimsel deney uygunluk kontrolü (QA-14)
  const scientificIssues = useMemo(() => {
    const list = [];
    if (!transfer) list.push('Simülasyona aktarılmış dondurulmuş çalışma alanı yok.');
    else {
      if (transfer.osmLayer !== 'original_osm') list.push('Özgün OSM katmanı gerekli (Mapbox yedeği kullanılamaz).');
      if (transfer.failedTiles) list.push(`${transfer.failedTiles} eksik görüntü karosu var.`);
      if (transfer.marginM) list.push('Alan, yolları bağlamak için genişletilmiş; bilimsel deneyde seçili sınır aynen kullanılmalı.');
      if (!transfer.sourceRun) list.push('Analiz arşiv kimliği eksik.');
      if (transferStale) list.push('Harita aktarımdan sonra değişti; yeniden aktarılmalı.');
    }
    return list;
  }, [transfer, transferStale]);
  const scientificEligible = scientificIssues.length === 0;

  const startBatch = useCallback(({ seeds = SEEDS, densities = STUDY_DENSITIES, scenarios, floorsMode, target = 'main', mode, windowRole } = {}) => {
    if (simRoads.length < 2) { notify('Deney için önce bir alanı simülasyona aktarın.', 'error'); return false; }
    const requestedScientific = mode === 'scientific' || (mode !== 'exploratory' && transfer?.purpose?.startsWith('Bilimsel'));
    if (requestedScientific && !scientificEligible) {
      notify(`Bilimsel deney başlatılamadı: ${scientificIssues[0]}`, 'error');
      return false;
    }
    // Ana kol ve kat = 1 kolu yalnız özgün OSM binalarıyla; hibrit kol bütün binalarla koşar (run-experiment.mjs ile aynı)
    const armBuildings = target === 'hybrid' ? simBuildingsAll : originalOsmBuildings(simBuildingsAll);
    if (!armBuildings.length) {
      notify(target === 'hybrid' ? 'Bu alanda bina yok; deney başlatılmadı.' : 'Bu alanda özgün OSM binası yok; ana deney başlatılmadı. OSM verisi olan bir alan seçin.', 'error');
      return false;
    }
    const arm = target === 'floors' ? 'floors_one' : target === 'hybrid' ? 'hybrid' : 'main';
    // Bilimsel koşu her zaman araştırma profiliyle; canlı ekrandaki seçim ana deneyi değiştiremez
    const profile = requestedScientific ? 'research' : sim.settings.profile;
    const model = applyProfile({
      profile, routing: sim.settings.routing, laneMode: sim.settings.laneMode, junctionControl: sim.settings.junctionControl,
      signalPolicy: sim.settings.signalPolicy, signalMode: sim.settings.signalMode, signalCycle: sim.settings.signalCycle,
      protectedLeft: sim.settings.protectedLeft, signalOverrides: sim.settings.signalOverrides,
    });
    const runner = target === 'floors' ? floorsBatch : target === 'hybrid' ? hybridBatch : batch;
    const activeModel = readFrozenModel() ?? frozenModel;
    const snapshot = {
      arm,
      mode: requestedScientific ? 'scientific' : 'exploratory',
      windowRole: windowRole ?? (requestedScientific ? 'T2' : 'exploratory'),
      regionName: transfer?.regionName ?? regionName,
      regionId: transfer?.regionId ?? savedRegion?.id ?? null,
      revision: transfer?.revision ?? savedRegion?.revision ?? null,
      sourceRun: transfer?.sourceRun ?? geoJson?.meta?.analysis_run_id ?? null,
      osmLayer: transfer?.osmLayer ?? geoJson?.meta?.osm_layer_source ?? null,
      failedTiles: transfer?.failedTiles ?? geoJson?.meta?.failed_tiles ?? 0,
      area: transfer ? { id: transfer.id, kind: transfer.kind, ring: transfer.ring, sim_ring: transfer.simRing ?? transfer.ring, context_margin_m: transfer.marginM ?? 0, revision: transfer.revision, transferred_at: transfer.at, purpose: transfer.purpose, buildings: armBuildings.length, roads: simRoads.length, clipped_roads: transfer.clippedRoads } : null,
      model: activeModel ? { provider: activeModel.provider, threshold: activeModel.threshold, weights_sha256: activeModel.weights_sha256 ?? null } : { provider: geoJson?.meta?.model_provider ?? MODEL_PROVIDER, threshold: MODEL_CONFIDENCE, weights_sha256: null },
      simSettings: {
        floorsMode: floorsMode ?? sim.settings.floorsMode,
        closeWayId: sim.settings.closeWayId ?? null, closeAt: sim.settings.closeAt ?? null, connector: sim.settings.connector ?? null,
        closureRank: sim.settings.closureRank ?? 0, connectorRank: sim.settings.connectorRank ?? 0,
        profile, routing: model.routing, laneMode: model.laneMode, junctionControl: model.junctionControl,
        signalPolicy: model.signalPolicy, signalMode: model.signalMode, signalCycle: model.signalCycle,
        protectedLeft: model.protectedLeft, signalOverrides: model.signalOverrides,
        snapToleranceM: model.snapToleranceM ?? GRAPH_DEFAULTS.snapToleranceM,
        externalShare: model.externalShare ?? DEFAULT_EXTERNAL_SHARE,
        densities,
        seeds,
      },
    };
    runner.start({
      arm, snapshot, roads: simRoads, buildings: armBuildings,
      floorsMode: floorsMode ?? sim.settings.floorsMode,
      closeWayId: sim.settings.closeWayId, closeAt: sim.settings.closeAt ?? undefined, connector: sim.settings.connector ?? undefined, auto: false, closureRank: sim.settings.closureRank ?? 0, connectorRank: sim.settings.connectorRank ?? 0, densities, seeds, scenarios,
      boundary: simBoundary ?? undefined, profile, routing: model.routing,
      laneMode: model.laneMode, junctionControl: model.junctionControl,
      signalPolicy: model.signalPolicy, signalMode: model.signalMode, signalCycle: model.signalCycle,
      protectedLeft: model.protectedLeft, signalOverrides: model.signalOverrides,
    });
    return true;
  }, [simRoads, simBuildingsAll, simBoundary, transfer, scientificEligible, scientificIssues, regionName, savedRegion, geoJson, frozenModel,
    sim.settings.floorsMode, sim.settings.closeWayId, sim.settings.closeAt, sim.settings.connector, sim.settings.closureRank, sim.settings.connectorRank, sim.settings.routing, sim.settings.laneMode, sim.settings.junctionControl, sim.settings.profile,
    sim.settings.signalPolicy, sim.settings.signalMode, sim.settings.signalCycle, sim.settings.protectedLeft, sim.settings.signalOverrides,
    batch, floorsBatch, hybridBatch, notify]);

  return {
    screen, setScreen, setNavigationGuard, regionEpoch, mapRevision: transfer ? transfer.revision : savedRegion?.revision ?? null, viewState, setViewState, basemap, setBasemap,
    geoJson, roadsGeoJson, buildings, roads, counts, meta: geoJson?.meta ?? null,
    isAnalyzing, isAiEnriching, isLoadingRoads, error, setError, toast, notify, regionName, areaName: areaPlaceName(area?.ring, regionName), setRegionName,
    analysisLog, backendOnline, evaluation, setEvaluation, frozenModel, setFrozenModel, alignOsmOffset, setAlignOsmOffset, analyze, openArchive, fetchRoads, searchLocations, editor,
    selectionDraft, setSelectionDraft, selectionActive, startSelection, cancelSelection, commitArea, selectView, selectSquareKm,
    area, setArea, areaContent, transfer, setTransfer, transferStale, transferArea, transferEditorMap, canSyncMap, mapEditsPending, syncMapEdits, saveArea,
    sim, simRoads, simBuildings, simBoundary, impactStudy, experiments, openExperiment, compareRequest, setCompareRequest, batch, floorsBatch, hybridBatch, scientificEligible, scientificIssues, startBatch,
  };
}
