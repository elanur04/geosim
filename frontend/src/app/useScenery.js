import { useEffect, useState } from 'react';
import { BACKEND_URL } from './constants.js';

// Alanın çevre verisi: bir kez istenir, haritalar arasında paylaşılır; alınamazsa sahne bunlarsız çizilir
const requests = new Map();
export function useScenery(bounds) {
  const key = bounds ? [bounds.south, bounds.west, bounds.north, bounds.east].map(v => v.toFixed(4)).join(',') : null;
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!key) { setState(null); return undefined; }
    let live = true; const [south, west, north, east] = key.split(',');
    if (!requests.has(key)) requests.set(key, fetch(`${BACKEND_URL}/api/scenery?${new URLSearchParams({ south, west, north, east })}`).then(r => (r.ok ? r.json() : null)).then(d => { if (!d || d.error) requests.delete(key); return d; }).catch(() => { requests.delete(key); return null; }));
    requests.get(key).then(d => { if (live) setState(d); });
    return () => { live = false; };
  }, [key]);
  return key ? state : null;
}
