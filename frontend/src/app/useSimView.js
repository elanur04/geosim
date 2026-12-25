import { useCallback, useEffect, useState } from 'react';
import { LIGHT_MODES } from './daylight';

// Trafik ekranının görünüm tercihleri. Yalnız çizimi değiştirir; simülasyon ve ölçümler aynı kalır.
export const HEIGHT_SCALES = [[0.3, 'Bina yüksekliği %30'], [0.6, 'Bina yüksekliği %60'], [1, 'Bina yüksekliği %100']];

// Görünüm tercihleri tarayıcıda saklanır; saklama kapalıysa varsayılan kullanılır
function stored(key, fallback, allowed) {
  try { const v = localStorage.getItem(`geosim.view.${key}`); return allowed.includes(v) ? v : fallback; } catch { return fallback; }
}
function useStored(key, fallback, allowed) {
  const [value, setValue] = useState(() => stored(key, fallback, allowed));
  const set = useCallback(v => { setValue(v); try { localStorage.setItem(`geosim.view.${key}`, v); } catch { /* saklanamadı: yalnız bu oturumda geçerli */ } }, [key]);
  return [value, set];
}

export default function useSimView() {
  const [view3d, setView3d] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [cameraCmd, setCameraCmd] = useState(null);
  const [leftDrag, setLeftDrag] = useState('rotate'); // 3B'de sol tuşun işi: 'rotate' | 'pan'
  const [heightScale, setHeightScale] = useState(0.6); // kısaltınca yollar ve araçlar daha az örtülür
  const [showTrails, setShowTrails] = useState(true);
  const [showCongestion, setShowCongestion] = useState(true);
  const [showCharts, setShowCharts] = useState(true);
  const [showLegend, setShowLegend] = useState(false);
  const [editingJunctions, setEditingJunctions] = useState(false);
  const [lightMode, setLightMode] = useStored('light', 'auto', LIGHT_MODES.map(m => m[0]));
  const [carColors, setCarColors] = useStored('cars', 'real', ['real', 'speed']);
  const [groundMode, setGroundMode] = useStored('ground', 'photo', ['photo', 'plain']);

  // Her yeni komut (döndür / kuzeye çevir) kamerayı yumuşak geçişle çevirir
  const turn = useCallback(cmd => setCameraCmd({ id: Date.now(), ...cmd }), []);

  // İzler, yoğunluk, grafik, lejant, kavşak düzenleme: aç/kapat düğmeleri
  const toggle = {
    showTrails: () => setShowTrails(v => !v),
    showCongestion: () => setShowCongestion(v => !v),
    showCharts: () => setShowCharts(v => !v),
    showLegend: () => setShowLegend(v => !v),
    editingJunctions: () => setEditingJunctions(v => !v),
  };

  // Tam ekranda Esc ile çık
  useEffect(() => {
    if (!expanded) return undefined;
    const close = event => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [expanded]);

  return {
    toggle, view3d, setView3d, expanded, setExpanded, cameraCmd, turn, leftDrag, setLeftDrag, heightScale, setHeightScale,
    showTrails, setShowTrails, showCongestion, setShowCongestion, showCharts, setShowCharts,
    showLegend, setShowLegend, editingJunctions, setEditingJunctions,
    lightMode, setLightMode, carColors, setCarColors, groundMode, setGroundMode,
  };
}
