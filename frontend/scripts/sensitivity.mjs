// Varsayım duyarlılığı: ana deneyin ağı, talebi ve S1/S2'si dondurulur (run-experiment.mjs buildArms);
// yalnız doğrulanmamış bir model varsayımı değiştirilerek S1−S0 ve S2−S0 farklarının yönü korunuyor mu bakılır.
//   node scripts/sensitivity.mjs --run ../backend/data/analysis_runs/<id> --out ../output/duyarlilik-t2 [--seeds 10]
// Sonuç mutlak bir doğrulama değildir: "ana bulgu bu varsayımlara dayanıklı mı" sorusunu yanıtlar.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildArms } from './run-experiment.mjs';
import { simulationOptions } from '../src/simulation/profiles.js';
import { DENSITIES, Simulation } from '../src/simulation/engine.js';
import { SEEDS } from '../src/simulation/rng.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
if (!args.run || !args.out) { console.error('Kullanım: --run analiz_klasörü --out klasör [--seeds 10]'); process.exit(1); }

const features = (p) => JSON.parse(readFileSync(p, 'utf8')).features;
const all = features(join(args.run, 'hybrid.geojson'));
const roads = features(join(args.run, 'osm.geojson')).filter((f) => f.properties?.type === 'road');
const manifest = JSON.parse(readFileSync(join(args.run, 'manifest.json'), 'utf8'));
const setup = buildArms({ roads, buildings: all.filter((f) => f.properties?.type === 'building'), ring: manifest.bounds.polygon });
const main = setup.arms.find((a) => a.arm === 'main');
const seeds = SEEDS.slice(0, Number(args.seeds ?? 10));
const base = simulationOptions({ profile: 'research' });

// Her biri tek bir varsayımı değiştirir; gerekçe rapora yazılır.
const VARIANTS = [
  { key: 'base', label: 'Ana deney (araştırma profili)', why: 'Öneri: sinyalsiz, düğüm başı 2 sn aralık, statik rota', opts: {} },
  { key: 'hw15', label: 'Kavşak aralığı 1,5 sn', why: 'Kapasiteyi belirleyen 2 sn varsayımı, −%25', opts: { nodeHeadway: 1.5 } },
  { key: 'hw25', label: 'Kavşak aralığı 2,5 sn', why: 'Kapasiteyi belirleyen 2 sn varsayımı, +%25', opts: { nodeHeadway: 2.5 } },
  { key: 'rules_none', label: 'Öncelik kuralları, ışık yok', why: 'Ana-tali / sağdan gelen / boşluk kabulü', opts: { junctionControl: 'rules', signalPolicy: 'none' } },
  { key: 'rules_osm', label: 'Öncelik kuralları + OSM ışıkları', why: 'Doğrulanan gerçek ışık konumları (faz süreleri varsayım)', opts: { junctionControl: 'rules', signalPolicy: 'osm' } },
  { key: 'rules_guess', label: 'Öncelik kuralları + OSM + tahmin ışık', why: 'OSM eksikse SUMO tls.guess benzeri tahmin', opts: { junctionControl: 'rules', signalPolicy: 'guess' } },
  { key: 'rules_osm_fixed', label: 'OSM ışıkları, sabit süreli döngü', why: 'Gerçek faz süresi bilinmiyor: uyarmalı yerine sabit 60 sn', opts: { junctionControl: 'rules', signalPolicy: 'osm', signalMode: 'fixed' } },
  { key: 'dynamic', label: 'Dinamik rota (OSM ışıkları ile)', why: 'Sürücüler tıkanıklığa göre yeniden rota seçer', opts: { junctionControl: 'rules', signalPolicy: 'osm', routing: 'dynamic' } },
];

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
// Eşleştirilmiş fark (aynı tohum) için %95 güven aralığı (t dağılımı, n ≤ 10 için tablo)
const T95 = { 1: 12.71, 2: 4.30, 3: 3.18, 4: 2.78, 5: 2.57, 6: 2.45, 7: 2.36, 8: 2.31, 9: 2.26, 10: 2.23, 15: 2.13, 20: 2.09 };
function pairedCI(d) {
  const n = d.length, m = mean(d);
  if (n < 2) return { m, lo: null, hi: null };
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1)), t = T95[n - 1] ?? 2.0;
  return { m, lo: m - t * sd / Math.sqrt(n), hi: m + t * sd / Math.sqrt(n) };
}
// Sansürlü süre (alt sınır): bitenlerin süresi + ölçüm sonunda ağda kalanların o ana kadar geçirdiği süre.
// Yalnız bitenlerin ortalaması tıkanıklıkta takılan araçları dışarıda bıraktığı için kısa görünür (hayatta kalan yanlılığı).
// Ağa girmeyi bekleyen (backlog) araçların bekleme süresi motor özetinde yok; bu yüzden bu değer de bir alt sınırdır.
function censoredTimeS(r) {
  const n = (r.completedInWindow ?? 0) + (r.inNetworkAtEnd ?? 0);
  if (!n) return null;
  return ((r.completedInWindow ?? 0) * (r.meanTravelTimeS ?? 0) + (r.inNetworkAtEnd ?? 0) * (r.meanUnfinishedInNetworkS ?? 0)) / n;
}
const verdict = (ci) => (ci.lo == null ? '?' : ci.lo > 0 ? 'artış' : ci.hi < 0 ? 'azalış' : 'belirsiz');

const results = [];
const t0 = Date.now();
for (const v of VARIANTS) {
  for (const [density, rate] of Object.entries(DENSITIES)) {
    const by = {};
    for (const sc of ['S0', 'S1', 'S2']) {
      const s = setup.scenarios[sc];
      if (!s) continue;
      by[sc] = seeds.map((seed) => new Simulation(s.graph, main.weights, { ...base, ...v.opts, demandGraph: s.demandGraph ?? s.graph, rate, seed, warmup: 60, measure: 300 }).run());
    }
    const row = { variant: v.key, density };
    for (const sc of ['S0', 'S1', 'S2']) {
      if (!by[sc]) continue;
      row[sc] = { tt: mean(by[sc].map((r) => r.meanTravelTimeS ?? NaN)), done: mean(by[sc].map((r) => r.completionRate ?? NaN)), gridlock: by[sc].filter((r) => r.gridlock).length };
    }
    for (const sc of ['S1', 'S2']) {
      if (!by[sc]) continue;
      const d = seeds.map((_, i) => by[sc][i].meanTravelTimeS - by.S0[i].meanTravelTimeS).filter(Number.isFinite);
      const dc = seeds.map((_, i) => by[sc][i].completionRate - by.S0[i].completionRate).filter(Number.isFinite);
      const dcs = seeds.map((_, i) => censoredTimeS(by[sc][i]) - censoredTimeS(by.S0[i])).filter(Number.isFinite);
      const cs = pairedCI(dcs);
      row[`d${sc}`] = { ...pairedCI(d), verdict: verdict(pairedCI(d)), dDone: mean(dc), cens: { ...cs, verdict: verdict(cs) } };
    }
    results.push(row);
    process.stdout.write(`${v.key} ${density} bitti (${((Date.now() - t0) / 1000).toFixed(0)} sn)\n`);
  }
}

// Rapor
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—');
const pc = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)} %` : '—');
const ci = (c) => (c ? `${c.m >= 0 ? '+' : ''}${f1(c.m)} [${f1(c.lo)}, ${f1(c.hi)}] → **${c.verdict}**` : '—');
const L = ['# Varsayım duyarlılığı · ' + manifest.id, '',
  `Ağ, talep (hibrit, kat medyanı) ve S1/S2 ana deneyle aynıdır; her satır tek bir varsayımı değiştirir. ${seeds.length} tohum, 60 sn ısınma + 300 sn ölçüm.`,
  'Fark = senaryo − S0 ortalama yolculuk süresi (sn), aynı tohumla eşleştirilmiş, %95 güven aralığı. "belirsiz": aralık sıfırı kapsıyor.',
  'Tamamlanma oranı farklıysa süre farkı yanıltıcı olabilir (yalnız bitiren araçlar sayılır); bu yüzden Δ tamamlanma ve "sansürlü" süre (ölçüm sonunda ağda kalan araçların geçirdiği süre de dahil, alt sınır) da verilir.', '',
  '| Varsayım | Yoğunluk | S0 süre (sn) | S0 tamamlanma | S1 − S0 | S1 − S0 sansürlü | Δ tamaml. S1 | S2 − S0 | S2 − S0 sansürlü | Δ tamaml. S2 | Kilit (S0/S1/S2) |', '|---|---|---|---|---|---|---|---|---|---|---|'];
for (const r of results) {
  const v = VARIANTS.find((x) => x.key === r.variant);
  L.push(`| ${v.label} | ${r.density} | ${f1(r.S0?.tt)} | ${pc(r.S0?.done)} | ${ci(r.dS1)} | ${ci(r.dS1?.cens)} | ${pc(r.dS1?.dDone)} | ${ci(r.dS2)} | ${ci(r.dS2?.cens)} | ${pc(r.dS2?.dDone)} | ${[r.S0, r.S1, r.S2].map((x) => x?.gridlock ?? '—').join('/')} |`);
}
L.push('', '## Yön tutarlılığı', '');
for (const [metric, pick] of [['Yalnız biten yolculuklar', (d) => d?.verdict], ['Sansürlü süre', (d) => d?.cens?.verdict]]) {
  L.push(`### ${metric}`, '');
  for (const sc of ['S1', 'S2']) for (const density of Object.keys(DENSITIES)) {
    const b = pick(results.find((r) => r.variant === 'base' && r.density === density)?.[`d${sc}`]);
    const others = results.filter((r) => r.variant !== 'base' && r.density === density).map((r) => [r.variant, pick(r[`d${sc}`])]);
    const same = others.filter(([, x]) => x === b).length;
    L.push(`- ${sc}, ${density}: ana deney **${b}**; ${others.length} varyanttan ${same} tanesi aynı sonuç. Farklı olanlar: ${others.filter(([, x]) => x !== b).map(([k, x]) => `${k} (${x})`).join(', ') || 'yok'}`);
  }
  L.push('');
}
L.push('', '## Varsayımların gerekçesi', '', '| Anahtar | Açıklama | Gerekçe |', '|---|---|---|', ...VARIANTS.map((v) => `| ${v.key} | ${v.label} | ${v.why} |`));
mkdirSync(args.out, { recursive: true });
writeFileSync(join(args.out, 'duyarlilik.md'), L.join('\n') + '\n');
writeFileSync(join(args.out, 'duyarlilik.json'), JSON.stringify({ run_id: manifest.id, seeds, variants: VARIANTS, results }, null, 2));
console.log(`Yazıldı: ${join(args.out, 'duyarlilik.md')}`);
