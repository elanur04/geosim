import React, { useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Check, Detail, Field, Note, Panel, Pill, Stat, Stats } from '../app/ui';
import { fmt } from '../app/constants';

// Tasarım örnek değerleri (hiç ölçüm yokken yalnız önizleme için)
const SAMPLE = [
  { window: 'T1', region: 'T1 · seyrek', p: [0.90, 0.86, 0.91], r: [0.62, 0.80, 0.88], iou: [0.69, 0.72, 0.78], f1: [0.73, 0.83, 0.89] },
  { window: 'T2', region: 'T2 · orta', p: [0.91, 0.85, 0.90], r: [0.72, 0.78, 0.85], iou: [0.70, 0.70, 0.76], f1: [0.80, 0.81, 0.87] },
  { window: 'T3', region: 'T3 · yoğun', p: [0.88, 0.82, 0.87], r: [0.75, 0.76, 0.79], iou: [0.65, 0.66, 0.72], f1: [0.81, 0.79, 0.83] },
];
const tri = xs => xs.map(v => fmt.dec(v, 2)).join(' / ');
const pp = v => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), 1)} puan`);
const ci = c => (c ? `%95 GA: ${pp(c[0]).replace(' puan', '')} … ${pp(c[1]).replace(' puan', '')}` : 'GA hesaplanamadı');

function pickReportArm(base, iou, arm) {
  if (!base) return { ev: null, armStatus: 'no_eval', shift: null };
  if (arm === 'shift') {
    const sc = base.sensitivity_shift_corrected;
    if (!sc || !sc.available) {
      return { ev: null, armStatus: 'shift_unavailable', shift: sc ?? null };
    }
    const chosen = iou === '0.30' ? (sc.iou_030 ?? sc.iou_050) : sc.iou_050;
    return { ev: chosen ?? null, armStatus: 'ok', shift: sc };
  }
  const chosen = iou === '0.30' && base.sensitivity_iou_030 ? base.sensitivity_iou_030 : base;
  return { ev: chosen, armStatus: 'ok', shift: base.sensitivity_shift_corrected ?? null };
}

function evalWindowId(evaluation) {
  return evaluation?.windowId ?? evaluation?.window_id ?? evaluation?.review?.window_id ?? evaluation?.review?.window ?? null;
}

export default function Screen12Accuracy() {
  const ws = useWorkspace();
  const [win, setWin] = useState('T1 + T2 + T3');
  const [iou, setIou] = useState('0.50');
  const [arm, setArm] = useState('raw');

  const allEvals = Array.isArray(ws.evaluations) && ws.evaluations.length
    ? ws.evaluations
    : ws.evaluation ? [ws.evaluation] : [];
  const hasAnyReal = allEvals.length > 0;

  // QA-10: Seçilen test penceresine (T1/T2/T3 veya toplu) göre gerçek değerlendirmeleri filtrele
  const matchingEvals = win === 'T1 + T2 + T3'
    ? allEvals
    : allEvals.filter(evItem => evalWindowId(evItem) === win);

  // Seçili pencerede ilk eşleşen değerlendirmeyi aktif özet için kullan
  const activeEval = matchingEvals[0] ?? null;
  const { ev, armStatus, shift } = pickReportArm(activeEval?.report, iou, arm);
  const m = ev?.methods ?? null;
  const order = ['osm', 'ai', 'hybrid'];

  const realRows = matchingEvals.map(item => {
    const picked = pickReportArm(item.report, iou, arm);
    const rm = picked.ev?.methods;
    if (!rm) return null;
    const wTag = evalWindowId(item);
    return {
      key: `${item.runId}-${arm}-${iou}`,
      region: `${wTag ? `${wTag} · ` : item.review?.dataset_role === 'test' ? 'Test · ' : 'Ölçülen · '}${String(item.runId ?? '').slice(0, 15)}`,
      p: order.map(k => rm[k]?.precision),
      r: order.map(k => rm[k]?.recall),
      iou: order.map(k => rm[k]?.mean_matched_iou),
      f1: order.map(k => rm[k]?.f1),
      tpfp: order.map(k => `${rm[k]?.tp}/${rm[k]?.fp}/${rm[k]?.fn}`).join(' · '),
    };
  }).filter(Boolean);

  const sampleRows = !hasAnyReal && arm === 'raw'
    ? (win === 'T1 + T2 + T3' ? SAMPLE : SAMPLE.filter(r => r.window === win))
    : [];
  const rows = hasAnyReal ? realRows : sampleRows;

  const emptyMessage = hasAnyReal
    ? (matchingEvals.length === 0
        ? `Seçili pencere (${win}) için kayıtlı değerlendirme yok.`
        : armStatus === 'shift_unavailable'
          ? `Kayma düzeltmeli kol kullanılamıyor: ${shift?.reason ?? 'Bu değerlendirmede kayma vektörü hesaplanmadı.'}`
          : 'Seçili kol için ölçüm bulunamadı.')
    : arm === 'shift'
      ? 'Kayma düzeltmeli kol için önce gerçek bir değerlendirme çalıştırın.'
      : null;

  return (
    <>
      <div className="gs-filterline">
        <Field label="Test penceresi"><select className="gs-input" value={win} onChange={e => setWin(e.target.value)}><option>T1 + T2 + T3</option><option>T1</option><option>T2</option><option>T3</option></select></Field>
        <Field label="Eşleştirme IoU"><select className="gs-input" value={iou} onChange={e => setIou(e.target.value)}><option value="0.50">≥ 0,50 · ana analiz</option><option value="0.30">≥ 0,30 · duyarlılık</option></select></Field>
        <Field label="Duyarlılık kolu"><select className="gs-input" value={arm} onChange={e => setArm(e.target.value)}><option value="raw">Ham geometri</option><option value="shift">Kayma düzeltmeli (FFT)</option></select></Field>
      </div>
      <Stats>
        <Stat label="Hibrit F1" value={m ? fmt.dec(m.hybrid?.f1, 2) : (hasAnyReal || arm === 'shift' ? '—' : fmt.dec(0.86, 2))} hint={m ? (arm === 'shift' ? 'Kayma düzeltmeli' : 'Ölçülen') : (hasAnyReal ? 'Seçili kol boş' : 'Örnek ortalama')} />
        <Stat label="Hibrit − OSM" value={m ? pp(ev.hybrid_minus_osm_f1_pp) : (hasAnyReal || arm === 'shift' ? '—' : pp(8))} hint={m ? ci(ev.paired_ci95_pp) : (hasAnyReal ? 'Veri yok' : '%95 GA: +4,0 … +12,0 (örnek)')} />
        <Stat label="Hibrit − YZ" value={m ? pp(ev.hybrid_minus_ai_f1_pp) : (hasAnyReal || arm === 'shift' ? '—' : pp(5))} hint={m ? ci(ev.paired_ci95_hybrid_minus_ai_pp) : (hasAnyReal ? 'Veri yok' : '%95 GA: +1,0 … +9,0 (örnek)')} />
        <Stat label="Bootstrap" value={fmt.int(ev?.bootstrap_repetitions ?? 2000)} hint="Birim: referans bina" />
      </Stats>
      <Panel title="Bölge ve yöntem bazında değerlendirme" action={m ? <Pill>{arm === 'shift' ? 'Kayma düzeltmeli' : 'Ölçülen değerler'}</Pill> : hasAnyReal ? <Pill tone="amber">Veri yok</Pill> : <Pill>Örnek değerler</Pill>}>
        <div className="gs-tablewrap">
          <table>
            <thead><tr><th>Bölge</th><th>Yöntem</th><th>Kesinlik</th><th>Duyarlılık</th><th>Ort. IoU</th><th>F1</th><th>TP / FP / FN</th></tr></thead>
            <tbody>
              {rows.length > 0 ? rows.map(r => (
                <tr key={r.key ?? r.region}>
                  <td>{r.region}</td><td>OSM / YZ / Hibrit</td><td>{tri(r.p)}</td><td>{tri(r.r)}</td><td>{tri(r.iou)}</td><td>{tri(r.f1)}</td>
                  <td>{r.tpfp ?? <button type="button" className="gs-linkbtn" onClick={() => ws.setScreen(10)}>Referans çiz ↗</button>}</td>
                </tr>
              )) : (
                <tr><td colSpan={7} className="gs-muted" style={{ textAlign: 'center', padding: 18 }}>{emptyMessage}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {!hasAnyReal && <p className="gs-footnote">Henüz ölçüm yok. Referans çizimi ekranında tamamlanmış bir referansla "F1 ölç" çalıştırıldığında bu tablo gerçek değerlerle dolar.</p>}
        {arm === 'shift' && shift?.available && (
          <p className="gs-footnote">
            Uygulanan FFT kayma vektörü: doğu {fmt.dec(shift.shift_m?.east, 2)} m, kuzey {fmt.dec(shift.shift_m?.north, 2)} m (norm {fmt.dec(shift.shift_m?.norm, 2)} m) · Kaydırılmış OSM hash: {String(shift.shifted_osm_sha256 ?? '').slice(0, 12)}
          </p>
        )}
      </Panel>
      <div className="gs-grid2">
        <Panel title="H1 · istatistiksel yorum">
          <Check state={m ? (ev.paired_ci95_pp?.[0] > 0 && ev.paired_ci95_hybrid_minus_ai_pp?.[0] > 0 ? 'ok' : 'warn') : 'wait'} title="İki karşılaştırma birlikte değerlendirilir">Hibrit−OSM ve Hibrit−YZ</Check>
          <Detail label="Destek ölçütü">Her iki GA alt sınırı &gt; 0</Detail>
          <Detail label="Pratik anlamlılık">5 F1 puanı ayrıca raporlanır</Detail>
          <Detail label="Eşleştirme IoU">≥ {iou.replace('.', ',')}</Detail>
          <Detail label="Geometri kolu">{arm === 'shift' ? 'Kayma düzeltmeli (FFT)' : 'Ham geometri'}</Detail>
          <Note>{m ? (ev.bootstrap_note ?? 'Eşli referans-bina bootstrap.') : (emptyMessage ?? 'Buradaki örnek sayılar araştırma sonucu değildir. Gerçek ölçüm tamamlanınca bu alan otomatik dolar.')}</Note>
        </Panel>
        <Panel title="Eşleşmeleri incele">
          <div className="gs-matchmarks">
            <div><i /><i /><span>TP / eşleşti{m ? ` · ${m.hybrid?.tp}` : ''}</span></div>
            <div><i /><span>FP / fazla tespit{m ? ` · ${m.hybrid?.fp}` : ''}</span></div>
            <div><i /><span>FN / eksik tespit{m ? ` · ${m.hybrid?.fn}` : ''}</span></div>
          </div>
          <Detail label="Eşleştirme">Macar algoritması</Detail>
          <Button onClick={() => ws.setScreen(10)}>Referans ve tahmin katmanlarını aç</Button>
        </Panel>
      </div>
    </>
  );
}
