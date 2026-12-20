// Çizim performansı ölçümünün özeti ve saklanması (500 araç hedefi: ≥ 30 FPS).
export const FPS_KEY = 'geosim.fpsTests';
export const FPS_TARGET = 30;

// intervals: ardışık kareler arası süre (ms); counts: ölçüm boyunca örneklenen aktif araç sayıları
export function summarizeFrames(intervals, counts, target) {
  if (!intervals.length || !counts.length) return null;
  const sorted = [...intervals].sort((a, b) => a - b), total = intervals.reduce((a, b) => a + b, 0);
  const fps = (1000 * intervals.length) / total;
  const minVehicles = Math.min(...counts), meanVehicles = counts.reduce((a, b) => a + b, 0) / counts.length;
  return {
    target, fps, p95FrameMs: sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))], frames: intervals.length,
    durationS: total / 1000, minVehicles, meanVehicles,
    // Hedef araç sayısına ulaşılamadıysa sonuç "geçti" sayılmaz
    passed: fps >= FPS_TARGET && meanVehicles >= target * 0.95,
  };
}

export function readFpsTests() {
  try { const list = JSON.parse(localStorage.getItem(FPS_KEY)); return Array.isArray(list) ? list : []; } catch { return []; }
}

export function saveFpsTest(record) {
  try { localStorage.setItem(FPS_KEY, JSON.stringify([record, ...readFpsTests()].slice(0, 10))); } catch { /* depolama kapalı */ }
}

export function deviceInfo() {
  let gpu = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
  } catch { /* GPU bilgisi alınamadı */ }
  return { gpu, cores: navigator.hardwareConcurrency ?? null, memory_gb: navigator.deviceMemory ?? null, browser: navigator.userAgent,
    window: `${window.innerWidth}x${window.innerHeight}`, pixel_ratio: window.devicePixelRatio };
}
