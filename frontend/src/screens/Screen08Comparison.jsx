import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Empty, Field, Note, Panel, Pill, Progress, Stat, Stats } from '../app/ui';
import { DENSITY_LABELS, SCENARIO_COLORS, SCENARIO_LABELS, fmt } from '../app/constants';
import { filterRuns, pairedDifference, scenarioSummary, travelByDensity } from '../app/batchStats';
import { SEEDS } from '../simulation/rng';

const signed = (v, unit = 'sn', digits = 0) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt.dec(Math.abs(v), digits)} ${unit}`);
const signedPct = v => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}%${fmt.dec(Math.abs(v) * 100, 1)}`);

function Bars({ data }) {
  const levels = ['low', 'medium', 'high'].filter(d => data[d]);
  const max = Math.max(1, ...levels.flatMap(d => Object.values(data[d]).filter(Number.isFinite)));
  return (
    <div className="gs-bars" role="img" aria-label="Yoğunluğa göre ortalama seyahat süresi">
      {levels.map(d => (
        <div className="gs-barcluster" key={d}>
          <div className="gs-baritems">
            {['S0', 'S1', 'S2'].filter(s => data[d][s] != null).map(s => (
              <div key={s} className="gs-bar" title={`${s} · ${DENSITY_LABELS[d]}`} style={{ height: `${(data[d][s] / max) * 85}%`, background: SCENARIO_COLORS[s] }}>
                <span>{Math.round(data[d][s])} sn</span>
              </div>
            ))}
          </div>
          <span>{DENSITY_LABELS[d]}</span>
        </div>
      ))}
    </div>
  );
}

// Güven aralığı 0'ı içeriyorsa fark tohumlar arası dalgalanmadan ayırt edilemiyor demektir; renk ve metin bunu söyler
const isClear = diff => !!diff.ci95 && (diff.ci95[0] > 0 || diff.ci95[1] < 0);
const effectTone = diff => (!isClear(diff) ? undefined : diff.mean > 0 ? 'amber' : 'green');
const effectHint = (diff, code) => (!diff.n ? `${code} koşulmadı · Harita ve yol düzenleme ekranında kurun` : isClear(diff) ? "S0'a göre seyahat süresi · fark belirgin"
  : "S0'a göre seyahat süresi · belirgin fark yok");

function Effect({ label, diff, scale }) {
  const ci = diff.ci95;
  const pos = v => `${50 + (v / scale) * 50}%`;
  return (
    <div className="gs-effect">
      <span>{label}</span>
      <b className={effectTone(diff) ? `gs-${effectTone(diff)}` : ''}>{signed(diff.mean, 'sn', 1)}</b>
      <div className="gs-ci">{ci && <i style={{ left: pos(ci[0]), width: `calc(${pos(ci[1])} - ${pos(ci[0])})` }} />}</div>
      <small>{ci ? `%95 GA: ${signed(ci[0], 'sn', 1)} … ${signed(ci[1], 'sn', 1)} · n=${diff.n} · ${isClear(diff) ? 'fark belirgin' : 'aralık 0’ı içeriyor, belirgin fark yok'}` : `n=${diff.n}`}</small>
    </div>
  );
}

export default function Screen08Comparison() {
  const ws = useWorkspace();
  const { batch } = ws;
  const [density, setDensity] = useState('all');
  const [seedCount, setSeedCount] = useState(10);
  const seeds = SEEDS.slice(0, seedCount);
  const runs = useMemo(() => filterRuns(batch.runs, { seeds }), [batch.runs, seedCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => filterRuns(runs, { density }), [runs, density]);
  const summary = useMemo(() => scenarioSummary(view), [view]);
  const bars = useMemo(() => travelByDensity(density === 'all' ? runs : view), [runs, view, density]);
  const effectDensity = density === 'all' ? 'high' : density;
  const d1 = useMemo(() => pairedDifference(runs, 'S1', 'S0', effectDensity), [runs, effectDensity]);
  const d2 = useMemo(() => pairedDifference(runs, 'S2', 'S0', effectDensity), [runs, effectDensity]);
  const scale = Math.max(10, ...[d1, d2].flatMap(d => (d.ci95 ? d.ci95.map(Math.abs) : [Math.abs(d.mean ?? 0)]))) * 1.15;
  const area = ws.transfer ? `${ws.transfer.regionName} / ${ws.transfer.id} · ${fmt.version(ws.transfer.revision)}` : `${ws.regionName} · tüm alan`;
  const running = batch.status === 'running';
  // Kullanıcının kurduğu senaryolar kadar koşu yapılır; düğme gerçek sayıyı söyler
  const built = ws.sim.report?.scenarios, scenarioCount = 1 + (built?.S1 ? 1 : 0) + (built?.S2 ? 1 : 0);

  const filter = (
    <div className="gs-filterline">
      <Field label="Çalışma alanı"><input className="gs-input" value={area} readOnly /></Field>
      <Field label="Yoğunluk">
        <select className="gs-input" value={density} onChange={e => setDensity(e.target.value)}>
          <option value="all">Tüm düzeyler</option>
          {Object.entries(DENSITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Tekrarlar">
        <select className="gs-input" value={seedCount} onChange={e => setSeedCount(Number(e.target.value))}>
          <option value={10}>10 eşleştirilmiş tohum</option><option value={5}>İlk 5 tohum</option><option value={3}>İlk 3 tohum</option>
        </select>
      </Field>
      <Button onClick={() => ws.setScreen(9)}>Deney ayrıntıları</Button>
    </div>
  );

  if (!batch.runs.length) {
    return (
      <>
        {filter}
        <Panel>
          <Empty action={<div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
            {scenarioCount === 1 && <Button primary onClick={() => ws.setScreen(6)}>Önce senaryo kur →</Button>}
            <Button primary={scenarioCount > 1} disabled={running || ws.simRoads.length < 2} onClick={() => ws.startBatch({ seeds: SEEDS })}>
              {scenarioCount === 1 ? 'Yalnız S0’ı çalıştır (30 koşu)' : `${scenarioCount} × 3 × 10 deneyini çalıştır`}</Button></div>}>
            {running ? 'Koşular başlatılıyor…' : 'Henüz karşılaştırılacak koşu yok.'}<br />
            {scenarioCount === 1 ? 'Şu an yalnız mevcut ağ (S0) var; karşılaştırma için bir sokak kapatın ya da yeni yol çizin.' : `${['S0', built?.S1 && 'S1', built?.S2 && 'S2'].filter(Boolean).join(' / ')} hazır.`}<br />
            Senaryolar üç yoğunlukta ve 10 eşleştirilmiş tohumla, ayrı bir Worker'da çalıştırılır (60 sn ısınma + 300 sn ölçüm).
            {batch.status === 'error' && <div className="gs-note error">{batch.error}</div>}
          </Empty>
        </Panel>
      </>
    );
  }

  return (
    <>
      {filter}
      {running && <Panel><div className="gs-panelhead" style={{ marginBottom: 0 }}><h3>Koşular sürüyor · {batch.done} / {batch.total}</h3><Button small onClick={batch.stop}>Durdur</Button></div><Progress value={batch.done / batch.total} /></Panel>}
      <Stats>
        <Stat label={`S1 · ${DENSITY_LABELS[effectDensity].toLocaleLowerCase('tr-TR')} yoğunluk`} value={signedPct(d1.relative)} hint={effectHint(d1, 'S1')} tone={effectTone(d1)} />
        <Stat label={`S2 · ${DENSITY_LABELS[effectDensity].toLocaleLowerCase('tr-TR')} yoğunluk`} value={signedPct(d2.relative)} hint={effectHint(d2, 'S2')} tone={effectTone(d2)} />
        <Stat label="Karşılaştırma" value={`${Object.keys(summary).length} × ${new Set(runs.map(r => r.density)).size} × ${new Set(runs.map(r => r.seed)).size}`} hint={`${runs.length} koşu · senaryo × yoğunluk × tohum`} />
      </Stats>
      <div className="gs-grid2">
        <Panel title="Yoğunluğa göre ortalama seyahat süresi" action={<Pill>Ölçülen değerler</Pill>}>
          <Bars data={bars} />
          <div className="gs-legend">{['S0', 'S1', 'S2'].filter(s => summary[s]).map(s => <span key={s}><i style={{ background: SCENARIO_COLORS[s] }} />{s} {SCENARIO_LABELS[s]}</span>)}</div>
        </Panel>
        <Panel title={`S0'a göre fark · ${DENSITY_LABELS[effectDensity].toLocaleLowerCase('tr-TR')} yoğunluk`}>
          {d1.n > 0 && <Effect label="S1 − S0" diff={d1} scale={scale} />}
          {d2.n > 0 && <Effect label="S2 − S0" diff={d2} scale={scale} />}
          {!d1.n && !d2.n && !running && <p className="gs-muted">Yalnız mevcut ağ (S0) koşuldu. Fark için Harita ve yol düzenleme ekranında bir sokak kapatın ya da yeni yol çizin.</p>}
          <Note>Eşleştirilmiş tohum farkı ve t dağılımıyla %95 güven aralığı. Model kalibre edilmemiştir; sonuçlar göreli senaryo karşılaştırması olarak yorumlanır.</Note>
        </Panel>
      </div>
      <Panel title="Senaryo sonuç tablosu">
        <div className="gs-tablewrap">
          <table>
            <thead><tr><th>Senaryo</th><th>Seyahat süresi</th><th>Ort. hız</th><th>Tamamlanma</th><th>Tamamlanmayan</th><th>Giriş kuyruğu</th><th>Koşu</th></tr></thead>
            <tbody>
              {['S0', 'S1', 'S2'].filter(k => summary[k]).map(k => {
                const s = summary[k];
                return (
                  <tr key={k}>
                    <td>{k} · {SCENARIO_LABELS[k].toLocaleLowerCase('tr-TR')}</td>
                    <td>{fmt.int(s.travel)} sn</td><td>{fmt.dec(s.speed, 1)} km/sa</td><td>{fmt.pct(s.completion)}</td>
                    <td>{fmt.int(s.unfinished)} araç</td><td>{fmt.dec(s.queue, 1)} sn</td>
                    <td>{s.n}{s.gridlock ? <span className="gs-red"> · {s.gridlock} kilitlenme</span> : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <p className="gs-footnote">H2: senaryo × yoğunluk etkileşimi · Tohum rastgele etkili karma model · Alternatif: Wilcoxon + Page · Bonferroni düzeltmesi (istatistik paketinde yapılır; CSV'yi Rapor ekranından indirin).</p>
    </>
  );
}
