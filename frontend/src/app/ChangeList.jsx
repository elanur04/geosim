// Değişiklik listesi: kapatılan sokaklar ve yeni yollar tek tek görünür, tek tek geri alınır. Harita ve yol düzenleme ve
// Trafik simülasyonu ekranları aynı listeyi kullanır.
import React from 'react';
import { fmt } from './constants';
import { clearChanges, closuresOf, fullScenario, linksOf, removeClosure, removeLink } from './roadChanges';

// Kullanıcının çizdiği yeni yol kurulamadıysa nedeni
export const LINK_PROBLEMS = {
  far: 'Yolun başı ya da sonu mevcut bir sokağa değmiyor. Yolu bir sokağın üstünde ya da bir kavşakta başlatıp bitirin (köprü ve tünelin ortasına bağlanamaz).',
  same: 'Yolun iki ucu aynı kavşağa denk geliyor. Yolu iki farklı kavşak arasında çizin.',
  adjacent: 'Bu iki kavşak zaten doğrudan bir yolla bağlı.',
  long: 'Yeni yol 600 m\'den uzun olamaz.',
  roads: 'Yeni yol mevcut bir yolu kavşak olmadan kesiyor. Yolu kesmeyecek biçimde yeniden çizin.',
  buildings: 'Yeni yol bir binanın içinden geçiyor. Binaların arasından geçecek biçimde yeniden çizin.',
  invalid: 'Yeni yol kurulamadı. Yeniden çizin.',
};
const closureProblem = r => (r.notFound ? 'Simülasyon ağında bulunamadı.' : r.duplicate ? 'Bu sokak zaten listede.'
  : 'Kapatılırsa bazı yerlere hiç ulaşılamıyor; kapatılmadı.');

export default function ChangeList({ sim, onChange }) {
  const s = sim.settings, closures = closuresOf(s), links = linksOf(s), building = sim.status === 'building';
  if (!closures.length && !links.length) return null;
  const report = building ? null : sim.report, scenarios = report?.scenarios, rejected = report?.rejected;
  const full = scenarios?.[fullScenario(scenarios)];
  const row = (kind, index, item, bad, title, problem) => (
    <li key={`${kind}${index}`} className={bad && !bad.onlyWithLinks ? 'off' : undefined}>
      <i className={kind} aria-hidden="true" />
      <span><b>{title}</b>
        <small>{building ? 'Ağ kuruluyor…' : bad?.onlyWithLinks ? 'Yalnız yeni yolla birlikte kapatılabiliyor (S3).' : bad ? problem : item ? `${kind === 'closed' ? 'Kapalı' : 'Yeni yol'} · ${fmt.int(item.lengthM)} m` : ''}</small></span>
      <button type="button" className="gs-linkbtn" disabled={building} aria-label={`${title}: ${kind === 'closed' ? 'yeniden aç' : 'kaldır'}`}
        onClick={() => { sim.configure(kind === 'closed' ? removeClosure(s, index) : removeLink(s, index)); onChange?.(kind); }}>{bad && !bad.onlyWithLinks ? 'Listeden çıkar' : kind === 'closed' ? 'Yeniden aç' : 'Kaldır'}</button>
    </li>
  );
  return (
    <>
      <ul className="gs-changes" aria-label="Yol değişiklikleri">
        {closures.map((_, i) => {
          const item = full?.closure?.items?.find(c => c.index === i), bad = rejected?.closures?.find(c => c.index === i);
          return row('closed', i, item, bad, (item ?? bad)?.name || `Sokak ${i + 1}`, bad && closureProblem(bad));
        })}
        {links.map((_, i) => {
          const item = full?.connector?.items?.find(c => c.index === i), bad = rejected?.connectors?.find(c => c.index === i);
          return row('added', i, item, bad, `Yeni yol ${i + 1}`, bad && (LINK_PROBLEMS[bad.problem] ?? LINK_PROBLEMS.invalid));
        })}
      </ul>
      {closures.length + links.length > 1 && <button type="button" className="gs-linkbtn" disabled={building} onClick={() => { sim.configure(clearChanges()); onChange?.('all'); }}>Hepsini kaldır</button>}
    </>
  );
}
