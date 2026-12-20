// Trafik haritası açıkken gerçek çizim hızını ölçer: ağ hedef araç sayısına doldurulur, tüm araçlar
// çizilirken 20 sn boyunca kare süreleri toplanır, sonuç kaydedilir ve simülasyon sıfırlanır.
import React, { useEffect, useRef, useState } from 'react';
import { deviceInfo, saveFpsTest, summarizeFrames } from './fpsStats';

const TARGET = 500, SECONDS = 20;

export default function FpsTest({ sim, areaName, notify, drawing }) {
  const [phase, setPhase] = useState('idle'); // idle | filling | measuring
  const [result, setResult] = useState(null);
  const live = useRef(sim.live);
  useEffect(() => { live.current = sim.live; }, [sim.live]);
  const { filled, reset } = sim;

  useEffect(() => { if (phase === 'filling' && filled) setPhase('measuring'); }, [phase, filled]);
  useEffect(() => {
    if (phase !== 'measuring') return undefined;
    const intervals = [], counts = [];
    let last = null, start = null, id, hidden = false;
    const loop = now => {
      if (document.hidden) hidden = true;
      if (start == null) start = now;
      if (last != null && now - start > 1000) { intervals.push(now - last); counts.push(live.current?.vehicles ?? 0); } // ilk saniye ısınma
      last = now;
      if (now - start < (SECONDS + 1) * 1000) { id = requestAnimationFrame(loop); return; }
      const summary = summarizeFrames(intervals, counts, TARGET);
      if (hidden || !summary) notify('Ölçüm geçersiz: test sırasında sekme gizlendi. Yeniden deneyin.', 'error');
      else {
        const record = { ...summary, at: new Date().toISOString(), area: areaName, drawing: drawing ?? 'tüm araçlar', device: deviceInfo() };
        saveFpsTest(record); setResult(record);
      }
      setPhase('idle'); reset();
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [phase, areaName, notify, reset, drawing]);

  return (
    <>
      <button type="button" className="gs-button small" disabled={phase !== 'idle' || sim.status === 'building' || sim.status === 'error'}
        onClick={() => { setResult(null); setPhase('filling'); sim.fill(TARGET); }}>
        {phase === 'filling' ? 'Ağ dolduruluyor…' : phase === 'measuring' ? `Ölçülüyor (${SECONDS} sn)…` : '500 araç FPS testi'}
      </button>
      {result && <span className="gs-footnote" role="status">{Math.round(result.fps)} FPS · {Math.round(result.meanVehicles)} araç · {result.passed ? 'hedef karşılandı' : 'hedef karşılanmadı'}</span>}
    </>
  );
}
