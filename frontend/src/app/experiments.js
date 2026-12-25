// Kayıtlı deney: harita, yol değişiklikleri, model ayarları ve ölçülen etki tek kayıtta (saf JS; test edilebilir).
// Kayıt kendi haritasını taşır; bölge sonradan değişse ya da silinse de deney aynı haliyle açılır.
import { DENSITY_LABELS, SCENARIO_LABELS, CHANGE_KIND, fmt } from './constants.js';
import { closuresOf, linksOf, scenarioShapes } from './roadChanges.js';
import { FLOW_TONES, hexOf } from './palette.js';
import { flowTone, visibleFlowChanges } from './flowLayer.js';
import { mapSvg } from './reportScenario.js';
import { rectangleRing, ringBounds } from './geometry.js';
import { impactVerdict } from '../simulation/impact.js';

const roadsBox = (roads) => {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const f of roads) for (const [x, y] of f.geometry?.coordinates ?? []) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return { west: w, south: s, east: e, north: n };
};
export const mainLevel = (result) => (result.perDensity?.medium ? 'medium' : Object.keys(result.perDensity ?? {})[0]);
const countText = (closures, links) => [closures && `${closures} kapatma`, links && `${links} yeni yol`].filter(Boolean).join(' + ');

// Aktarılmış alan yoksa bütün harita, yolların kutusuyla alan sayılır (motorun 'auto' sınırıyla aynı)
export function buildExperiment({ transfer, roads, buildings, regionName, settings, target, scenario, result }) {
  const { sourceGeoJson: _g, sourceRoadsGeoJson: _r, ...frozen } = transfer ?? {};
  const box = roadsBox(roads), ring = rectangleRing([box.west, box.north], [box.east, box.south]);
  const area = { ...(transfer ? frozen : { id: 'Tüm alan', kind: 'Haritanın tamamı', regionName, ring, simRing: ring, bounds: ringBounds(ring), clippedRoads: 0, marginM: 0, revision: null, regionId: null, purpose: 'Keşifsel simülasyon' }), roads, buildings };
  // Yalnız uygulanan değişiklikler sayılır (uygulanamayanlar listede kalmış olabilir)
  const closures = target === 'S2' ? 0 : scenario.closure?.items?.length ?? closuresOf(settings).length, links = target === 'S1' ? 0 : scenario.connector?.items?.length ?? linksOf(settings).length;
  const level = mainLevel(result), tt = result.perDensity[level].metrics.meanTravelTimeS, verdict = impactVerdict(result.perDensity[level], CHANGE_KIND[target]);
  return {
    name: `${area.regionName ?? regionName} · ${countText(closures, links)}`.slice(0, 160),
    summary: { region: area.regionName ?? regionName, target, closures, links, level, before: tt.s0.mean, after: tt.s1.mean, verdict: verdict?.title ?? null, tone: verdict?.tone ?? 'flat' },
    payload: { version: 1, target, settings: { ...settings, scenario: target }, area, scenario, result },
  };
}

// Rapordaki tablolar: ekranda ve indirilen dosyada aynı satırlar
const signed = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), d)}` : '—');
const pair = (m, unit, d, worse, k = 1) => {
  const ci = m.diff.ci95?.map((v) => v * k) ?? null, mean = m.diff.mean * k, sure = !!ci && (ci[0] > 0 || ci[1] < 0);
  return { before: `${fmt.dec(m.s0.mean * k, d)} ${unit}`, after: `${fmt.dec(m.s1.mean * k, d)} ${unit}`, tone: !sure ? 'flat' : (mean > 0) === worse ? 'bad' : 'good',
    diff: `${signed(mean, d)} ${unit}${sure && m.s0.mean ? ` (%${signed((100 * m.diff.mean) / m.s0.mean, 0)})` : ''}`, ci: ci ? `${signed(ci[0], d)} … ${signed(ci[1], d)}` : '—' };
};
export function metricRows(entry) {
  const m = entry?.metrics;
  if (!m) return [];
  return [
    { label: 'Ortalama yolculuk süresi', ...pair(m.meanTravelTimeS, 'sn', 1, true) },
    { label: 'Ortalama hız', ...pair(m.meanSpeedKmh, 'km/sa', 1, false) },
    { label: 'Toplam kuyruk', ...pair(m.totalQueueM, 'm', 0, true) },
    { label: 'Kuyruğu taşan sokak', ...pair(m.spillStreets, 'sokak', 1, true) },
    { label: 'Tamamlanan yolculuk', ...pair(m.completionRate, 'puan', 1, false, 100), before: `%${fmt.dec(m.completionRate.s0.mean * 100, 1)}`, after: `%${fmt.dec(m.completionRate.s1.mean * 100, 1)}` },
  ];
}

// Etkinin nereden geldiği: yalnız kapatma, yalnız yeni yol, birlikte (yalnız S3 ölçümünde ayrı ayrı vardır)
export function sourceRows(result, target, level) {
  const parts = Object.entries(result.parts ?? {}).filter(([, p]) => p[level]);
  if (!parts.length) return [];
  return [...parts.map(([k, p]) => ({ label: k === 'S1' ? 'Yalnız kapatmalar' : 'Yalnız yeni yollar', entry: p[level] })), { label: 'Birlikte', entry: result.perDensity[level] }]
    .map(({ label, entry }) => ({ label, travel: pair(entry.metrics.meanTravelTimeS, 'sn', 1, true), queue: pair(entry.metrics.totalQueueM, 'm', 0, true) }));
}

export function changeRows(result, level) {
  const c = result.changes?.[level];
  if (!c) return [];
  return [
    ...c.closures.map((x) => ({ kind: 'closed', label: x.name || `Sokak ${x.index + 1}`, length: x.lengthM, before: x.before, after: 0,
      text: x.before >= 1 ? `Buradan geçen saatte ${fmt.int(x.before)} araç başka sokaklara kaydı` : 'Zaten araç geçmiyordu' })),
    ...c.connectors.map((x) => ({ kind: 'added', label: `Yeni yol ${x.index + 1}`, length: x.lengthM, before: 0, after: x.after,
      text: x.after >= 1 ? `Saatte ${fmt.int(x.after)} araç bu yolu kullandı` : 'Araçlar bu yolu kullanmadı' })),
  ];
}
export const streetRows = (result, level, limit = 10) => [...visibleFlowChanges(result.flows?.[level]).data].sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, limit);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Yazdırılabilir / indirilebilir rapor (tek dosya; internet gerektirmez)
export function experimentHtml(rec) {
  const { payload: p } = rec, { result, area } = p, level = mainLevel(result), verdict = impactVerdict(result.perDensity[level], CHANGE_KIND[p.target]);
  const shapes = scenarioShapes(p.scenario, area.roads), { data, max } = visibleFlowChanges(result.flows?.[level]);
  const strokes = data.map((f) => ({ path: f.path, color: hexOf(FLOW_TONES[f.diff > 0 ? 'up' : 'down'][flowTone(f.diff, max)]), width: 3 }));
  const map = (extra, caption) => `<figure>${mapSvg(area.buildings, area.roads, { height: 300, ...extra })}<figcaption>${caption}</figcaption></figure>`;
  const table = (head, rows) => `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
  const changes = changeRows(result, level), sources = sourceRows(result, p.target, level), streets = streetRows(result, level, 15);
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(rec.name)}</title><style>
    body{font:13px 'Segoe UI',Arial,sans-serif;color:#172e35;max-width:900px;margin:32px auto;padding:0 24px}h1{font-size:26px;margin:6px 0 0}.sub{color:#56766c}
    h2{font-size:16px;margin-top:26px;border-bottom:1px solid #acbfb7;padding-bottom:6px}h3{font-size:13px;margin:16px 0 4px}table{border-collapse:collapse;width:100%}
    th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #d5e0db}th{color:#40705f;font-weight:600}figure{flex:1;margin:0;min-width:0}figcaption,.note{font-size:11px;color:#56766c;margin-top:4px}
    .maps{display:flex;gap:10px}.verdict{border-left:4px solid #40705f;background:#eef3f1;padding:10px 14px}svg{-webkit-print-color-adjust:exact;print-color-adjust:exact}tr,figure{break-inside:avoid}</style></head><body>
    <b style="letter-spacing:3px">GEOSIM</b><h1>${esc(rec.name)}</h1><p class="sub">${esc(p.target)} · ${esc(SCENARIO_LABELS[p.target])} · ${esc(area.regionName)} · ${esc(fmt.date(rec.created_at))}</p>
    ${verdict ? `<p class="verdict"><b>${esc(verdict.title)}</b><br>${esc(verdict.text)} (${esc(DENSITY_LABELS[level] ?? level)} yoğunluk)</p>` : ''}
    <h2>Önce ve sonra</h2><div class="maps">${map({}, 'Önce · mevcut ağ')}${map({ strokes, closure: shapes.closure.map((f) => f.geometry.coordinates), connectors: shapes.connectors }, 'Sonra · yeşil: kapalı, mor: yeni yol, kırmızı / mavi: trafiği artan / azalan sokak')}</div>
    ${changes.length ? `<h2>Yapılan değişiklikler</h2>${table(['Yol', 'Uzunluk', 'Etkisi'], changes.map((c) => [c.label, `${fmt.int(c.length)} m · ${c.kind === 'closed' ? 'kapatıldı' : 'eklendi'}`, c.text]))}` : ''}
    <h2>Trafiğe etkisi</h2>${Object.entries(result.perDensity).map(([l, d]) => `<h3>${esc(DENSITY_LABELS[l] ?? l)} yoğunluk · ${fmt.int(d.rate * 3600)} araç/saat</h3>${table(['Ölçüt', 'Önce', 'Sonra', 'Fark', '%95 güven aralığı'], metricRows(d).map((r) => [r.label, r.before, r.after, r.tone === 'flat' ? `${r.diff} · belirsiz` : r.diff, r.ci]))}`).join('')}
    ${sources.length ? `<h2>Etki nereden geliyor?</h2>${table(['Değişiklik', 'Yolculuk süresi farkı', 'Toplam kuyruk farkı'], sources.map((r) => [r.label, r.travel.diff + (r.travel.tone === 'flat' ? ' · belirsiz' : ''), r.queue.diff + (r.queue.tone === 'flat' ? ' · belirsiz' : '')]))}` : ''}
    ${streets.length ? `<h2>En çok değişen sokaklar</h2>${table(['Sokak', 'Önce (araç/sa)', 'Sonra (araç/sa)', 'Fark'], streets.map((f) => [f.name || 'Adsız sokak', fmt.int(f.s0), fmt.int(f.s1), signed(f.diff, 0)]))}` : ''}
    <p class="note">Her yoğunlukta ${esc(result.seeds)} eşleştirilmiş tekrar: önce ve sonra aynı araçlarla koşulur. Güven aralığı sıfırı içeriyorsa fark "belirsiz" sayılır. Sonuçlar modele dayanır ve göreli yorumlanmalıdır; bina ve yol verisi: OSM / Mapbox.</p></body></html>`;
}
