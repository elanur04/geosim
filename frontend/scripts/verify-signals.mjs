// Bir arşivdeki OSM trafik ışıklarını simülasyonun sinyalli kavşaklarıyla eşleştirir ve veri kapsamını raporlar.
//   node scripts/verify-signals.mjs --osm ../backend/data/analysis_runs/<id>/osm.geojson [--out rapor.md] [--geojson noktalar.geojson]
// Amaç: "ışıklar gerçek mi, modele girdi mi?" sorusunu elle (Street View) kontrol edilebilir bir listeye çevirmek.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildRoadGraph } from '../src/simulation/roadGraph.js';
import { graphOptions } from '../src/simulation/simController.js';
import { classifyJunctions, JUNCTION_DEFAULTS } from '../src/simulation/junctions.js';
import { makeProjection } from '../src/simulation/geo.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
if (!args.osm) { console.error('Kullanım: --osm osm.geojson [--out rapor.md] [--geojson noktalar.geojson]'); process.exit(1); }

const roads = JSON.parse(readFileSync(args.osm, 'utf8')).features.filter((f) => f.properties?.type === 'road');

// 1) Ham OSM ışık noktaları (yol geometrisinden; osm_nodes ile koordinat dizisi aynı sırada)
const pts = new Map();
for (const f of roads) {
  const ids = new Set((f.properties.signal_nodes ?? []).map(String));
  if (!ids.size || !Array.isArray(f.properties.osm_nodes)) continue;
  f.properties.osm_nodes.forEach((id, i) => {
    if (ids.has(String(id)) && f.geometry.coordinates[i]) pts.set(String(id), { id: String(id), lon: f.geometry.coordinates[i][0], lat: f.geometry.coordinates[i][1], ways: new Set() });
  });
  for (const id of ids) pts.get(id)?.ways.add(f.properties.name || f.properties.highway);
}

// 2) Simülasyon grafı ve kavşak denetimleri
const graph = buildRoadGraph(roads, graphOptions({ profile: 'research', laneMode: 'osm' }));
const proj = makeProjection(graph.origin.lon0, graph.origin.lat0);
const run = (signalPolicy) => classifyJunctions(graph, { signalPolicy });
const byPolicy = { osm: run('osm'), guess: run('guess'), none: run('none') };
const signals = byPolicy.osm.controls.filter((c) => c.type === 'signal');
const guessOnly = byPolicy.guess.controls.filter((c) => c.type === 'signal' && !signals.some((s) => s.key === c.key));

// 3) Her ışık noktasını en yakın sinyalli kavşağa ata (eşik: modelin kendi signalJoinM değeri)
const JOIN = JUNCTION_DEFAULTS.signalJoinM;
const j = byPolicy.osm;
// Modelin kuralı: ışığa signalJoinM içindeki graf düğümü bir kavşak kümesinin üyesiyse o küme "OSM ışığı var" sayılır;
// küme yine de en az iki faz kurulamazsa (ör. aynı yöne akan birleşme) sinyalsiz kalır.
// Düğümün denetimi classifyJunctions().nodes[i] üzerinden okunur (kuralın birebir aynısı).
const label = (ctl) => (ctl.type === 'signal' ? `K${signals.indexOf(ctl) + 1}` : ctl.type === 'priority' ? 'ana-tali kavşak' : 'eş öncelikli kavşak');
const rows = [...pts.values()].map((p) => {
  const [x, y] = proj.toXY(p.lon, p.lat);
  let nearest = Infinity;
  const touched = new Map(); // denetim -> en küçük uzaklık
  graph.nodes.forEach((n, ni) => {
    const d = Math.hypot(n.x - x, n.y - y);
    nearest = Math.min(nearest, d);
    const ctl = j.nodes[ni];
    if (d <= JOIN && ctl) touched.set(ctl, Math.min(d, touched.get(ctl) ?? Infinity));
  });
  const sig = [...touched].filter(([c]) => c.type === 'signal').sort((a, b) => a[1] - b[1]);
  const other = [...touched].filter(([c]) => c.type !== 'signal');
  const effect = sig.length ? 'sinyal' : other.length ? 'tek faz: sinyal kurulmadı' : 'kavşağa uzak: etkisiz';
  return { ...p, nearestM: nearest, sig, other, effect, control: sig.length ? signals.indexOf(sig[0][0]) + 1 : null, matched: sig.length > 0 };
});
const supportOf = (i) => rows.filter((r) => r.sig.some(([c]) => c === signals[i])).length;

const cnt = (c) => c.controls.reduce((m, x) => ((m[x.type] = (m[x.type] || 0) + 1), m), {});
const roadN = roads.length;
const drivable = roads.filter((f) => !['footway', 'path', 'cycleway', 'steps', 'pedestrian'].includes(f.properties.highway));
const dKey = (k) => drivable.filter((f) => f.properties[k] != null && f.properties[k] !== '').length;
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)} %` : '—');

const lines = [];
lines.push(`# Trafik ışığı doğrulama raporu`, '', `Kaynak: \`${args.osm}\``, '',
  '## Özet', '',
  `- OSM'de işaretli ışık düğümü: **${rows.length}**`,
  `- Bir sinyalli kavşağa ≤${JOIN} m ile eşleşen: **${rows.filter((r) => r.matched).length}**`,
  `- Yakınındaki kavşak tek fazlı olduğu için sinyal kurulmayan: **${rows.filter((r) => r.effect.startsWith('tek')).length}**`,
  `- ${JOIN} m içinde kavşak düğümü olmayan (ara blok yaya geçidi ya da dur çizgisi uzak): **${rows.filter((r) => r.effect.startsWith('kavşağa')).length}**`,
  `- Hiç OSM noktası ${JOIN} m içinde olmayan sinyalli kavşak: **${signals.filter((_, i) => !supportOf(i)).length}**`,
  `- Simülasyondaki denetimler (yalnız OSM): ${JSON.stringify(cnt(byPolicy.osm))}`,
  `- Tahmin kuralıyla eklenecek ek sinyal: **${guessOnly.length}**`,
  `- Sinyal kapalı karşılaştırma kolu: ${JSON.stringify(cnt(byPolicy.none))}`, '',
  '## Veri kapsamı (gerçek mi, varsayım mı?)', '',
  `| Alan | Etiketli yol | Oran |`, `|---|---|---|`,
  `| maxspeed (taşıt yolları) | ${dKey('maxspeed')} / ${drivable.length} | ${pct(dKey('maxspeed'), drivable.length)} |`,
  `| lanes | ${dKey('lanes') + drivable.filter((f) => f.properties['lanes:forward'] != null).length} / ${drivable.length} | ${pct(dKey('lanes'), drivable.length)} |`,
  `| name | ${dKey('name')} / ${drivable.length} | ${pct(dKey('name'), drivable.length)} |`,
  `| oneway=yes | ${drivable.filter((f) => f.properties.oneway === 'yes' || f.properties.oneway === 'true').length} / ${drivable.length} | — |`,
  `| Işık düğümü olan yol | ${roads.filter((f) => (f.properties.signal_nodes ?? []).length).length} / ${roadN} | ${pct(roads.filter((f) => (f.properties.signal_nodes ?? []).length).length, roadN)} |`, '',
  `Etiketsiz alanlar sınıf varsayılanından gelir (hız 50 km/sa, şerit \`DEFAULT_LANES\`); bu değerler gerçek ölçüm değildir.`, '',
  '## Elle kontrol listesi (Street View / uydu)', '',
  'Kontrol sütununa sahada/Street View\'de ışık var mı (✓ / ✗) ve doğru kavşakta mı yazılır.', '',
  `| # | OSM düğüm | Enlem, boylam | Yol | Modeldeki etkisi | ${JOIN} m içindeki kavşaklar | Kontrol |`, '|---|---|---|---|---|---|---|');
rows.sort((a, b) => (a.control ?? 99) - (b.control ?? 99)).forEach((r, i) => {
  const near = [...r.sig, ...r.other].map(([c, d]) => `${label(c)} ${d.toFixed(0)} m`).join(', ') || `en yakın düğüm ${r.nearestM.toFixed(0)} m`;
  lines.push(`| ${i + 1} | [${r.id}](https://www.openstreetmap.org/node/${r.id}) | ${r.lat.toFixed(5)}, ${r.lon.toFixed(5)} | ${[...r.ways].filter(Boolean).join(' / ') || '—'} | ${r.effect} | ${near} | ☐ |`);
});
lines.push('', '## Sinyalli kavşaklar', '', '| Kavşak | Merkez (enlem, boylam) | Yaklaşım | Kaynak | Destekleyen OSM noktası |', '|---|---|---|---|---|');
signals.forEach((c, i) => lines.push(`| K${i + 1} | ${c.center.lat.toFixed(5)}, ${c.center.lon.toFixed(5)} | ${c.approaches?.length ?? '—'} | ${c.source ?? 'osm'} | ${supportOf(i)} |`));
if (guessOnly.length) {
  lines.push('', '## Yalnız tahmin kuralıyla sinyal sayılacak kavşaklar (OSM\'de işaret yok)', '', '| Merkez (enlem, boylam) | Kaynak |', '|---|---|');
  guessOnly.forEach((c) => lines.push(`| ${c.center.lat.toFixed(5)}, ${c.center.lon.toFixed(5)} | ${c.source ?? 'guess'} |`));
}
const text = lines.join('\n') + '\n';
if (args.out) writeFileSync(args.out, text); else console.log(text);
if (args.geojson) {
  writeFileSync(args.geojson, JSON.stringify({ type: 'FeatureCollection', features: [
    ...rows.map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { kind: 'osm_isik', id: r.id, matched: r.matched, control: r.control, effect: r.effect, nearestM: Math.round(r.nearestM) } })),
    ...signals.map((c, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.center.lon, c.center.lat] }, properties: { kind: 'sinyalli_kavsak', name: `K${i + 1}` } })),
    ...guessOnly.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.center.lon, c.center.lat] }, properties: { kind: 'tahmin_sinyal' } })),
  ] }));
}
