// Trafik yükü: araç sayısını koşu durmadan artırıp azaltma ve "yük testi" (araç sayısı artınca trafik nasıl bozuluyor).
import React, { useMemo } from 'react';
import { Minus, Plus, Activity } from 'lucide-react';
import { Button, Note, Panel, Pill } from './ui';
import { fmt } from './constants';
import { LOAD_STEPS, capacityEstimate } from '../simulation/loadTest';
import useLoadTest from '../simulation/useLoadTest';

const perHour = rate => `${fmt.int(Math.round(rate * 3600 / 10) * 10)} araç/sa`;

// Yük eğrisi: x = denenen yükler (eşit aralık), çizgiler: ortalama hız ve tamamlanan yolculuk payı
function LoadChart({ points, current }) {
  const W = 320, H = 130, L = 30, R = 30, T = 10, B = 22;
  const n = points.length, maxV = Math.max(10, ...points.map(p => p.meanSpeedKmh ?? 0));
  const x = i => L + (n > 1 ? (i * (W - L - R)) / (n - 1) : (W - L - R) / 2);
  const ySpeed = v => T + (1 - v / maxV) * (H - T - B), yShare = v => T + (1 - v) * (H - T - B);
  const line = (fn) => points.map((p, i) => (fn(p) == null ? null : `${x(i)},${fn(p)}`)).filter(Boolean).join(' ');
  const cur = points.findIndex(p => Math.abs(p.rate - current) < 1e-9);
  return (
    <svg className="gs-loadchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Yük arttıkça ortalama hız ve tamamlanan yolculuk payı">
      {[0, 0.5, 1].map(f => <line key={f} x1={L} x2={W - R} y1={T + f * (H - T - B)} y2={T + f * (H - T - B)} className="grid" />)}
      {cur >= 0 && <line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} className="now" />}
      <polyline points={line(p => (p.meanSpeedKmh == null ? null : ySpeed(p.meanSpeedKmh)))} className="speed" />
      <polyline points={line(p => (p.completionRate == null ? null : yShare(Math.min(1, p.completionRate))))} className="share" />
      {points.map((p, i) => <circle key={p.rate} cx={x(i)} cy={ySpeed(p.meanSpeedKmh ?? 0)} r="3.5" className={`pt ${p.state.key}`}><title>{`${perHour(p.rate)} · ${p.state.label}`}</title></circle>)}
      <text x={L - 4} y={T + 4} textAnchor="end">{fmt.int(maxV)}</text>
      <text x={L - 4} y={H - B} textAnchor="end">0</text>
      <text x={W - R + 4} y={T + 4}>%100</text>
      <text x={W - R + 4} y={H - B}>%0</text>
      {points.map((p, i) => (i % 2 === 0 || i === n - 1) && <text key={`l${p.rate}`} x={x(i)} y={H - 6} textAnchor="middle">{fmt.dec(p.vehPerHour / 1000, 1)}k</text>)}
    </svg>
  );
}

export default function LoadPanel({ ws }) {
  const { sim } = ws, s = sim.settings, live = sim.live;
  const test = useLoadTest();
  const idx = useMemo(() => {
    let best = 0;
    LOAD_STEPS.forEach((r, i) => { if (Math.abs(r - s.rate) < Math.abs(LOAD_STEPS[best] - s.rate)) best = i; });
    return best;
  }, [s.rate]);
  const change = d => {
    const next = LOAD_STEPS[Math.min(LOAD_STEPS.length - 1, Math.max(0, idx + d))];
    // Listede olmayan (İBB saati / özel) bir yükten, yöne göre en yakın adıma geçilir
    const target = d > 0 ? (LOAD_STEPS.find(r => r > s.rate + 1e-9) ?? next) : ([...LOAD_STEPS].reverse().find(r => r < s.rate - 1e-9) ?? next);
    sim.setLoad(target);
  };
  const key = `${s.scenario}|${s.profile}|${s.closeWayId ?? ''}|${JSON.stringify(s.closeAt ?? null)}|${JSON.stringify(s.connector ?? null)}|${ws.simRoads.length}`;
  const fresh = test.key === key ? test : null;
  const runTest = () => test.start({ roads: ws.simRoads, buildings: ws.simBuildings, boundary: ws.transfer?.simRing ?? ws.transfer?.ring ?? undefined,
    ...s, rates: LOAD_STEPS }, key);
  const cap = fresh?.status === 'done' ? capacityEstimate(fresh.points) : null;

  return (
    <Panel title="Trafik yükü" action={<Pill>{s.scenario}</Pill>}>
      <div className="gs-loadctl">
        <Button aria-label="Araç sayısını azalt" disabled={s.rate <= LOAD_STEPS[0] + 1e-9} onClick={() => change(-1)}><Minus size={14} /> Azalt</Button>
        <div><b>{fmt.int(Math.round(s.rate * 3600 / 10) * 10)}</b><span>araç/saat · λ = {fmt.dec(s.rate, 3)}</span></div>
        <Button primary aria-label="Araç sayısını artır" disabled={s.rate >= LOAD_STEPS.at(-1) - 1e-9} onClick={() => change(1)}><Plus size={14} /> Artır</Button>
      </div>
      <p className="gs-footnote" style={{ margin: '8px 0 0' }}>
        {live ? <>Şu an ağda <b>{fmt.int(live.vehicles ?? 0)}</b> araç · ort. hız <b>{live.vehicles ? `${fmt.dec(live.meanSpeedKmh, 0)} km/sa` : '—'}</b>.</> : 'Simülasyonu başlatın.'}
        {' '}Değişiklik koşuyu durdurmadan uygulanır; yeni gelen araç sayısı hemen değişir.
      </p>
      <div style={{ marginTop: 12 }}>
        {test.status === 'running' && test.key === key
          ? <Button block onClick={test.stop}>Yük testi sürüyor… {test.done} / {test.total} · durdur</Button>
          : <Button block disabled={sim.status === 'building' || ws.simRoads.length < 2} onClick={runTest}><Activity size={14} /> {fresh?.points.length ? 'Yük testini yinele' : 'Yük testi: araç arttıkça ne olur?'}</Button>}
      </div>
      {fresh?.error && <Note tone="warning">{fresh.error}</Note>}
      {fresh?.points.length > 0 && <>
        <LoadChart points={fresh.points} current={s.rate} />
        <div className="gs-loadlegend"><span><i className="speed" />Ortalama hız (km/sa, sol)</span><span><i className="share" />Tamamlanan yolculuk (sağ)</span></div>
        <div className="gs-loadlegend states">{[['free', 'Akıcı'], ['dense', 'Yoğun'], ['congested', 'Sıkışık'], ['jam', 'Kilitlenme']].map(([k, l]) => <span key={k}><i className={`gs-statedot ${k}`} />{l}</span>)}</div>
        {cap != null && <Note>Bu ağ yaklaşık <b>{fmt.int(Math.round(cap / 10) * 10)} araç/saate</b> kadar akıyor; daha fazlasında sıkışıyor (kuyruklar kavşaklara taşıyor, yolculukların bir kısmı süre içinde bitmiyor).</Note>}
        {fresh.status === 'done' && cap == null && <Note tone="warning">En düşük yükte bile ağ sıkışıyor: dar sokaklar ve kavşak kuralları kapasiteyi sınırlıyor.</Note>}
        <div className="gs-tablewrap" style={{ marginTop: 8 }}>
          <table className="gs-loadtable">
            <thead><tr><th>Yük</th><th>Hız</th><th>Gecikme</th><th>Duran</th><th>Biten</th></tr></thead>
            <tbody>{fresh.points.map(p => (
              <tr key={p.rate} className={Math.abs(p.rate - s.rate) < 1e-9 ? 'current' : undefined} title="Bu yükü canlı simülasyonda izlemek için tıklayın" onClick={() => sim.setLoad(p.rate)}>
                <td><i className={`gs-statedot ${p.state.key}`} title={p.state.label} />{perHour(p.rate)}</td>
                <td>{p.meanSpeedKmh == null ? '—' : `${fmt.dec(p.meanSpeedKmh, 0)} km/sa`}</td>
                <td>{p.meanDelayRatio == null ? '—' : `×${fmt.dec(p.meanDelayRatio, 2)}`}</td>
                <td>{p.stoppedShare == null ? '—' : `%${fmt.int(p.stoppedShare * 100)}`}</td>
                <td>{p.completionRate == null ? '—' : `%${fmt.int(p.completionRate * 100)}`}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="gs-footnote">Her yük 2 tekrar × 4 dk ölçümle aynı ağda simüle edilir. Satıra tıklayınca o yük canlı simülasyona uygulanır. Nokta rengi trafik durumudur: hız ve gecikme en düşük yüke göre kıyaslanır (hız %75 / %50 altı, gecikme 1,3 / 1,8 kat, duran %25 / %45, biten yolculuk payında %8 / %20 düşüş); eşikler varsayımdır.</p>
      </>}
    </Panel>
  );
}
