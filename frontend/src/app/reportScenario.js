// Raporun senaryo bölümü: indirilen dosyaya da giren SVG harita ve "mevcut → senaryo" satırları.
import { pairedDifference } from './batchStats.js';

import { PALETTE, hexOf } from './palette.js';

const CLOSURE_COLOR = hexOf(PALETTE.closure), CONNECTOR_COLOR = hexOf(PALETTE.newRoad);

const rings = (f) => (f.geometry?.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates.map((p) => p[0]) : []);

// Bina ve yollar; closure: kapatılan sokağın çizgileri, connector / connectors: yeni yolun ya da yolların noktaları. strokes: ek renkli çizgiler ({ path, color, width }). Veri yoksa boş metin.
export function mapSvg(buildings = [], roads = [], { closure = [], connector = null, connectors = null, strokes = [], height = 220 } = {}) {
  const lines = roads.filter((r) => r.geometry?.type === 'LineString').map((r) => r.geometry.coordinates);
  const polys = buildings.flatMap(rings);
  const all = [...polys.flat(), ...lines.flat()];
  if (!all.length) return '';
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const [x, y] of all) { west = Math.min(west, x); east = Math.max(east, x); south = Math.min(south, y); north = Math.max(north, y); }
  const k = 111320 * Math.cos(((north + south) / 2) * Math.PI / 180);
  const w = (east - west) * k || 1, h = (north - south) * 111320 || 1;
  const pts = (ring) => ring.map(([x, y]) => `${((x - west) * k).toFixed(1)},${((north - y) * 111320).toFixed(1)}`).join(' ');
  const line = (ring, color, width) => `<polyline points="${pts(ring)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(1)} ${h.toFixed(1)}" width="100%" height="${height}" preserveAspectRatio="xMidYMid meet" style="background:#11212b;display:block">`
    + polys.map((p) => `<polygon points="${pts(p)}" fill="#183c4c" stroke="#418099" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('')
    + lines.map((l) => line(l, '#64838c', 2)).join('')
    + strokes.map((s) => line(s.path, s.color, s.width)).join('')
    + closure.map((l) => line(l, CLOSURE_COLOR, 6)).join('')
    + (connectors ?? (connector ? [connector] : [])).map((l) => line(l, CONNECTOR_COLOR, 6)).join('')
    + '</svg>';
}

// Raporda gösterilecek senaryo geometrisi: tamamlanmış deneyin senaryoları, yoksa stüdyodaki seçim
export function scenarioGeometry(batchScenarios, liveScenarios) {
  const source = batchScenarios ?? liveScenarios ?? {};
  const pathOf = (c) => c.pathLonLat ?? [c.fromLonLat, c.toLonLat];
  const closure = source.S1?.closure, link = source.S2?.connector;
  return [
    closure && { key: 'S1', title: `Yol kapatma${closure.name ? ` · ${closure.name}` : ''}`, closure: closure.paths ?? [] },
    link && { key: 'S2', title: 'Yeni bağlantı yolu', connector: pathOf(link), connectors: (link.items ?? [link]).map(pathOf) },
  ].filter(Boolean);
}

// Duyarlılık: kolun S0 koşuları ana S0 ile yoğunluk ve tohum eşleştirilerek karşılaştırılır (kol − ana)
export function armComparison(mainRuns, armRuns) {
  const runs = [...mainRuns.filter((r) => r.scenario === 'S0'), ...armRuns.filter((r) => r.scenario === 'S0').map((r) => ({ ...r, scenario: 'kol' }))];
  return [...new Set(armRuns.map((r) => r.density))].map((density) => ({ density, diff: pairedDifference(runs, 'kol', 'S0', density) }))
    .filter((row) => row.diff.mean != null);
}

// Yoğunluk başına mevcut ağ (S0) → senaryo: ortalama süre, hız, tamamlanma ve eşleştirilmiş süre farkı
export function beforeAfter(runs, scenario) {
  const mean = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const densities = [...new Set(runs.filter((r) => r.scenario === scenario).map((r) => r.density))];
  return densities.map((density) => {
    const of = (s, metric) => mean(runs.filter((r) => r.scenario === s && r.density === density).map((r) => r[metric]));
    const pair = (metric) => ({ before: of('S0', metric), after: of(scenario, metric) });
    return { density, travel: pair('meanTravelTimeS'), speed: pair('meanSpeedKmh'), completion: pair('completionRate'),
      diff: pairedDifference(runs, scenario, 'S0', density) };
  }).filter((row) => row.travel.before != null);
}
