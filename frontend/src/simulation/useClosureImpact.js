// React köprüsü: yol kapatma etki ölçümünü Worker'da başlatır, ilerlemeyi ve sonucu döndürür.
import { useCallback, useEffect, useRef, useState } from 'react';

const EMPTY = { status: 'idle', done: 0, total: 0, result: null, error: '', key: null };

export default function useClosureImpact() {
  const workerRef = useRef(null);
  const [state, setState] = useState(EMPTY);

  const stop = useCallback(() => {
    workerRef.current?.terminate(); workerRef.current = null;
    setState((s) => (s.status === 'running' ? { ...s, status: 'idle' } : s));
  }, []);
  useEffect(() => () => workerRef.current?.terminate(), []);

  // onDone: ölçüm bitince sonuçla bir kez çağrılır (seçim bu arada değişmiş olsa da)
  // key: ölçümün hangi kapatma / ayarlar için yapıldığı (değişince eski sonuç gösterilmez)
  const run = useCallback((config, key, onDone) => {
    workerRef.current?.terminate();
    const worker = new Worker(new URL('./impact.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    setState({ ...EMPTY, status: 'running', key });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') setState((s) => ({ ...s, done: data.done, total: data.total }));
      else if (data.type === 'done') { setState((s) => ({ ...s, status: 'done', result: data.result })); worker.terminate(); workerRef.current = null; onDone?.(data.result); }
      else if (data.type === 'error') { setState((s) => ({ ...s, status: 'error', error: data.message })); worker.terminate(); workerRef.current = null; }
    };
    worker.postMessage(config);
  }, []);

  const clear = useCallback(() => { stop(); setState(EMPTY); }, [stop]);
  // Kayıtlı deneyin sonucu yeniden ölçülmeden gösterilir
  const restore = useCallback((result, key) => { stop(); setState({ ...EMPTY, status: 'done', result, key }); }, [stop]);
  return { ...state, run, stop, clear, restore };
}
