// React köprüsü: compare.worker.js'i kurar; iki ağın (a: önce, b: sonra) karelerini birlikte döndürür.
import { useCallback, useEffect, useRef, useState } from 'react';
import { simInitMessage } from './useTrafficSimulation.js';

const SIDE = { frame: null, network: null };
const EMPTY = { status: 'building', a: SIDE, b: SIDE, error: '' };

// settings: canlı simülasyonun ayarları; target: 'S1' | 'S2' (sonra tarafının senaryosu)
export default function useSimCompare({ settings, target, roads, buildings, boundary }) {
  const workerRef = useRef(null);
  const [state, setState] = useState(EMPTY);
  const { speed, ...rest } = settings;
  const key = JSON.stringify({ ...rest, scenario: target });

  useEffect(() => {
    const worker = new Worker(new URL('./compare.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    setState(EMPTY);
    // İki tarafın kareleri aynı ekran yenilemesinde birlikte işlenir: haritalar arasında kayma olmaz
    let pending = {}, raf = 0;
    const flush = () => { raf = 0; const p = pending; pending = {}; setState(s => ({ ...s, a: p.a ? { ...s.a, frame: p.a } : s.a, b: p.b ? { ...s.b, frame: p.b } : s.b })); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'frame') { pending[data.side] = data; if (!raf) raf = requestAnimationFrame(flush); }
      else if (data.type === 'network') setState(s => ({ ...s, [data.side]: { ...s[data.side], network: data } }));
      else if (data.type === 'ready' && data.side === 'b') {
        setState(s => (data.scenarios[target] ? { ...s, status: 'ready' } : { ...s, status: 'error', error: 'Senaryo bu ağda kurulamadı.' }));
      } else if (data.type === 'error') setState(s => ({ ...s, status: 'error', error: data.message }));
    };
    worker.postMessage(simInitMessage({ ...JSON.parse(key) }, { roads, buildings, boundary }));
    return () => { if (raf) cancelAnimationFrame(raf); worker.terminate(); workerRef.current = null; };
  }, [key, roads, buildings, boundary, target]);

  const post = useCallback(message => workerRef.current?.postMessage(message), []);
  const ready = state.status !== 'building';
  useEffect(() => { if (ready) post({ type: 'configure', speed }); }, [post, speed, ready]);
  const play = useCallback(() => { post({ type: 'play' }); setState(s => ({ ...s, status: 'playing' })); }, [post]);
  const pause = useCallback(() => { post({ type: 'pause' }); setState(s => ({ ...s, status: 'paused' })); }, [post]);
  const reset = useCallback(() => { post({ type: 'reset' }); setState(s => ({ ...s, status: 'ready' })); }, [post]);
  return { ...state, play, pause, reset };
}
