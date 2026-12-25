// Kayıtlı deneylerin sunucu bağlantısı: liste, kaydet, aç, adlandır, sil
import { useCallback, useMemo, useRef, useState } from 'react';
import { BACKEND_URL, formatApiDetail } from './constants';

async function call(path = '', options) {
  let r;
  try { r = await fetch(`${BACKEND_URL}/api/experiments${path}`, options && { ...options, headers: { 'Content-Type': 'application/json' } }); }
  catch { throw new Error('Sunucuya ulaşılamadı; kayıtlı deneyler için sunucunun açık olması gerekir.'); }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.detail && data.detail !== 'Not Found' ? formatApiDetail(data.detail) : r.status === 404 ? 'Sunucu eski sürümde: kayıtlı deneyler için sunucuyu yeniden başlatın.' : `Deney kaydı işlemi başarısız: ${r.status}`);
  return data;
}

export default function useExperiments() {
  const [items, setItems] = useState(null); // null: henüz yüklenmedi
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const saved = useRef(new WeakMap()); // ölçüm sonucu → kayıt kimliği: aynı ölçüm iki kez kaydedilmesin

  const load = useCallback(async () => {
    try { setItems((await call()).experiments); setError(''); } catch (e) { setItems(list => list ?? []); setError(e.message); }
  }, []);
  const pending = useRef(new WeakMap()), byKey = useRef(new Map());
  // key: ölçümün değişiklik ve ayar anahtarı. Aynı deney yeniden ölçülürse (sonuç aynıdır) ikinci kayıt açılmaz.
  const save = useCallback((record, key = null) => {
    const { result } = record.payload;
    if (pending.current.has(result)) return pending.current.get(result);
    const old = key && byKey.current.get(key);
    const job = (async () => {
      if (old) { saved.current.set(result, old); setSelected(old); setItems(list => [...(list ?? [])]); return { id: old, again: true }; }
      const head = await call('', { method: 'POST', body: JSON.stringify(record) });
      saved.current.set(result, head.id); if (key) byKey.current.set(key, head.id);
      setItems(list => [head, ...(list ?? [])]); setSelected(head.id); setError('');
      return head;
    })().finally(() => pending.current.delete(result));
    pending.current.set(result, job);
    return job;
  }, []);
  const get = useCallback(id => call(`/${id}`), []);
  const rename = useCallback(async (id, name) => {
    const r = await call(`/${id}/name`, { method: 'PATCH', body: JSON.stringify({ name }) });
    setItems(list => (list ?? []).map(x => (x.id === id ? { ...x, name: r.name } : x)));
    return r.name;
  }, []);
  const remove = useCallback(async id => {
    await call(`/${id}`, { method: 'DELETE' });
    for (const [k, v] of byKey.current) if (v === id) byKey.current.delete(k);
    setItems(list => (list ?? []).filter(x => x.id !== id)); setSelected(s => (s === id ? null : s));
  }, []);
  // Bu ölçüm daha önce kaydedildiyse (ve silinmediyse) kimliği
  const idOf = useCallback(result => { const id = result && saved.current.get(result); return id && items?.some(x => x.id === id) ? id : null; }, [items]);
  const remember = useCallback((result, id) => { saved.current.set(result, id); }, []);

  return useMemo(() => ({ items, error, selected, setSelected, load, save, get, rename, remove, idOf, remember }), [items, error, selected, load, save, get, rename, remove, idOf, remember]);
}
