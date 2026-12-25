import React, { useEffect, useState } from 'react';
import MapPreview from './MapPreview';
import { BACKEND_URL } from './constants';

// Kayıtlı çalışma alanı kartlarının küçük haritası: alan açılmadan, sürümü başına bir kez indirilir.
const cache = new Map();

async function loadPreview(id, revision) {
  const key = `${id}@${revision}`;
  if (!cache.has(key)) {
    cache.set(key, fetch(`${BACKEND_URL}/api/regions/${id}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(data => {
        const features = data.collection?.features ?? [];
        return { buildings: features.filter(f => f.properties?.type === 'building'), roads: features.filter(f => f.properties?.type === 'road') };
      })
      .catch(() => { cache.delete(key); return null; }));
  }
  return cache.get(key);
}

export default function RegionPreview({ id, revision }) {
  const [data, setData] = useState(undefined); // undefined: yükleniyor, null: alınamadı
  useEffect(() => {
    let alive = true;
    loadPreview(id, revision).then(d => { if (alive) setData(d); });
    return () => { alive = false; };
  }, [id, revision]);
  if (data === undefined) return <div className="gs-mapempty">Önizleme yükleniyor…</div>;
  if (data === null || (!data.buildings.length && !data.roads.length)) return <div className="gs-mapempty">Önizleme yok</div>;
  return <MapPreview buildings={data.buildings} roads={data.roads} theme="blueprint" />;
}
