// Harita üstünde canlı mini grafikler: aktif araç, ortalama hız ve duran araç payı (simülasyon zamanına göre).
import React, { useEffect, useRef, useState } from 'react';
import { fmt } from './constants';
import { pushSample, stoppedShare } from './vehicleMotion';

function Spark({ label, values, color, format, max }) {
  const W = 132, H = 30;
  const top = Math.max(max ?? 0, ...values, 1e-9);
  const pts = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * W).toFixed(1)},${(H - (v / top) * (H - 2) - 1).toFixed(1)}`).join(' ');
  const now = values[values.length - 1];
  return (
    <div className="gs-spark">
      <span>{label}<b style={{ color }}>{now != null ? format(now) : '—'}</b></span>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {values.length > 1 && <>
          <polygon points={`0,${H} ${pts} ${W},${H}`} fill={color} opacity="0.16" />
          <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
        </>}
      </svg>
    </div>
  );
}

export default function LiveCharts({ live, frame }) {
  const [samples, setSamples] = useState([]);
  const frameRef = useRef(frame);
  useEffect(() => { frameRef.current = frame; }, [frame]);
  useEffect(() => {
    if (!live) { setSamples([]); return; }
    setSamples(list => pushSample(list, { t: live.t, vehicles: live.vehicles, speed: live.meanSpeedKmh, stopped: stoppedShare(frameRef.current) }));
  }, [live]);
  return (
    <div className="gs-livecharts">
      <Spark label="Aktif araç" values={samples.map(s => s.vehicles)} color="#7fd8c0" format={v => Math.round(v)} />
      <Spark label="Ort. hız" values={samples.map(s => s.speed)} color="#8fb8ff" format={v => `${fmt.dec(v, 1)} km/sa`} max={40} />
      <Spark label="Duran araç" values={samples.map(s => s.stopped * 100)} color="#ff8a7a" format={v => `%${Math.round(v)}`} max={100} />
    </div>
  );
}
