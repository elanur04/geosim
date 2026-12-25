// Ölçülen akış farkının 3B gösterimi: sokağın zeminine yatan boya; yükselen parçası yoktur. Ton farkın büyüklüğünü,
// renk yönünü anlatır (kırmızı: daha çok araç, mavi: daha az). En çok değişen sokaklarda araç/sa etiketi.
import { PathLayer, TextLayer } from '@deck.gl/layers';
import { FLOW_TONES } from './palette.js';
import { flowTone, onExistingRoads, visibleFlowChanges } from './flowLayer.js';

const R = 6371008.8 * Math.PI / 180, PAINT_M = 5, LABELS = 5, LABEL_GAP_M = 45;

export function midpoint(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot((path[i][0] - path[i - 1][0]) * Math.cos(path[0][1] * Math.PI / 180), path[i][1] - path[i - 1][1]));
  const half = cum.at(-1) / 2; let i = 1; while (i < cum.length - 1 && cum[i] < half) i++;
  const t = (half - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
  return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
}

// Etiketlenen sokaklar: seçili sokak + en büyük farklar; birbirine LABEL_GAP_M'den yakın iki etiketten küçüğü yazılmaz
export function labelled(data, max, selectedKey = null) {
  const out = [], sorted = [...data].sort((a, b) => (b.key === selectedKey) - (a.key === selectedKey) || Math.abs(b.diff) - Math.abs(a.diff));
  for (const f of sorted) {
    if (out.length >= LABELS || (Math.abs(f.diff) < 0.2 * max && f.key !== selectedKey)) continue;
    const [x, y] = midpoint(f.path), kx = R * Math.cos(y * Math.PI / 180);
    if (out.every(o => { const [u, v] = midpoint(o.path); return Math.hypot((x - u) * kx, (y - v) * R) >= LABEL_GAP_M; })) out.push(f);
  }
  return out;
}

export function flowPaint(flows, selectedKey = null) {
  const { data: all, max } = visibleFlowChanges(flows), data = onExistingRoads(all);
  if (!data.length) return [];
  const tone = d => FLOW_TONES[d.diff > 0 ? 'up' : 'down'][flowTone(d.diff, max)];
  return [
    new PathLayer({ id: 'flow-paint', data, getPath: d => d.path, getWidth: d => (d.key === selectedKey ? PAINT_M * 1.3 : PAINT_M), widthUnits: 'meters', widthMinPixels: 3,
      getColor: d => [...tone(d), selectedKey && d.key !== selectedKey ? 100 : 215], capRounded: false, jointRounded: true, pickable: false, shadowEnabled: false,
      updateTriggers: { getColor: selectedKey, getWidth: selectedKey } }),
    new TextLayer({ id: 'flow-paint-labels', data: labelled(data, max, selectedKey), getPosition: d => midpoint(d.path), getText: d => `${d.diff > 0 ? '+' : '−'}${Math.round(Math.abs(d.diff))} araç/sa`,
      getSize: 12, fontWeight: 700, fontFamily: 'Inter, system-ui, sans-serif', characterSet: 'auto', getColor: [255, 255, 255], background: true, getBackgroundColor: d => [...tone(d).map(v => Math.round(v * 0.55)), 235],
      backgroundPadding: [6, 3], billboard: true, pickable: false, shadowEnabled: false, parameters: { depthCompare: 'always' } }),
  ];
}
