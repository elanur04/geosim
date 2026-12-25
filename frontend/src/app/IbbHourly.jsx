// İBB ölçümü ile modelin saat saat karşılaştırması (alanın bölgesi, hafta içi). Model değerleri, kayıtlı
// kalibrasyon ayarlarının bugünkü motorla verdiği hızlardır (scripts/check-calibration.mjs); kalibrasyon günündekiler değil.
import React, { useMemo } from 'react';
import { fmt } from './constants';
import { Note, Panel } from './ui';
import LineChart, { AFTER_COLOR, BEFORE_COLOR } from './LineChart';

const hh = h => `${String(h).padStart(2, '0')}:00`;

// Çift saatler kalibrasyonda kullanıldı, tek saatler bağımsız doğrulama
export function hourlyRows(check, obs) {
  return check.rows.map(r => ({ hour: r.hour, observed: r.observed, model: r.model, use: r.use, p25: obs.hours[r.hour]?.speedP25Kmh, p75: obs.hours[r.hour]?.speedP75Kmh }));
}

export default function IbbHourly({ hour, place, live, onPick }) {
  const { covered, check } = place;
  const rows = useMemo(() => hourlyRows(place.check, place.obs), [place]);
  const series = useMemo(() => {
    const use = Object.fromEntries(rows.map(r => [r.hour, r.use]));
    return [{ key: 'o', label: 'İBB ölçümü', color: BEFORE_COLOR, points: rows.map(r => [r.hour, r.observed]) },
      { key: 'm', label: 'Model', color: AFTER_COLOR, points: rows.map(r => [r.hour, r.model]), dots: h => (use[h] === 'validation' ? 'full' : 'ring') }];
  }, [rows]);
  const band = useMemo(() => ({ label: 'Günlerin orta yarısı', points: rows.filter(r => r.p25 != null).map(r => [r.hour, r.p25, r.p75]) }), [rows]);
  const now = hour != null && covered && live?.vehicles ? live.meanSpeedKmh : null;
  return (
    <Panel title="Gerçek hız · model hızı">
      <p className="gs-muted" style={{ margin: '0 0 10px', fontSize: 12 }}>{place.name}, hafta içi. {covered ? 'Bir saate tıklayınca simülasyon o saatin talebiyle çalışır.' : 'Çalıştığınız alan bu bölgenin dışında; grafik yalnız modelin ölçüldüğü yeri gösterir.'}</p>
      <LineChart title="Ortalama hız" unit="km/sa" series={series} band={band} formatX={hh} formatY={v => fmt.dec(v, Number.isInteger(v) ? 0 : 1)} xTicks={[0, 6, 12, 18, 23]} markX={hour} height={170} onPick={covered ? onPick : undefined} />
      {now != null && <Note>Saat {hh(hour)} · canlı koşu şu an {fmt.dec(now, 1)} km/sa; İBB ölçümü {fmt.dec(rows.find(r => r.hour === hour)?.observed, 1)} km/sa.</Note>}
      <p className="gs-footnote">Dolu nokta: kalibrasyonda kullanılmayan doğrulama saati (hata {fmt.dec(check.validation.rmseKmh, 1)} km/sa, %{fmt.dec(check.validation.mapePct, 1)}). Boş nokta: ayarın yapıldığı saat.</p>
      <details className="gs-tabledetails"><summary>Tablo olarak göster</summary>
        <div className="gs-tablewrap"><table>
          <thead><tr><th>Saat</th><th>İBB</th><th>Model</th><th>Fark</th><th>Kullanım</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.hour}><td>{hh(r.hour)}</td><td>{fmt.dec(r.observed, 1)}</td><td>{fmt.dec(r.model, 1)}</td><td>{fmt.dec(r.model - r.observed, 1)}</td><td>{r.use === 'fit' ? 'Kalibrasyon' : 'Doğrulama'}</td></tr>)}</tbody>
        </table></div>
      </details>
    </Panel>
  );
}
