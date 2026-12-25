// Kavşak faz zaman çizelgesi verisi (07 ekranı): faz geçmişinden satır başına renkli parçalar
export const PHASE_WINDOW_S = 90;
const LAMP = { 2: 'rgb(31,138,76)', 1: 'rgb(217,138,22)', 0: 'rgb(204,51,43)' };
export function phaseSegments(history, phase) {
  const out = [];
  for (let i = 0; i < history.length; i++) {
    const h = history[i], next = history[i + 1];
    const color = h.phase === phase ? LAMP[h.state] ?? LAMP[0] : LAMP[0];
    const t1 = next ? next.t : h.t;
    const last = out[out.length - 1];
    if (last && last.color === color && Math.abs(last.t1 - h.t) < 1e-6) last.t1 = t1;
    else out.push({ t0: h.t, t1, color });
  }
  return out.filter(x => x.t1 > x.t0);
}
