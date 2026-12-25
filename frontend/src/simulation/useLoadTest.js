// Yük testi köprüsü: Worker'ı başlatır, noktaları geldikçe gösterir, durdurulabilir.
import { useCallback, useEffect, useRef, useState } from 'react';

export default function useLoadTest() {
  const ref = useRef(null);
  const [state, setState] = useState({ status: 'idle', points: [], done: 0, total: 0, error: '', key: null });
  const stop = useCallback(() => { ref.current?.terminate(); ref.current = null; setState((s) => (s.status === 'running' ? { ...s, status: 'stopped' } : s)); }, []);
  useEffect(() => () => ref.current?.terminate(), []);
  const start = useCallback((config, key) => {
    ref.current?.terminate();
    const worker = new Worker(new URL('./load.worker.js', import.meta.url), { type: 'module' });
    ref.current = worker;
    setState({ status: 'running', points: [], done: 0, total: config.rates?.length ?? 0, error: '', key });
    worker.onmessage = ({ data }) => {
      if (data.type === 'point') setState((s) => ({ ...s, points: [...s.points, data.point], done: data.done, total: data.total }));
      else if (data.type === 'done') { setState((s) => ({ ...s, status: 'done', points: data.points })); worker.terminate(); ref.current = null; }
      else if (data.type === 'error') { setState((s) => ({ ...s, status: 'error', error: data.message })); worker.terminate(); ref.current = null; }
    };
    worker.postMessage(config);
  }, []);
  return { ...state, start, stop };
}
