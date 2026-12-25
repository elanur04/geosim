// Kapatma / yeni yol etkisinin ortak parçaları: sonuç kartları (Senaryo stüdyosu ile paylaşılır) ve simülasyon
// ekranındaki "Etki" sekmesi.
import React from 'react';
import { CHANGE_KIND, DENSITY_LABELS, SCENARIO_LABELS, fmt } from './constants';
import { Button, Field, Note, Panel } from './ui';
import ChangeList from './ChangeList';
import SaveExperiment from './SaveExperiment';
import { SAVED_SCREEN } from './screens';
import { closuresOf, impactRuns, linksOf } from './roadChanges';
import { visibleFlowChanges } from './flowLayer';
import { boundsOfFeatures } from './GeoMap';
import { impactVerdict } from '../simulation/impact';

const signed = (v, digits = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), digits)}` : '—');

// Sonuç kartları: seçili yoğunlukta en önemli üç fark; yeşil iyi, kırmızı kötü, gri belirsiz (güven aralığı 0'ı içeriyor)
export function ImpactCards({ fresh, level, kind }) {
  const lvl = fresh.perDensity?.[level] ? level : Object.keys(fresh.perDensity ?? {})[0];
  const d = fresh.perDensity?.[lvl];
  if (!d) return null;
  const metric = (m, unit, digits, worse, better) => {
    const x = d.metrics[m], mean = x.diff.mean, ci = x.diff.ci95, sure = !!ci && (ci[0] > 0 || ci[1] < 0);
    const tone = !sure ? 'flat' : mean > 0 ? 'bad' : 'good';
    const rel = sure && x.s0.mean ? ` (${signed(100 * mean / x.s0.mean, 0)}%)` : '';
    return { tone, arrow: !sure ? '≈' : mean > 0 ? '↑' : '↓', value: `${signed(mean, digits)} ${unit}${rel}`,
      hint: !sure ? 'Fark belirsiz: 10 tekrarda tutarlı değil' : mean > 0 ? worse : better, before: `${fmt.dec(x.s0.mean, digits)} → ${fmt.dec(x.s1.mean, digits)} ${unit}` };
  };
  const { data } = visibleFlowChanges(fresh.flows?.[lvl]);
  const up = data.filter(f => f.diff > 0).length, down = data.length - up;
  const cards = [
    { label: 'Ortalama yolculuk süresi', ...metric('meanTravelTimeS', 'sn', 1, 'Yolculuklar uzadı', 'Yolculuklar kısaldı') },
    { label: 'Toplam kuyruk', ...metric('totalQueueM', 'm', 0, 'Kuyruklar uzadı', 'Kuyruklar kısaldı') },
    { label: 'Trafiği değişen sokak', tone: 'info', arrow: '⇄', value: `${data.length} sokak`, hint: `${up} sokakta artış · ${down} sokakta azalış`, before: 'Haritada kırmızı / mavi' },
  ];
  const verdict = impactVerdict(d, kind);
  return (
    <>
      <p className="gs-footnote" style={{ margin: '12px 0 6px' }}>{DENSITY_LABELS[lvl] ?? lvl} yoğunluk · {fresh.seeds} eşleştirilmiş tekrar</p>
      {verdict && <div className={`gs-verdict ${verdict.tone}`} role="status"><b>{verdict.title}</b><span>{verdict.text}</span></div>}
      <div className="gs-impactcards">
        {cards.map(c => (
          <div key={c.label} className={`gs-impactcard ${c.tone}`}>
            <span>{c.label}</span>
            <b><i aria-hidden="true">{c.arrow}</i>{c.value}</b>
            <small>{c.hint}</small>
            <em>{c.before}</em>
          </div>
        ))}
      </div>
    </>
  );
}

// En çok değişen sokaklar (haritada çizilenlerle aynı süzgeç): tıklanınca kamera oraya uçar
export function ChangedStreets({ flows, selected, onPick, limit = 10 }) {
  const { data } = visibleFlowChanges(flows);
  if (!data.length) return <Note>Bu yoğunlukta hiçbir sokağın trafiği 10 tekrarda tutarlı biçimde değişmedi.</Note>;
  return (
    <ol className="gs-hotspots gs-changed">
      {[...data].sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, limit).map(f => (
        <li key={f.key}>
          <button type="button" className={selected === f.key ? 'active' : ''} aria-pressed={selected === f.key} title="Haritada göster" onClick={() => onPick(f)}>
            <strong><i className={f.diff > 0 ? 'up' : 'down'} aria-hidden="true">{f.diff > 0 ? '▲' : '▼'}</i>{f.name || 'Adsız sokak'}</strong>
            <span>{fmt.int(f.s0)} → {fmt.int(f.s1)} araç/sa · <b>{signed(f.diff, 0)}</b></span>
          </button>
        </li>
      ))}
    </ol>
  );
}

// Trafik simülasyonu ekranındaki "Etki" sekmesi
export default function ImpactPanel({ ws, target, info, study, comparing, onCompare, closing, onClosing, onChanged, scenarios, level, setLevel, showDiff, setShowDiff, selected, setSelected, flyTo }) {
  const { sim } = ws, fresh = study?.fresh, kind = CHANGE_KIND[target];
  const any = closuresOf(sim.settings).length + linksOf(sim.settings).length > 0, options = ['S1', 'S2', 'S3'].filter(k => scenarios?.[k]);
  const runs = impactRuns(target, scenarios);
  const pick = f => {
    if (selected === f.key) { setSelected(null); return; }
    setSelected(f.key); setShowDiff(true);
    flyTo(boundsOfFeatures([{ geometry: { coordinates: f.path } }]));
  };
  return (
    <>
      <Panel title="1 · Değişiklik">
        {!any && <p className="gs-muted" style={{ marginTop: 0 }}>İstediğiniz kadar sokak kapatıp yeni yol çizin; hepsinin etkisi birlikte ölçülür.</p>}
        <ChangeList sim={sim} onChange={onChanged} />
        <div className="gs-buttonrow">
          <Button small primary={!info || closing} onClick={() => onClosing(!closing)}>{closing ? 'Seçimi bitir' : any ? 'Sokak kapat / aç' : 'Haritada sokak kapat'}</Button>
          <Button small onClick={() => ws.setScreen(6)}>Yeni yol çiz →</Button>
        </div>
        {options.length > 1 && <Field label="Etkisi incelenen"><select className="gs-input" value={target} onChange={e => sim.configure({ scenario: e.target.value })}>
          {options.map(k => <option key={k} value={k}>{k} · {SCENARIO_LABELS[k]}</option>)}</select></Field>}
        <Button small onClick={() => ws.setScreen(SAVED_SCREEN)}>Kayıtlı deneyler ve raporlar →</Button>
      </Panel>
      {info && <>
        <Panel title="2 · Canlı izle">
          <p className="gs-muted" style={{ marginTop: 0 }}>Solda değişiklikten önceki, sağda sonraki ağ. İkisinde de aynı araçlar aynı anda yola çıkar; fark yalnız değişiklikten gelir.</p>
          <Button block primary={!comparing} onClick={() => onCompare(!comparing)}>{comparing ? 'Tek haritaya dön' : 'Önce / sonra yan yana izle'}</Button>
          <p className="gs-footnote">Canlı izleme tek bir tekrardır, sonuç sayılmaz. Karar için aşağıdaki ölçümü kullanın.</p>
        </Panel>
        <Panel title="3 · Ölçülen etki">
          {study.status === 'running' && study.current ? <Button block onClick={study.stop}>Ölçülüyor… {study.done} / {study.total} · durdur</Button>
            : <Button block primary={!fresh} disabled={sim.status === 'building'} onClick={study.measure}>{fresh ? 'Yeniden ölç' : `Etkiyi ölç (${runs} koşu)`}</Button>}
          {study.status === 'error' && study.current && <Note tone="warning">{study.error}</Note>}
          {!fresh && study.status !== 'running' && <p className="gs-footnote">3 yoğunluk × 10 tekrar × {runs / 30} durum koşulur{runs > 60 ? ' (kapatma ve yeni yolun payı ayrıca ölçülür)' : ''}; bitince deney kendiliğinden kaydedilir ve raporu açılabilir.</p>}
          {fresh && <>
            <ImpactCards fresh={fresh} level={level} kind={kind} />
            <SaveExperiment ws={ws} target={target} result={fresh} />
            <Field label="Yoğunluk"><select className="gs-input" value={level} onChange={e => setLevel(e.target.value)}>
              {Object.keys(fresh.flows).map(l => <option key={l} value={l}>{DENSITY_LABELS[l] ?? l}</option>)}</select></Field>
            <label className="gs-checkbox" style={{ padding: '4px 0 8px' }}><input type="checkbox" checked={showDiff} onChange={e => setShowDiff(e.target.checked)} /><span>Farkı haritada göster (kırmızı: daha çok araç, mavi: daha az)</span></label>
            <h4 className="gs-subhead">En çok değişen sokaklar</h4>
            <ChangedStreets flows={fresh.flows[level]} selected={selected} onPick={pick} />
          </>}
        </Panel>
      </>}
    </>
  );
}
