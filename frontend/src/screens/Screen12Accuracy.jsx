import React, { useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Check, Detail, Field, Note, Panel, Pill, Stat, Stats } from '../app/ui';
import { fmt } from '../app/constants';

// Tasarım örnek değerleri (ölçüm yokken)
const SAMPLE = [
  { region: 'T1 · seyrek', p: [0.90, 0.86, 0.91], r: [0.62, 0.80, 0.88], iou: [0.69, 0.72, 0.78], f1: [0.73, 0.83, 0.89] },
  { region: 'T2 · orta', p: [0.91, 0.85, 0.90], r: [0.72, 0.78, 0.85], iou: [0.70, 0.70, 0.76], f1: [0.80, 0.81, 0.87] },
  { region: 'T3 · yoğun', p: [0.88, 0.82, 0.87], r: [0.75, 0.76, 0.79], iou: [0.65, 0.66, 0.72], f1: [0.81, 0.79, 0.83] },
];
const tri = xs => xs.map(v => fmt.dec(v, 2)).join(' / ');
const pp = v => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${fmt.dec(Math.abs(v), 1)} puan`);
const ci = c => (c ? `%95 GA: ${pp(c[0]).replace(' puan', '')} … ${pp(c[1]).replace(' puan', '')}` : 'GA hesaplanamadı');

export default function Screen12Accuracy() {
  const ws = useWorkspace();
  const [win, setWin] = useState('T1 + T2 + T3');
  const [iou, setIou] = useState('0.50');
  const [arm, setArm] = useState('raw');
  // Backend her ölçümde IoU ≥ 0,30 duyarlılık sonucunu da döndürür (sensitivity_iou_030)
  const base = ws.evaluation?.report;
  const ev = iou === '0.30' && base?.sensitivity_iou_030 ? base.sensitivity_iou_030 : base;
  const m = ev?.methods;
  const order = ['osm', 'ai', 'hybrid'];

  const rows = m ? [{
    region: `${ws.evaluation.review?.dataset_role === 'test' ? 'Test' : 'Ölçülen'} · ${ws.evaluation.runId.slice(0, 15)}`,
    p: order.map(k => m[k]?.precision), r: order.map(k => m[k]?.recall), iou: order.map(k => m[k]?.mean_matched_iou), f1: order.map(k => m[k]?.f1),
    tpfp: order.map(k => `${m[k]?.tp}/${m[k]?.fp}/${m[k]?.fn}`).join(' · '),
  }] : SAMPLE;

  return (
    <>
      <div className="gs-filterline">
        <Field label="Test penceresi"><select className="gs-input" value={win} onChange={e => setWin(e.target.value)}><option>T1 + T2 + T3</option><option>T1</option><option>T2</option><option>T3</option></select></Field>
        <Field label="Eşleştirme IoU"><select className="gs-input" value={iou} onChange={e => setIou(e.target.value)}><option value="0.50">≥ 0,50 · ana analiz</option><option value="0.30">≥ 0,30 · duyarlılık</option></select></Field>
        <Field label="Duyarlılık kolu"><select className="gs-input" value={arm} onChange={e => setArm(e.target.value)}><option value="raw">Ham geometri</option><option value="shift">IoU ≥ 0,30 / kayma düzeltmeli</option></select></Field>
      </div>
      <Stats>
        <Stat label="Hibrit F1" value={fmt.dec(m ? m.hybrid?.f1 : 0.86, 2)} hint={m ? 'Ölçülen' : 'Örnek ortalama'} />
        <Stat label="Hibrit − OSM" value={pp(m ? ev.hybrid_minus_osm_f1_pp : 8)} hint={m ? ci(ev.paired_ci95_pp) : '%95 GA: +4,0 … +12,0 (örnek)'} />
        <Stat label="Hibrit − YZ" value={pp(m ? ev.hybrid_minus_ai_f1_pp : 5)} hint={m ? ci(ev.paired_ci95_hybrid_minus_ai_pp) : '%95 GA: +1,0 … +9,0 (örnek)'} />
        <Stat label="Bootstrap" value={fmt.int(ev?.bootstrap_repetitions ?? 2000)} hint="Birim: referans bina" />
      </Stats>
      <Panel title="Bölge ve yöntem bazında değerlendirme" action={m ? <Pill>Ölçülen değerler</Pill> : <Pill>Örnek değerler</Pill>}>
        <div className="gs-tablewrap">
          <table>
            <thead><tr><th>Bölge</th><th>Yöntem</th><th>Kesinlik</th><th>Duyarlılık</th><th>Ort. IoU</th><th>F1</th><th>TP / FP / FN</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.region}>
                  <td>{r.region}</td><td>OSM / YZ / Hibrit</td><td>{tri(r.p)}</td><td>{tri(r.r)}</td><td>{tri(r.iou)}</td><td>{tri(r.f1)}</td>
                  <td>{r.tpfp ?? <button type="button" className="gs-linkbtn" onClick={() => ws.setScreen(10)}>Referans çiz ↗</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!m && <p className="gs-footnote">Henüz ölçüm yok. Referans çizimi ekranında tamamlanmış bir referansla "F1 ölç" çalıştırıldığında bu tablo gerçek değerlerle dolar.</p>}
      </Panel>
      <div className="gs-grid2">
        <Panel title="H1 · istatistiksel yorum">
          <Check state={m ? (ev.paired_ci95_pp?.[0] > 0 && ev.paired_ci95_hybrid_minus_ai_pp?.[0] > 0 ? 'ok' : 'warn') : 'wait'} title="İki karşılaştırma birlikte değerlendirilir">Hibrit−OSM ve Hibrit−YZ</Check>
          <Detail label="Destek ölçütü">Her iki GA alt sınırı &gt; 0</Detail>
          <Detail label="Pratik anlamlılık">5 F1 puanı ayrıca raporlanır</Detail>
          <Detail label="Eşleştirme IoU">≥ {iou.replace('.', ',')}</Detail>
          <Note>{m ? (ev.bootstrap_note ?? 'Eşli referans-bina bootstrap.') : 'Buradaki örnek sayılar araştırma sonucu değildir. Gerçek ölçüm tamamlanınca bu alan otomatik dolar.'}</Note>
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
