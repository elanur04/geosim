// React köprüsü: yol/bina verisini Worker'a verir, araç karelerini ve özetleri döndürür.
import { DENSITIES } from './engine.js';
import { JUNCTION_DEFAULTS } from './junctions.js';
import { useCallback, useEffect, useRef, useState } from 'react';

// Worker'a giden kurulum mesajı (canlı simülasyon ve önce / sonra karşılaştırması aynı kurallarla kurulur)
export function simInitMessage(settings, { roads, buildings, boundary = null }) {
  return { type: 'init', profile: settings.profile, roads, buildings, floorsMode: settings.floorsMode, rate: settings.rate, seed: settings.seed,
    scenario: settings.scenario, closeWayId: settings.closeWayId ?? undefined, closeAt: settings.closeAt ?? undefined, connector: settings.connector ?? undefined, auto: false, closureRank: settings.closureRank, connectorRank: settings.connectorRank, routing: settings.routing, boundary: boundary ?? undefined, laneMode: settings.laneMode, junctionControl: settings.junctionControl,
    signalPolicy: settings.signalPolicy, signalMode: settings.signalMode, signalCycle: settings.signalCycle, protectedLeft: settings.protectedLeft, signalOverrides: settings.signalOverrides,
    speedFactor: settings.speedFactor };
}

// boundary: çalışma alanı halkası [[lon, lat], ...]; sınırda kesilen yollar dış giriş/çıkış kapısı olur.
export default function useTrafficSimulation({ roads, buildings, enabled, initialRate = DENSITIES.medium, boundary = null }) {
  const workerRef = useRef(null), initRef = useRef(0);
  // guided: kullanıcının rota verdiği aracın sonucu ({ vid, ok, reason, path })
  const [state, setState] = useState({ status: 'idle', report: null, frame: null, live: null, network: null, guided: null, error: '' });
  const [settings, setSettings] = useState({ scenario: 'S0', rate: initialRate, seed: 202601, speed: 1, floorsMode: 'median', closeWayId: null, closeAt: null, connector: null, closureRank: 0, connectorRank: 0, profile: 'advanced',
    routing: 'dynamic', laneMode: 'osm', junctionControl: 'rules',
    signalPolicy: 'guess', signalMode: 'actuated', signalCycle: JUNCTION_DEFAULTS.cycle, protectedLeft: false, signalOverrides: {},
    speedFactor: 1, ibbHour: null }); // ibbHour: İBB'ye kalibre edilmiş saat (seçilince rate ve speedFactor ondan gelir)

  const post = useCallback((message) => workerRef.current?.postMessage(message), []);

  useEffect(() => {
    if (!enabled) { setState({ status: 'idle', report: null, frame: null, live: null, network: null, error: '' }); return undefined; }
    const worker = new Worker(new URL('./sim.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    // Kareler ekran yenilemesiyle birleştirilir: ana iş parçacığı meşgulken (ör. yük testi) biriken kareler tek tek
    // setState edilirse React iç içe güncelleme sınırına takılır; yalnız en son kare çizilir.
    let pendingFrame = null, raf = 0;
    const flushFrame = () => { raf = 0; const f = pendingFrame; pendingFrame = null; if (f) setState((s) => ({ ...s, frame: f, live: f.live })); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'frame') { pendingFrame = data; if (!raf) raf = requestAnimationFrame(flushFrame); return; }
      if (data.type === 'ready') {
        // S3 kurulamadıysa motor kurulabilen senaryoya geçer; seçim de ona uyar (yalnız en son kurulumun yanıtı)
        if (data.initId === initRef.current) setSettings((s) => (s.scenario === 'S3' && data.scenario !== 'S3' ? { ...s, scenario: data.scenario } : s));
        setState((s) => ({ ...s, status: 'ready', report: data, guided: null, error: '' }));
      }
      else if (data.type === 'network') setState((s) => ({ ...s, network: data, guided: null, report: s.report && data.junctionCounts ? { ...s.report, junctions: data.junctionCounts } : s.report }));
      else if (data.type === 'filled') setState((s) => ({ ...s, status: 'playing', filled: data }));
      else if (data.type === 'guided') setState((s) => ({ ...s, guided: { ...data, at: Date.now() } }));
      else if (data.type === 'error') setState((s) => ({ ...s, status: 'error', error: data.message }));
    };
    return () => { if (raf) cancelAnimationFrame(raf); worker.terminate(); workerRef.current = null; };
  }, [enabled]);

  // Veri, talep varsayımı ya da kullanıcının seçtiği kapatma / çizdiği yol değişince ağı yeniden kur.
  // auto: false: arayüzde sistem kendiliğinden yol kapatmaz ya da yol eklemez; S1 ve S2'yi kullanıcı kurar.
  useEffect(() => {
    if (!enabled || !workerRef.current || !roads?.length) return;
    setState((s) => ({ ...s, status: 'building', error: '', frame: null, live: null, network: null }));
    post({ ...simInitMessage(settings, { roads, buildings, boundary }), initId: ++initRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, roads, buildings, boundary, settings.floorsMode, settings.closeWayId, settings.closeAt, settings.connector, settings.closureRank, settings.connectorRank, settings.laneMode, settings.profile, post]);

  // floorsMode, closeWayId, closeAt, connector, closureRank, connectorRank, laneMode ve profile ağı/talebi değiştirir: Worker'a configure değil yeniden init gider (yukarıdaki etki)
  const configure = useCallback((patch) => {
    setSettings((s) => ({ ...s, ...patch }));
    if (!['floorsMode', 'closeWayId', 'closeAt', 'connector', 'closureRank', 'connectorRank', 'laneMode', 'profile'].some((k) => k in patch)) post({ type: 'configure', ...patch });
  }, [post]);
  // Trafik yükü: koşuyu yeniden başlatmadan araç geliş hızını değiştirir
  const setLoad = useCallback((rate) => { setSettings((s) => ({ ...s, rate, ibbHour: null })); post({ type: 'load', rate }); }, [post]);
  const play = useCallback(() => { post({ type: 'play' }); setState((s) => ({ ...s, status: 'playing' })); }, [post]);
  const pause = useCallback(() => { post({ type: 'pause' }); setState((s) => ({ ...s, status: 'paused' })); }, [post]);
  const reset = useCallback(() => { post({ type: 'reset' }); setState((s) => ({ ...s, status: 'ready', filled: null })); }, [post]);
  const fill = useCallback((target) => { setState((s) => ({ ...s, filled: null })); post({ type: 'fill', target }); }, [post]);
  // points: [[lon, lat], ...] sırayla geçilecek noktalar; sonuncusu varış
  const guide = useCallback((vid, points) => post({ type: 'guide', vid, points }), [post]);
  const clearGuided = useCallback(() => setState((s) => ({ ...s, guided: null })), []);

  return { ...state, settings, configure, setLoad, play, pause, reset, fill, guide, clearGuided };
}
