// Deney koşuları (senaryo × yoğunluk × tohum) canlı simülasyondan ayrı bir Worker'da çalışır.
// Koşu durumu ve değişmez girdi snapshot'ı localStorage'da saklanır (QA-19, QA-20).
import { useCallback, useEffect, useRef, useState } from 'react';

const EMPTY = {
  status: 'idle', runs: [], cells: null, done: 0, total: 0, error: '',
  scenarios: null, graph: null, demand: null,
  startedAt: null, finishedAt: null, config: null, snapshot: null, batchId: null, configHash: null,
};

function quickHash(obj) {
  const str = JSON.stringify(obj);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function loadSaved(key) {
  if (!key) return EMPTY;
  try {
    const raw = JSON.parse(localStorage.getItem(key));
    if (!raw || !Array.isArray(raw.runs)) return EMPTY;
    return { ...EMPTY, ...raw, status: raw.status === 'running' ? 'stopped' : raw.status };
  } catch {
    return EMPTY;
  }
}

function persist(key, state) {
  if (!key) return;
  try {
    if (!state || (state.status === 'idle' && !state.runs.length)) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(state));
  } catch { /* depolama dolu veya kapalı */ }
}

export default function useExperimentBatch(storageKey = null) {
  const workerRef = useRef(null);
  const [state, setState] = useState(() => loadSaved(storageKey));

  const update = useCallback(updater => {
    setState(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      persist(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const stop = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    update(s => (s.status === 'running' ? { ...s, status: 'stopped' } : s));
  }, [update]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  const start = useCallback(config => {
    workerRef.current?.terminate();
    const worker = new Worker(new URL('./batch.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    const arm = config.arm ?? 'main';
    const snapshot = config.snapshot ?? null;
    const cleanConfig = { ...config, roads: undefined, buildings: undefined, snapshot: undefined };
    const configHash = quickHash({ arm, cleanConfig, snapshot });
    const batchId = `${arm}_${Date.now().toString(36)}_${configHash.slice(0, 6)}`;
    const tagRun = r => ({
      ...r,
      arm,
      batchId,
      configHash,
      regionId: snapshot?.regionId ?? null,
      revision: snapshot?.revision ?? null,
      mode: snapshot?.mode ?? 'exploratory',
    });

    update({
      ...EMPTY,
      status: 'running',
      startedAt: new Date().toISOString(),
      config: cleanConfig,
      snapshot,
      batchId,
      configHash,
    });

    worker.onmessage = ({ data }) => {
      if (data.type === 'run') {
        update(s => ({ ...s, runs: [...s.runs, tagRun(data.run)], done: data.done, total: data.total }));
      } else if (data.type === 'done') {
        update(s => ({
          ...s,
          status: 'done',
          cells: data.cells,
          runs: data.runs.map(tagRun),
          done: data.total,
          total: data.total,
          scenarios: data.scenarios,
          graph: data.graph ?? null,
          demand: data.demand ?? null,
          finishedAt: new Date().toISOString(),
        }));
        worker.terminate();
        workerRef.current = null;
      } else if (data.type === 'error') {
        update(s => ({ ...s, status: 'error', error: data.message }));
        worker.terminate();
        workerRef.current = null;
      }
    };
    worker.postMessage(config);
  }, [update]);

  const clear = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    update(EMPTY);
  }, [update]);

  return { ...state, start, stop, clear };
}
