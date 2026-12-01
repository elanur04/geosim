// React köprüsü: yol/bina verisini Worker'a verir, araç karelerini ve özetleri döndürür.
import { DENSITIES } from './engine.js';
import { useCallback, useEffect, useRef, useState } from 'react';

// boundary: çalışma alanı halkası [[lon, lat], ...]; sınırda kesilen yollar dış giriş/çıkış kapısı olur.
export default function useTrafficSimulation({ roads, buildings, enabled, initialRate = DENSITIES.medium, boundary = null }) {
  const workerRef = useRef(null);
  const [state, setState] = useState({ status: 'idle', report: null, frame: null, live: null, network: null, error: '' });
  const [settings, setSettings] = useState({ scenario: 'S0', rate: initialRate, seed: 202601, speed: 1, floorsMode: 'median', closeWayId: null, closeAt: null, closureRank: 0, connectorRank: 0, profile: 'advanced',
    routing: 'dynamic', laneMode: 'osm', junctionControl: 'rules' });

  const post = useCallback((message) => workerRef.current?.postMessage(message), []);

  useEffect(() => {
    if (!enabled) { setState({ status: 'idle', report: null, frame: null, live: null, network: null, error: '' }); return undefined; }
    const worker = new Worker(new URL('./sim.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') setState((s) => ({ ...s, status: 'ready', report: data, error: '' }));
      else if (data.type === 'network') setState((s) => ({ ...s, network: data }));
      else if (data.type === 'frame') setState((s) => ({ ...s, frame: data, live: data.live }));
      else if (data.type === 'error') setState((s) => ({ ...s, status: 'error', error: data.message }));
    };
    return () => { worker.terminate(); workerRef.current = null; };
  }, [enabled]);

  // Veri, talep varsayımı ya da elle seçilen kapatma değişince ağı yeniden kur
  useEffect(() => {
    if (!enabled || !workerRef.current || !roads?.length) return;
    setState((s) => ({ ...s, status: 'building', error: '', frame: null, live: null, network: null }));
    post({ type: 'init', profile: settings.profile, roads, buildings, floorsMode: settings.floorsMode, rate: settings.rate, seed: settings.seed,
      scenario: settings.scenario, closeWayId: settings.closeWayId ?? undefined, closeAt: settings.closeAt ?? undefined, closureRank: settings.closureRank, connectorRank: settings.connectorRank, routing: settings.routing, boundary: boundary ?? undefined, laneMode: settings.laneMode, junctionControl: settings.junctionControl });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, roads, buildings, boundary, settings.floorsMode, settings.closeWayId, settings.closeAt, settings.closureRank, settings.connectorRank, settings.laneMode, settings.profile, post]);

  // floorsMode, closeWayId, closureRank, connectorRank, laneMode ve profile ağı/talebi değiştirir: Worker'a configure değil yeniden init gider (yukarıdaki etki)
  const configure = useCallback((patch) => {
    setSettings((s) => ({ ...s, ...patch }));
    if (!['floorsMode', 'closeWayId', 'closeAt', 'closureRank', 'connectorRank', 'laneMode', 'profile'].some((k) => k in patch)) post({ type: 'configure', ...patch });
  }, [post]);
  const play = useCallback(() => { post({ type: 'play' }); setState((s) => ({ ...s, status: 'playing' })); }, [post]);
  const pause = useCallback(() => { post({ type: 'pause' }); setState((s) => ({ ...s, status: 'paused' })); }, [post]);
  const reset = useCallback(() => { post({ type: 'reset' }); setState((s) => ({ ...s, status: 'ready' })); }, [post]);

  return { ...state, settings, configure, play, pause, reset };
}
