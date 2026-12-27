import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Detail, Field, Note, Panel, Pill, Progress, Stat, Stats, downloadFile } from '../app/ui';
import { closuresOf, linksOf } from '../app/roadChanges';
import { DENSITY_LABELS, MEASURE_S, SCENARIO_LABELS, STUDY_DENSITIES, WARMUP_S, fmt } from '../app/constants';
import { SEEDS } from '../simulation/rng';

const SCEN = ['S0', 'S1', 'S2'], DENS = ['low', 'medium', 'high'];

export default function Screen09Experiments() {
  const ws = useWorkspace();
  const { batch, floorsBatch, hybridBatch } = ws;
  const [windowName, setWindowName] = useState('T2 · bölge atanacak');
  const [inputs, setInputs] = useState('Tam arşiv gerekli');
  const running = batch.status === 'running';
  const hybridRunning = hybridBatch.status === 'running';
  const floorsRunning = floorsBatch.status === 'running';

  const counts = useMemo(() => {
    const c = {};
    for (const r of batch.runs) c[`${r.scenario}|${r.density}`] = (c[`${r.scenario}|${r.density}`] ?? 0) + 1;
    return c;
  }, [batch.runs]);
  const scientific = ws.scientificEligible;
  const scientificModeRequested = !windowName.startsWith('Keşifsel') && inputs === 'Tam arşiv gerekli';
  const runMode = scientificModeRequested ? 'scientific' : 'exploratory';
  const blockedByScientific = scientificModeRequested && !scientific;
  const totalDone = batch.runs.length + hybridBatch.runs.length + floorsBatch.runs.length;

  const queue = useMemo(() => {
    const done = new Set(batch.runs.map(r => `${r.scenario}|${r.density}|${r.seed}`));
    const rows = batch.runs.slice(-3).reverse().map((r, i) => ({ id: batch.runs.length - i, kol: `Ana / ${r.scenario}`, d: r.density, seed: r.seed, st: 'done', travel: r.meanTravelTimeS }));
    const pending = [];
    for (const s of SCEN) for (const d of DENS) for (const seed of SEEDS) if (!done.has(`${s}|${d}|${seed}`) && pending.length < 3) pending.push({ kol: `Ana / ${s}`, d, seed });
    pending.forEach((p, i) => rows.push({ id: batch.runs.length + i + 1, ...p, st: i === 0 && running ? 'running' : 'wait' }));
    if (hybridBatch.runs.length || hybridRunning) rows.push({ id: 'O', kol: 'Hibrit / S0', d: 'low', seed: `${hybridBatch.runs.length}/30`, st: hybridRunning ? 'running' : hybridBatch.status === 'done' ? 'done' : 'wait', travel: null });
    if (floorsBatch.runs.length || floorsRunning) rows.push({ id: 'K', kol: 'Kat=1 / S0', d: 'low', seed: `${floorsBatch.runs.length}/30`, st: floorsRunning ? 'running' : floorsBatch.status === 'done' ? 'done' : 'wait', travel: null });
    return rows;
  }, [batch.runs, running, hybridBatch.runs.length, hybridBatch.status, hybridRunning, floorsBatch.runs.length, floorsBatch.status, floorsRunning]);

  // Simülasyon hazırsa, kullanıcının kurmadığı senaryolar koşulmayacak; bunu açıkça göster
  const built = ws.sim.report?.scenarios;
  const missing = built ? ['S1', 'S2'].filter(s => !built[s] && !batch.runs.some(r => r.scenario === s)) : [];
  const savePlan = () => downloadFile('deney-plani.json', JSON.stringify({
    created_at: new Date().toISOString(), window: windowName, inputs, area: ws.transfer ? { id: ws.transfer.id, region: ws.transfer.regionName, revision: ws.transfer.revision, ring: ws.transfer.ring } : null,
    scenarios: SCEN, densities: STUDY_DENSITIES, seeds: SEEDS, warmup_s: WARMUP_S, measure_s: MEASURE_S,
    // S1 / S2'yi kullanıcı haritada kurar; kurulmamışsa o senaryo koşulmaz
    closure_way: closuresOf(ws.sim.settings).length ? closuresOf(ws.sim.settings).map((c, i) => ({ chosen_by: 'kullanıcı', way: c.wayId, clicked_at: c.lonLat, block: built?.S1?.closure?.items?.find(x => x.index === i)?.id ?? null }))
      : ws.sim.settings.closeWayId ?? 'tanımlanmadı (S1 koşulmaz)',
    connector_choice: linksOf(ws.sim.settings).length ? linksOf(ws.sim.settings).map((c, i) => { const x = built?.S2?.connector?.items?.find(y => y.index === i); return { chosen_by: 'kullanıcı', from: x?.fromLonLat ?? c.fromLonLat, to: x?.toLonLat ?? c.toLonLat, via: c.via ?? [], built: !!x }; })
      : 'tanımlanmadı (S2 koşulmaz)',
    arms: { main: 90, hybrid_S0: 30, floors_one_S0: 30 }, main_source: 'original_osm',
  }, null, 2), 'application/json');

  return (
    <>
      <Stats>
        <Stat label="Ana deney" value={`${batch.runs.length} / 90 koşu`} hint="Yalnız OSM binaları · 3 senaryo × 3 yoğunluk × 10 tohum" />
        <Stat label="Harita kaynağı" value={`${hybridBatch.runs.length} / 30 koşu`} hint="S0 · karşılaştırma için hibrit harita (OSM + YZ)" />
        <Stat label="Kat duyarlılığı" value={`${floorsBatch.runs.length} / 30 koşu`} hint="S0 · yalnız OSM · tüm katlar = 1" />
        <Stat label="Toplam plan" value={`${totalDone} / 150 koşu`} hint="Yük testi bu plana dahil değil" />
      </Stats>
      <div className="gs-cols wide">
        <div>
          <Panel title="Ana deney matrisi" action={running ? <Pill tone="amber">Çalışıyor · {batch.done}/{batch.total}</Pill> : batch.status === 'done' ? <Pill>Tamamlandı</Pill> : null}>
            <div className="gs-matrix">
              <span />
              {DENS.map(d => <b key={d}>{DENSITY_LABELS[d]} · {fmt.dec(STUDY_DENSITIES[d], 3)}</b>)}
              {SCEN.map(s => (
                <React.Fragment key={s}>
                  <b>{s} {SCENARIO_LABELS[s]}</b>
                  {DENS.map(d => {
                    const n = counts[`${s}|${d}`] ?? 0;
                    const cls = n >= SEEDS.length ? 'done' : n > 0 ? 'running' : '';
                    return (
                      <div key={d} className={`gs-matrixcell ${cls}`}>
                        <strong>{n} / {SEEDS.length}</strong>
                        <small>{n >= SEEDS.length ? 'Tamamlandı' : n > 0 ? (running ? 'Devam ediyor' : 'Yarım kaldı') : missing.includes(s) ? 'Kurulmadı' : running ? 'Kuyrukta' : 'Bekliyor'}</small>
                      </div>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
            <p className="gs-footnote">Hücre başına {SEEDS.length} sabit tohum · λ birimi: araç/sn · Koşular canlı simülasyondan ayrı Worker'da çalışır.</p>
            {running && <Progress value={batch.done / batch.total} />}
            {batch.status === 'error' && <Note tone="error">{batch.error}</Note>}
          </Panel>
          <Panel title="Koşu kuyruğu">
            <div className="gs-tablewrap">
              <table>
                <thead><tr><th>Koşu</th><th>Kol</th><th>Yoğunluk</th><th>Tohum</th><th>Seyahat</th><th>Durum</th></tr></thead>
                <tbody>
                  {queue.map(r => (
                    <tr key={`${r.id}-${r.kol}-${r.seed}`}>
                      <td>RUN-{String(r.id).padStart(3, '0')}</td><td>{r.kol}</td><td>{DENSITY_LABELS[r.d]}</td><td>{r.seed}</td>
                      <td>{r.travel != null ? `${Math.round(r.travel)} sn` : '—'}</td>
                      <td>{r.st === 'done' ? <Pill>Tamamlandı</Pill> : r.st === 'running' ? <Pill tone="amber">Çalışıyor</Pill> : 'Bekliyor'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
        <Panel title="Deney protokolü">
          <Field label="Araştırma penceresi">
            <select className="gs-input" value={windowName} onChange={e => setWindowName(e.target.value)}>
              <option>T2 · bölge atanacak</option><option>T1 · seyrek</option><option>T3 · yoğun</option><option>Keşifsel · pencere dışı</option>
            </select>
          </Field>
          <Field label="Girdi paketi">
            <select className="gs-input" value={inputs} onChange={e => setInputs(e.target.value)}>
              <option>Tam arşiv gerekli</option><option>Etkin oturum (arşivsiz)</option>
            </select>
          </Field>
          <Detail label="Süre / koşu">{WARMUP_S} + {MEASURE_S} sn</Detail>
          <Detail label="Sabit tohum sayısı">{SEEDS.length}</Detail>
          <Detail label="Talep düzeyleri">{Object.values(STUDY_DENSITIES).map(v => fmt.dec(v, 3)).join(' / ')}</Detail>
          <Detail label="S1 / S2 geometrisi">{`${ws.sim.report?.scenarios?.S1 ? 'S1 seçildi' : 'S1 seçilmedi'} · ${ws.sim.report?.scenarios?.S2 ? 'S2 çizildi' : 'S2 çizilmedi'} (Harita ve yol düzenleme ekranında)`}</Detail>
          {!scientific && <Note tone="warning">{ws.scientificIssues?.[0] ?? 'Bilimsel deney için özgün OSM ve tam arşiv gerekli.'} Keşifsel koşu için "Keşifsel · pencere dışı" seçebilirsiniz.</Note>}
          {missing.length > 0 && (
            <Note tone="warning">{missing.join(' ve ')} kurulmadı, bu haliyle koşulmaz. 90 koşunun tamamı için Senaryo ekranında {[missing.includes('S1') && 'bir sokak kapatın', missing.includes('S2') && 'yeni yol çizin'].filter(Boolean).join(' ve ')}.
              <Button small onClick={() => ws.setScreen(6)}>Yol değişikliği ekranını aç</Button></Note>
          )}
          <div className="gs-buttonrow">
            <Button onClick={savePlan}>Deney planını kaydet</Button>
            <Button disabled={hybridRunning || ws.simRoads.length < 2 || blockedByScientific}
              onClick={() => ws.startBatch({ target: 'hybrid', scenarios: ['S0'], densities: STUDY_DENSITIES, seeds: SEEDS, mode: runMode, windowRole: windowName })}>
              {hybridRunning ? `Hibrit (${hybridBatch.done}/30)…` : 'Hibrit kolunu çalıştır'}
            </Button>
            <Button disabled={floorsRunning || ws.simRoads.length < 2 || blockedByScientific}
              onClick={() => ws.startBatch({ target: 'floors', scenarios: ['S0'], floorsMode: 'one', densities: STUDY_DENSITIES, seeds: SEEDS, mode: runMode, windowRole: windowName })}>
              {floorsRunning ? `Kat=1 (${floorsBatch.done}/30)…` : 'Kat=1 kolunu çalıştır'}
            </Button>
            {running ? <Button block onClick={batch.stop}>Koşuları durdur</Button>
              : <Button primary disabled={ws.simRoads.length < 2 || blockedByScientific} onClick={() => ws.startBatch({ seeds: SEEDS, mode: runMode, windowRole: windowName })}>
                  {batch.runs.length ? 'Ana deneyi yeniden çalıştır' : 'Ana deneyi çalıştır'}
                </Button>}
          </div>
          <p className="gs-footnote">90 ana (yalnız özgün OSM binaları) + 30 hibrit + 30 kat=1 = 150 koşu ayrı kol kimlikleriyle saklanır ve yenilemede korunur.</p>
        </Panel>
      </div>
    </>
  );
}
