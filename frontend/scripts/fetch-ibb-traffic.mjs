// İBB Açık Veri "Saatlik Trafik Yoğunluk Veri Seti"nden bir pencereye düşen geohash hücrelerinin saatlik hızlarını çeker
// ve saat başına özet çıkarır (yalnız hafta içi). Çıktı kalibrasyonun girdisidir (calibrate-ibb.mjs).
//   node scripts/fetch-ibb-traffic.mjs --ring halka.json | --bbox s,w,n,e  --out src/simulation/data/ibb-t2.json [--months 4]
// Kaynak: https://data.ibb.gov.tr/dataset/hourly-traffic-density-data-set (aylık CSV, CKAN datastore API)
// Not: hızlar araç içi konum (GPS) örneklerinden; NUMBER_OF_VEHICLES gerçek hacim değil örneklenen araç sayısıdır,
// bu yüzden yalnız saatlik GÖRELİ profil olarak kullanılır.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const API = 'https://data.ibb.gov.tr/api/3/action';
const UA = { 'User-Agent': 'geosim-research-client/1.0' };
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function geohash(lat, lon, precision = 6) {
  const la = [-90, 90], lo = [-180, 180];
  let even = true, bit = 0, v = 0, out = '';
  while (out.length < precision) {
    const r = even ? lo : la, x = even ? lon : lat, m = (r[0] + r[1]) / 2;
    if (x >= m) { v = v * 2 + 1; r[0] = m; } else { v *= 2; r[1] = m; }
    even = !even;
    if (++bit === 5) { out += B32[v]; bit = 0; v = 0; }
  }
  return out;
}

// Hücrenin sınırları (güney, batı, kuzey, doğu)
export function geohashBounds(hash) {
  const la = [-90, 90], lo = [-180, 180];
  let even = true;
  for (const ch of hash) {
    const v = B32.indexOf(ch);
    for (let b = 4; b >= 0; b--) {
      const r = even ? lo : la, m = (r[0] + r[1]) / 2;
      if ((v >> b) & 1) r[0] = m; else r[1] = m;
      even = !even;
    }
  }
  return { south: la[0], north: la[1], west: lo[0], east: lo[1] };
}
const overlap = (a, b) => Math.max(0, Math.min(a.north, b.north) - Math.max(a.south, b.south)) * Math.max(0, Math.min(a.east, b.east) - Math.max(a.west, b.west));

// Pencereyi örten 6 haneli hücreler (hücre ~0,0055° × 0,011°; ızgarayı yarım hücre adımla tarar)
export function cellsFor({ south, west, north, east }) {
  const set = new Set();
  for (let lat = south; lat <= north + 1e-9; lat += 0.0025) for (let lon = west; lon <= east + 1e-9; lon += 0.005) set.add(geohash(Math.min(lat, north), Math.min(lon, east)));
  return [...set];
}

async function getJson(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(90000) });
      if (r.ok) return await r.json();
    } catch { /* yeniden dene */ }
    await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  throw new Error(`İstek başarısız: ${url.slice(0, 120)}`);
}

const quantile = (s, q) => { if (!s.length) return null; const p = (s.length - 1) * q, lo = Math.floor(p); return s[lo] + (s[Math.ceil(p)] - s[lo]) * (p - lo); };

async function main() {
  let box;
  if (args.bbox) { const [south, west, north, east] = args.bbox.split(',').map(Number); box = { south, west, north, east }; }
  else if (args.ring) {
    const ring = JSON.parse(readFileSync(args.ring, 'utf8'));
    box = { south: Math.min(...ring.map((p) => p[1])), north: Math.max(...ring.map((p) => p[1])), west: Math.min(...ring.map((p) => p[0])), east: Math.max(...ring.map((p) => p[0])) };
  } else throw new Error('--bbox s,w,n,e ya da --ring gerekli');
  if (!args.out) throw new Error('--out gerekli');
  const cells = cellsFor(box);
  const pkg = await getJson(`${API}/package_show?id=hourly-traffic-density-data-set`);
  const months = Number(args.months ?? 4);
  const resources = pkg.result.resources.filter((r) => r.datastore_active).slice(-months);
  console.log(`Hücreler: ${cells.map((c) => `${c} (%${Math.round(100 * overlap(geohashBounds(c), box) / ((box.north - box.south) * (box.east - box.west)))})`).join(', ')} · aylar: ${resources.map((r) => r.name).join(' | ')}`);

  const rows = [];
  for (const res of resources) for (const cell of cells) {
    const url = `${API}/datastore_search?resource_id=${res.id}&limit=2000&filters=${encodeURIComponent(JSON.stringify({ GEOHASH: cell }))}`;
    const recs = (await getJson(url)).result.records;
    for (const r of recs) rows.push({ cell, t: r.DATE_TIME, speed: Number(r.AVERAGE_SPEED), n: Number(r.NUMBER_OF_VEHICLES) });
    console.log(`  ${res.name} · ${cell}: ${recs.length} kayıt`);
  }
  // Yalnız hafta içi (Pzt–Cum); resmi tatiller ayrıca ayıklanmaz
  const weekday = rows.filter((r) => { const d = new Date(r.t.replace(' ', 'T') + 'Z').getUTCDay(); return d >= 1 && d <= 5; });
  // Hücre ağırlığı = pencereyle örtüşen alan payı; her hücrenin saatlik medyanı bu payla ortalanır.
  // (Komşu hücredeki hızlı ana yol pencerenin hızını yükseltmesin diye kayıtlar havuzlanmaz.)
  const area = (box.north - box.south) * (box.east - box.west);
  const cellInfo = cells.map((c) => ({ cell: c, bounds: geohashBounds(c), weight: overlap(geohashBounds(c), box) / area }));
  const hours = [];
  for (let h = 0; h < 24; h++) {
    let wSum = 0, sp = 0, p25 = 0, p75 = 0, nn = 0, records = 0;
    const perCell = {};
    for (const ci of cellInfo) {
      const x = weekday.filter((r) => r.cell === ci.cell && Number(r.t.slice(11, 13)) === h && Number.isFinite(r.speed));
      if (!x.length || !ci.weight) continue;
      const s = x.map((r) => r.speed).sort((a, b) => a - b), n = x.map((r) => r.n).sort((a, b) => a - b);
      perCell[ci.cell] = quantile(s, 0.5);
      wSum += ci.weight; sp += ci.weight * quantile(s, 0.5); p25 += ci.weight * quantile(s, 0.25); p75 += ci.weight * quantile(s, 0.75); nn += ci.weight * quantile(n, 0.5); records += x.length;
    }
    hours.push({ hour: h, records, speedMedianKmh: wSum ? sp / wSum : null, speedP25Kmh: wSum ? p25 / wSum : null, speedP75Kmh: wSum ? p75 / wSum : null, probeVehiclesMedian: wSum ? nn / wSum : null, perCellMedianKmh: perCell });
  }
  const peakN = Math.max(...hours.map((h) => h.probeVehiclesMedian ?? 0)) || 1;
  hours.forEach((h) => { h.relativeVolume = h.probeVehiclesMedian == null ? null : h.probeVehiclesMedian / peakN; });
  const out = {
    source: 'İBB Açık Veri · Saatlik Trafik Yoğunluk Veri Seti (hourly-traffic-density-data-set)',
    url: 'https://data.ibb.gov.tr/dataset/hourly-traffic-density-data-set',
    fetchedAt: new Date().toISOString(), window: box, cells: cellInfo, months: resources.map((r) => r.name), weekdaysOnly: true,
    note: 'Hız: GPS örneklerinin ortalaması (km/sa). relativeVolume: örneklenen araç sayısının zirveye oranı; gerçek hacim değildir.',
    hours,
  };
  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, JSON.stringify(out, null, 2) + '\n');
  for (const h of hours) console.log(`${String(h.hour).padStart(2, '0')}:00  ${Object.entries(h.perCellMedianKmh).map(([c, v]) => `${c} ${v}`).join(' · ')}  →  hız ${h.speedMedianKmh?.toFixed(1)} km/sa [${h.speedP25Kmh?.toFixed(0)}–${h.speedP75Kmh?.toFixed(0)}]  göreli hacim ${h.relativeVolume?.toFixed(2)}  (${h.records} kayıt)`);
}

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
