import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import MapPreview from '../app/MapPreview';
import { Button, Field, Panel, downloadFile } from '../app/ui';
import { DENSITY_LABELS, MEASURE_S, SCENARIO_LABELS, STUDY_DENSITIES, WARMUP_S, fmt } from '../app/constants';
import { runsToCsv, scenarioSummary } from '../app/batchStats';
import { IDM_DEFAULTS } from '../simulation/idm';
import { SEEDS } from '../simulation/rng';
import { ROUTING_DEFAULTS } from '../simulation/engine';
import { DEFAULT_EXTERNAL_SHARE } from '../simulation/demand';
import { DEFAULT_LANES } from '../simulation/roadGraph';
import { JUNCTION_DEFAULTS } from '../simulation/junctions';
import { applyProfile } from '../simulation/profiles';
import { armComparison, beforeAfter, mapSvg, scenarioGeometry } from '../app/reportScenario';

const SECTIONS = [
  ['map', 'Harita ve seçili alan'], ['sources', 'Veri kaynakları ve eksik kapsam'], ['accuracy', 'OSM / YZ / hibrit doğruluk'],
  ['scenarios', 'Senaryo ve yoğunluk karşılaştırması'], ['sensitivity', 'Duyarlılık analizleri'], ['repro', 'Performans ve tekrar üretim bilgisi'],
];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function buildManifest(ws) {
  // Tamamlanmış batch varsa değişmez snapshot'ı kullan; sonradan değişen canlı ayarlar eski manifesti bozmasın (QA-19)
  const snap = ws.batch.snapshot;
  const t = snap?.area ?? ws.transfer;
  const simCfg = snap?.simSettings ?? applyProfile({
    floorsMode: ws.sim.settings.floorsMode,
    closeWayId: ws.sim.settings.closeWayId ?? null,
    profile: ws.sim.settings.profile,
    routing: ws.sim.settings.routing,
    laneMode: ws.sim.settings.laneMode,
    junctionControl: ws.sim.settings.junctionControl,
    signalPolicy: ws.sim.settings.signalPolicy,
    signalMode: ws.sim.settings.signalMode,
    signalCycle: ws.sim.settings.signalCycle,
    protectedLeft: ws.sim.settings.protectedLeft,
    signalOverrides: ws.sim.settings.signalOverrides,
    densities: STUDY_DENSITIES,
    seeds: SEEDS,
  });
  // Kapatma: sokak parçasının adı, kimliği, uzunluğu ve kapatılan kenarlar (çizgiler rapora yazılmaz)
  const closureInfo = ws.batch.scenarios?.S1?.closure ?? ws.sim.report?.scenarios?.S1?.closure ?? null;
  const resolvedClosure = closureInfo ? { id: closureInfo.id ?? closureInfo.wayId, name: closureInfo.name ?? null, highway: closureInfo.highway ?? null, length_m: closureInfo.lengthM ?? null,
    route_share: closureInfo.routeShare ?? null, rank: closureInfo.rank ?? null, manual: !!closureInfo.manual, edge_ids: closureInfo.edgeIds ?? null,
    streets: closureInfo.items?.map(c => ({ id: c.id, name: c.name, length_m: c.lengthM, edge_ids: c.edgeIds })) ?? null } : (simCfg.closeWayId ?? null);
  const resolvedConnector = ws.batch.scenarios?.S2?.connector ?? ws.sim.report?.scenarios?.S2?.connector ?? null;
  return {
    generated_at: new Date().toISOString(), app: 'GeoSim araştırma prototipi',
    batch_id: ws.batch.batchId ?? null,
    config_hash: ws.batch.configHash ?? null,
    mode: snap?.mode ?? (ws.transfer?.purpose?.startsWith('Bilimsel') ? 'scientific' : 'exploratory'),
    region: {
      name: snap?.regionName ?? ws.regionName,
      saved_id: snap?.regionId ?? ws.editor.region?.id ?? null,
      revision: snap?.revision ?? ws.editor.region?.revision ?? null,
    },
    area: snap?.area ?? (ws.transfer ? { id: ws.transfer.id, kind: ws.transfer.kind, ring: ws.transfer.ring, sim_ring: ws.transfer.simRing ?? ws.transfer.ring, context_margin_m: ws.transfer.marginM ?? 0, revision: ws.transfer.revision, transferred_at: ws.transfer.at, purpose: ws.transfer.purpose, buildings: ws.transfer.buildings.length, roads: ws.transfer.roads.length, clipped_roads: ws.transfer.clippedRoads } : null),
    analysis: ws.meta || snap ? {
      run_id: snap?.sourceRun ?? ws.meta?.analysis_run_id ?? null,
      source: ws.meta?.source ?? null,
      osm_layer_source: snap?.osmLayer ?? ws.meta?.osm_layer_source ?? null,
      osm_timestamp: ws.meta?.osm_timestamp ?? null,
      model_provider: snap?.model?.provider ?? ws.meta?.model_provider ?? null,
      model_threshold: snap?.model?.threshold ?? null,
      weights_sha256: snap?.model?.weights_sha256 ?? null,
      model_id: ws.meta?.model_id ?? null,
      pipeline_version: ws.meta?.pipeline_version ?? null,
      tiles: ws.meta?.tiles ?? null,
      failed_tiles: snap?.failedTiles ?? ws.meta?.failed_tiles ?? 0,
      osm_offset_m: ws.meta?.osm_offset_m ?? null,
    } : null,
    simulation: {
      idm: IDM_DEFAULTS, dt_s: 0.1, warmup_s: WARMUP_S, measure_s: MEASURE_S,
      densities_veh_per_s: simCfg.densities ?? STUDY_DENSITIES,
      seeds: simCfg.seeds ?? SEEDS,
      profile: simCfg.profile ?? null,
      snap_tolerance_m: simCfg.snapToleranceM ?? null,
      floors_mode: simCfg.floorsMode,
      routing: { mode: simCfg.routing, ...ROUTING_DEFAULTS, external_share: simCfg.externalShare ?? DEFAULT_EXTERNAL_SHARE },
      lanes: { mode: simCfg.laneMode, default_lanes_per_direction: DEFAULT_LANES },
      junctions: {
        mode: simCfg.junctionControl,
        ...JUNCTION_DEFAULTS,
        ...(simCfg.signalPolicy != null ? { signalPolicy: simCfg.signalPolicy } : {}),
        ...(simCfg.signalMode != null ? { signalMode: simCfg.signalMode } : {}),
        ...(simCfg.signalCycle != null ? { cycle: simCfg.signalCycle } : {}),
        ...(simCfg.protectedLeft != null ? { protectedLeft: simCfg.protectedLeft } : {}),
        ...(simCfg.signalOverrides && Object.keys(simCfg.signalOverrides).length ? { signalOverrides: simCfg.signalOverrides } : {}),
        counts: ws.sim.report?.junctions ?? null,
      },
      closure_way: resolvedClosure,
      connector: resolvedConnector,
      graph: ws.batch.graph ?? ws.sim.report?.graph ?? null,
      demand: ws.batch.demand ?? ws.sim.report?.demand ?? null,
    },
    experiments: {
      main_source: 'original_osm',
      main_runs: ws.batch.runs.length,
      hybrid_runs: ws.hybridBatch?.runs.length ?? 0,
      floors_one_runs: ws.floorsBatch.runs.length,
      started_at: ws.batch.startedAt,
      finished_at: ws.batch.finishedAt,
    },
    evaluation: ws.evaluation ? { run_id: ws.evaluation.runId, at: ws.evaluation.at, methods: ws.evaluation.report.methods,
      hybrid_minus_osm_f1_pp: ws.evaluation.report.hybrid_minus_osm_f1_pp, hybrid_minus_ai_f1_pp: ws.evaluation.report.hybrid_minus_ai_f1_pp,
      paired_ci95_pp: ws.evaluation.report.paired_ci95_pp ?? null, paired_ci95_hybrid_minus_ai_pp: ws.evaluation.report.paired_ci95_hybrid_minus_ai_pp ?? null } : null,
    _areaRef: t ? t.id : null,
  };
}

const signed = v => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), 1)}` : '—');
const mapData = ws => ({ buildings: ws.transfer?.buildings ?? ws.buildings, roads: ws.transfer?.roads ?? ws.roads });

// Öncesi / sonrası: iki harita yan yana ve yoğunluk başına ölçümler. İndirilen rapor ve ekran aynı içeriği kullanır.
function beforeAfterHtml(ws) {
  const { buildings, roads } = mapData(ws);
  const scenarios = scenarioGeometry(ws.batch.runs.length ? ws.batch.scenarios : null, ws.sim.report?.scenarios);
  if (!scenarios.length) return '<p>Henüz kapatılan sokak ya da yeni yol yok.</p>';
  return scenarios.map(s => {
    const rows = beforeAfter(ws.batch.runs, s.key);
    const maps = `<div style="display:flex;gap:10px"><figure style="flex:1;margin:0">${mapSvg(buildings, roads)}<figcaption>Öncesi · mevcut ağ</figcaption></figure>`
      + `<figure style="flex:1;margin:0">${mapSvg(buildings, roads, s)}<figcaption>Sonrası · ${esc(s.title)}</figcaption></figure></div>`;
    const table = rows.length
      ? `<table><tr><th>Yoğunluk</th><th>Süre (sn)</th><th>Fark (%95 GA)</th><th>Hız (km/sa)</th><th>Tamamlanma</th></tr>${rows.map(r => `<tr><td>${esc(DENSITY_LABELS[r.density] ?? r.density)}</td>`
        + `<td>${fmt.dec(r.travel.before, 1)} → ${fmt.dec(r.travel.after, 1)}</td>`
        + `<td>${signed(r.diff.mean)} sn${r.diff.ci95 ? ` (${signed(r.diff.ci95[0])} … ${signed(r.diff.ci95[1])})` : ''}</td>`
        + `<td>${fmt.dec(r.speed.before, 1)} → ${fmt.dec(r.speed.after, 1)}</td><td>${fmt.pct(r.completion.before)} → ${fmt.pct(r.completion.after)}</td></tr>`).join('')}</table>`
      : '<p>Bu senaryo için deney koşusu yok; Deney merkezinden çalıştırın.</p>';
    return `<h3>${esc(s.key)} · ${esc(s.title)}</h3>${maps}${table}`;
  }).join('');
}

const diffText = d => `${signed(d.mean)} sn${d.ci95 ? ` (${signed(d.ci95[0])} … ${signed(d.ci95[1])})` : ''}`;
const ppText = (v, ci) => (Number.isFinite(v) ? `${signed(v)} puan${ci ? ` (%95 GA ${signed(ci[0])} … ${signed(ci[1])})` : ''}` : '—');

function sensitivityHtml(ws) {
  const arms = [['Hibrit harita (OSM + YZ)', ws.hybridBatch?.runs ?? []], ['Tüm binalarda kat = 1', ws.floorsBatch.runs]];
  return arms.map(([title, runs]) => {
    const rows = armComparison(ws.batch.runs, runs);
    const body = rows.length
      ? `<table><tr><th>Yoğunluk</th><th>Seyahat süresi farkı: kol − ana (%95 GA)</th><th>Eşleşen koşu</th></tr>${rows.map(r => `<tr><td>${esc(DENSITY_LABELS[r.density] ?? r.density)}</td><td>${diffText(r.diff)}</td><td>${r.diff.n}</td></tr>`).join('')}</table>`
      : `<p>${runs.length ? 'Karşılaştırma için ana deneyin S0 koşuları gerekli.' : 'Bu kol henüz çalıştırılmadı.'}</p>`;
    return `<h3>${esc(title)} · ${runs.length} / 30 koşu</h3>${body}`;
  }).join('');
}

function reportHtml(ws, include, kind) {
  const m = buildManifest(ws);
  const sum = scenarioSummary(ws.batch.runs);
  const row = (k, v) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`;
  const parts = [`<h1>${esc(kind)}</h1><p class="sub">${esc(ws.regionName)}${m.area ? ` / ${esc(m.area.id)}` : ''} · ${new Date().toLocaleDateString('tr-TR')}</p>`];
  if (include.map) parts.push(`<h2>Harita ve seçili alan</h2>${mapSvg(mapData(ws).buildings, mapData(ws).roads, { height: 320 })}<table>${row('Bölge', ws.regionName)}${row('Alan', m.area ? `${m.area.id} · ${m.area.kind}` : 'Seçilmedi')}${row('Bina / yol', m.area ? `${m.area.buildings} / ${m.area.roads}` : `${ws.counts.building} / ${ws.counts.road}`)}${row('Harita sürümü', fmt.version(m.area?.revision ?? m.region.revision))}</table>`);
  if (include.sources) parts.push(`<h2>Veri kaynakları</h2><table>${row('Bina katmanı', m.analysis?.osm_layer_source === 'original_osm' ? 'Özgün OSM' : 'Yedek vektör (Mapbox)')}${row('OSM zaman damgası', m.analysis?.osm_timestamp ?? '—')}${row('Model', `${m.analysis?.model_provider ?? '—'} · ${m.analysis?.model_id ?? ''}`)}${row('Eksik karo', m.analysis ? `${m.analysis.failed_tiles} / ${m.analysis.tiles}` : '—')}${row('Arşiv kaydı', m.analysis?.run_id ?? '—')}</table>`);
  if (include.accuracy) parts.push(`<h2>Doğruluk</h2>${m.evaluation ? `<table>${Object.entries(m.evaluation.methods).map(([k, v]) => row(`${k.toUpperCase()} F1`, `${(v.f1 * 100).toFixed(1)} (TP ${v.tp} / FP ${v.fp} / FN ${v.fn})`)).join('')}${row('Hibrit − OSM', ppText(m.evaluation.hybrid_minus_osm_f1_pp, m.evaluation.paired_ci95_pp))}${row('Hibrit − YZ', ppText(m.evaluation.hybrid_minus_ai_f1_pp, m.evaluation.paired_ci95_hybrid_minus_ai_pp))}</table>` : '<p>Bağımsız referansla ölçüm henüz yapılmadı.</p>'}`);
  if (include.scenarios) parts.push(`<h2>Senaryo karşılaştırması</h2>${ws.batch.runs.length ? `<table><tr><th>Senaryo</th><th>Seyahat (sn)</th><th>Hız (km/sa)</th><th>Tamamlanma</th><th>Koşu</th></tr>${Object.entries(sum).map(([k, s]) => `<tr><td>${k} · ${esc(SCENARIO_LABELS[k])}</td><td>${fmt.int(s.travel)}</td><td>${fmt.dec(s.speed, 1)}</td><td>${fmt.pct(s.completion)}</td><td>${s.n}</td></tr>`).join('')}</table>` : '<p>Deney koşusu yok.</p>'}`);
  if (include.scenarios) parts.push(`<h2>Senaryo öncesi ve sonrası</h2>${beforeAfterHtml(ws)}`);
  if (include.sensitivity) parts.push(`<h2>Duyarlılık</h2><p>Ana deney yalnız özgün OSM binalarıyla koşulur; aşağıdaki kollar onunla karşılaştırılır.</p>${sensitivityHtml(ws)}<p>Yoğunluk düzeyleri (araç/sn): ${esc(Object.entries(STUDY_DENSITIES).map(([k, v]) => `${DENSITY_LABELS[k]} ${v}`).join(' · '))}</p>`);
  if (include.repro) parts.push(`<h2>Tekrar üretim</h2><pre>${esc(JSON.stringify(m.simulation, null, 2))}</pre>`);
  parts.push('<p class="warn">Model saha verisiyle kalibre edilmemiştir; karşılaştırmalar göreli olarak yorumlanır. Kaynaklar, varsayımlar ve eksik veriler rapora eklenmiştir.</p>');
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>GeoSim raporu</title><style>
    body{font:13px 'Segoe UI',Arial,sans-serif;color:#172e35;max-width:800px;margin:32px auto;padding:0 24px}h1{font-size:30px;margin:0}
    .sub{color:#56766c}h2{font-size:16px;margin-top:28px;border-bottom:1px solid #acbfb7;padding-bottom:6px}
    table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #d5e0db}th{color:#50816f;font-weight:500}
    h3{font-size:13px;margin:18px 0 8px}figcaption{font-size:10px;color:#56766c;margin:4px 0 8px}svg{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    pre{background:#eef3f1;padding:12px;font-size:11px;overflow:auto}.warn{font-size:11px;color:#688078;margin-top:28px}</style></head>
    <body><div style="letter-spacing:3px;font-weight:700">GEOSIM</div>${parts.join('')}</body></html>`;
}

export default function Screen16Report() {
  const ws = useWorkspace();
  const [kind, setKind] = useState('Proje değerlendirme raporu');
  const [format, setFormat] = useState('pdf+csv');
  const [include, setInclude] = useState(Object.fromEntries(SECTIONS.map(([k]) => [k, true])));
  const t = ws.transfer;
  const previewB = t?.buildings ?? ws.buildings, previewR = t?.roads ?? ws.roads;
  const runs = ws.batch.runs.length;
  const sensitivityRuns = (ws.hybridBatch?.runs?.length ?? 0) + ws.floorsBatch.runs.length;
  const totalRuns = runs + sensitivityRuns;
  const scenarios = useMemo(() => new Set(ws.batch.runs.map(r => r.scenario)).size || 3, [ws.batch.runs]);

  const exportGeo = () => {
    const features = t ? [...t.buildings, ...t.roads] : ws.geoJson?.features ?? [];
    if (!features.length) { ws.notify('Dışa aktarılacak harita yok.', 'error'); return; }
    const clean = features.map(f => ({ ...f, properties: Object.fromEntries(Object.entries(f.properties).filter(([k]) => !k.startsWith('_'))) }));
    downloadFile(`${(t?.id ?? 'calisma-alani').toLowerCase()}.geojson`, JSON.stringify({ type: 'FeatureCollection', features: clean, meta: buildManifest(ws).area }, null, 2), 'application/geo+json');
  };
  const exportCsv = () => {
    const allRuns = [
      ...ws.batch.runs.map(r => ({ arm: 'main', ...r })),
      ...(ws.hybridBatch?.runs ?? []).map(r => ({ arm: 'hybrid', ...r })),
      ...ws.floorsBatch.runs.map(r => ({ arm: 'floors_one', ...r })),
    ];
    if (!allRuns.length) { ws.notify('Henüz deney koşusu yok; Deney merkezinden çalıştırın.', 'error'); return; }
    downloadFile('kosu-sonuclari.csv', '\uFEFF' + runsToCsv(allRuns), 'text/csv');
  };
  const exportManifest = () => downloadFile('veri-manifesti.json', JSON.stringify(buildManifest(ws), null, 2), 'application/json');
  const preparePackage = () => {
    const html = reportHtml(ws, include, kind);
    if (format.startsWith('pdf')) {
      const win = window.open('', '_blank');
      if (win) { win.document.write(html); win.document.close(); setTimeout(() => win.print(), 400); }
      else downloadFile('geosim-rapor.html', html, 'text/html');
    } else downloadFile('geosim-rapor.html', html, 'text/html');
    if (format.includes('csv') && totalRuns) exportCsv();
    if (format.includes('json')) exportManifest();
  };

  return (
    <div className="gs-cols report">
      <div>
        <Panel title="Rapor kapsamı">
          <Field label="Rapor türü">
            <select className="gs-input" value={kind} onChange={e => setKind(e.target.value)}>
              <option>Proje değerlendirme raporu</option><option>Senaryo karşılaştırma özeti</option><option>Veri ve yöntem ekleri</option>
            </select>
          </Field>
          <Field label="Çalışma / deney">
            <input className="gs-input" readOnly value={`${ws.regionName}${t ? ` ${t.id}` : ''} / ${runs ? `${runs} koşuluk deney paketi` : 'deney yok'}`} />
          </Field>
          {SECTIONS.map(([k, label]) => (
            <label key={k} className="gs-checkbox"><input type="checkbox" checked={include[k]} onChange={e => setInclude(s => ({ ...s, [k]: e.target.checked }))} />{label}</label>
          ))}
          <hr />
          <Field label="Çıktı biçimi">
            <select className="gs-input" value={format} onChange={e => setFormat(e.target.value)}>
              <option value="pdf+csv">PDF raporu + CSV sonuçlar</option><option value="pdf">Yalnızca PDF raporu</option>
              <option value="html+csv+json">HTML raporu + CSV + manifest</option>
            </select>
          </Field>
          <Button primary block onClick={preparePackage}>Dışa aktarma paketi hazırla</Button>
          <p className="gs-footnote">PDF, tarayıcının yazdırma penceresinden "PDF olarak kaydet" ile oluşturulur.</p>
        </Panel>
        <Panel title="Ayrı veri çıktıları">
          <div className="gs-buttonrow" style={{ marginTop: 0 }}>
            <Button onClick={exportGeo}>Harita / GeoJSON</Button>
            <Button disabled={!totalRuns} onClick={exportCsv}>Koşu tablosu / CSV</Button>
            <Button onClick={exportManifest}>Manifest / JSON</Button>
          </div>
        </Panel>
      </div>
      <div>
      <div className="gs-reportpaper">
        <div className="gs-paperhead"><b>GEOSIM</b><span>ARAŞTIRMA ÖNİZLEMESİ</span></div>
        <small>KENTSEL HARİTALAMA VE TRAFİK AKIŞI</small>
        <h2>Bir alan.<br />{scenarios === 3 ? 'Üç' : scenarios} farklı senaryo.</h2>
        <p>{ws.regionName}{t ? ` / ${t.id}` : ''} · Sürüm {fmt.version(t?.revision ?? ws.editor.region?.revision).replace('v', '')}</p>
        <p>{new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <div className="gs-paper-map"><MapPreview buildings={previewB} roads={previewR} theme="vector" ring={t?.ring} /></div>
        <div className="gs-paperstats">
          <div><strong>{scenarios} × {runs ? new Set(ws.batch.runs.map(r => r.density)).size : 3}</strong><span>Senaryo × yoğunluk</span></div>
          <div><strong>{totalRuns ? `${runs} + ${sensitivityRuns}` : '90 + 60'}</strong><span>{totalRuns ? 'Tamamlanan koşu' : 'Planlanan koşu'}</span></div>
          <div style={{ textAlign: 'right' }}><strong>%95</strong><span>Güven aralığı</span></div>
        </div>
        <div className="gs-paperwarning">{runs ? 'Ölçülen koşu sonuçları' : 'Henüz deney sonucu yok'} · Model saha verisiyle kalibre edilmemiştir. Karşılaştırmalar göreli etki olarak yorumlanır.</div>
        <div className="gs-paperfoot"><span>Kaynaklar, varsayımlar ve eksik veriler rapora eklenir.</span><span>01 / {Object.values(include).filter(Boolean).length + 2}</span></div>
      </div>
      {include.scenarios && <div className="gs-reportpaper gs-beforeafter" style={{ marginTop: 16 }} dangerouslySetInnerHTML={{ __html: `<h2>Senaryo öncesi ve sonrası</h2>${beforeAfterHtml(ws)}` }} />}
      </div>
    </div>
  );
}
