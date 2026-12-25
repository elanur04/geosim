// Önce / sonra: iki 3B harita aynı kamerayla yan yana, iki ağ aynı anda ve aynı araç talebiyle ilerler.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { PathLayer } from '@deck.gl/layers';
import GeoMap from './GeoMap';
import LineChart, { AFTER_COLOR, BEFORE_COLOR } from './LineChart';
import { Button, Pill } from './ui';
import { CHANGE_STATE, fmt } from './constants';
import { LIVE_TOTAL_S } from './liveSim';
import { pushSample, stoppedShare, useSmoothVehicles } from './vehicleMotion';
import { PALETTE } from './palette';
import useSimCompare from '../simulation/useSimCompare';

// Ağdaki toplam kuyruk (m): dur çizgisinden geriye duran araç dizilerinin toplamı
export function totalQueueM(frame) {
  let sum = 0; const q = frame?.queues;
  if (q) for (let i = 0; i < q.length; i += 4) sum += Math.max(0, q[i + 1] - q[i]);
  return sum;
}

const CHARTS = [['speed', 'Ortalama hız', 'km/sa', 0], ['queue', 'Toplam kuyruk', 'm', 0], ['stopped', 'Duran araç payı', '%', 0]];

// lower: değer düşünce iyi olan ölçüt. %3'ten küçük fark tek tekrarda dalgalanma sayılır, iyi / kötü denmez.
function LiveCard({ label, a, b, unit, digits = 0, lower }) {
  const ok = Number.isFinite(a) && Number.isFinite(b), d = ok ? b - a : 0, eps = Math.max(0.5 * 10 ** -digits, 0.03 * Math.abs(a)), tone = !ok || Math.abs(d) < eps ? 'flat' : (d < 0) === lower ? 'good' : 'bad';
  return (
    <div className={`gs-impactcard ${tone}`}>
      <span>{label}</span>
      <b>{ok ? `${fmt.dec(a, digits)} → ${fmt.dec(b, digits)}` : '—'} <small>{unit}</small></b>
      <small>{!ok ? 'Ölçüm 60. sn’de başlar' : tone === 'flat' ? 'Belirgin fark yok' : `${d > 0 ? '+' : '−'}${fmt.dec(Math.abs(d), digits)} ${unit} · ${tone === 'good' ? 'daha iyi' : 'daha kötü'}`}</small>
    </div>
  );
}

export default function CompareStage({ ws, settings, target, highlight, bounds, view, extraAfter, onClose, toolbar }) {
  const cmp = useSimCompare({ settings, target, roads: ws.simRoads, buildings: ws.simBuildings, boundary: ws.simBoundary });
  const [camera, setCamera] = useState(null);
  const a = useSmoothVehicles(cmp.a.frame, { trailLength: 8 }), b = useSmoothVehicles(cmp.b.frame, { trailLength: 8 });
  const net = (n, show) => (n ? (show ? n : { ...n, hideCongestion: true }) : null);
  const netA = useMemo(() => net(cmp.a.network, view.showCongestion), [cmp.a.network, view.showCongestion]);
  const netB = useMemo(() => net(cmp.b.network, view.showCongestion), [cmp.b.network, view.showCongestion]);
  const live = [cmp.a.frame?.live, cmp.b.frame?.live], t = live[0]?.t ?? 0, total = LIVE_TOTAL_S;

  // Kurulum bitince kendiliğinden başlar; kullanıcı duraklattıysa ona dokunulmaz
  const { status, play, pause } = cmp, started = useRef(false);
  useEffect(() => { if (status === 'building') started.current = false; else if (status === 'ready' && !started.current) { started.current = true; play(); } }, [status, play]);

  useEffect(() => { if (status === 'playing' && t >= total) pause(); }, [status, t, total, pause]); // süre dolunca durur

  const [samples, setSamples] = useState([]);
  const fa = cmp.a.frame, fb = cmp.b.frame;
  useEffect(() => {
    if (!fa || !fb || Math.abs(fa.t - fb.t) > 0.05) return; // iki tarafın aynı andaki karesi
    const m = f => ({ speed: f.live.vehicles ? f.live.meanSpeedKmh : null, queue: totalQueueM(f), stopped: stoppedShare(f) * 100 });
    setSamples(list => pushSample(list, { t: fa.t, a: m(fa), b: m(fb) }));
  }, [fa, fb]);
  const charts = useMemo(() => CHARTS.map(([k, title, unit, digits]) => ({ k, title, unit, digits, series: [
    { key: 'a', label: 'Önce', color: BEFORE_COLOR, points: samples.map(s => [s.t, s.a[k]]) }, { key: 'b', label: 'Sonra', color: AFTER_COLOR, points: samples.map(s => [s.t, s.b[k]]) }] })), [samples]);

  // Koşunun başından beri ortalama (anlık değer çok oynar)
  const avg = (side, k) => { const v = samples.map(s => s[side][k]).filter(x => x != null); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };

  // "Önce" haritasında değişecek yer ince kesikli çizgiyle işaretlenir; göz iki haritada aynı yere bakar
  const ghost = useMemo(() => {
    const paths = [...highlight.closure.map(f => ({ path: f.geometry.coordinates, rgb: PALETTE.closure })), ...highlight.connectors.map(path => ({ path, rgb: PALETTE.newRoad }))];
    return paths.length ? [new PathLayer({ id: 'change-ghost', data: paths, getPath: d => d.path, getColor: d => [...d.rgb, 200], getWidth: 2.5, widthUnits: 'pixels', capRounded: true, jointRounded: true, pickable: false, shadowEnabled: false })] : [];
  }, [highlight]);

  const common = { variant: 'traffic', buildings: ws.simBuildings, roads: ws.simRoads, pickable: false, fitBounds: bounds, syncView: { view: camera, setView: setCamera },
    view3d: view.view3d, heightScale: view.heightScale, leftDrag: view.leftDrag, lightMode: view.lightMode, lightHour: settings.ibbHour ?? null, carColors: view.carColors, photoGround: view.groundMode === 'photo' };
  const running = status === 'playing';
  return (
    <div className={`gs-stage gs-compare${view.expanded ? ' expanded' : ''}`}>
      {toolbar}
      <div className="gs-comparemaps">
        <div className="gs-mapframe sim">
          <GeoMap {...common} highlight={{ closure: [], connectors: [] }} extraLayers={ghost} vehicles={a.frame} network={netA} trails={view.showTrails ? a.trails : null} cameraCmd={view.cameraCmd} compass={false} credit={false}>
            <div className="gs-sidelabel before"><i style={{ background: BEFORE_COLOR }} />ÖNCE <span>{CHANGE_STATE[target][0]} · {fmt.int(live[0]?.vehicles ?? 0)} araç</span></div>
          </GeoMap>
        </div>
        <div className="gs-mapframe sim">
          <GeoMap {...common} highlight={highlight} extraLayers={extraAfter} vehicles={b.frame} network={netB} trails={view.showTrails ? b.trails : null}>
            <div className="gs-sidelabel"><i style={{ background: AFTER_COLOR }} />SONRA <span>{CHANGE_STATE[target][1]} · {fmt.int(live[1]?.vehicles ?? 0)} araç</span></div>
            {status === 'building' && <div className="gs-mapempty">İki ağ kuruluyor…</div>}
            {status === 'error' && <div className="gs-mapempty"><div className="gs-note error">{cmp.error}</div></div>}
          </GeoMap>
        </div>
      </div>
      <div className="gs-player">
        <Button primary={!running} disabled={status === 'building' || status === 'error' || t >= total} onClick={running ? cmp.pause : cmp.play}>{running ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}{running ? 'Duraklat' : t > 0 ? 'Sürdür' : 'Başlat'}</Button>
        <Button disabled={status === 'building'} onClick={() => { cmp.reset(); setSamples([]); }}><RotateCcw size={15} />Sıfırla</Button>
        <time>{fmt.clock(t)}</time>
        <div className="gs-track"><span style={{ width: `${Math.min(1, t / total) * 100}%` }} /></div>
        <time>{fmt.clock(total)}</time>
        <select className="gs-input" style={{ width: 70 }} aria-label="Oynatma hızı" value={settings.speed} onChange={e => ws.sim.configure({ speed: Number(e.target.value) })}>
          {[1, 2, 5, 10].map(v => <option key={v} value={v}>{v}×</option>)}
        </select>
        <Button onClick={onClose}>Tek harita</Button>
      </div>
      <div className="gs-comparecards">
        <LiveCard label="Ortalama yolculuk süresi" a={live[0]?.meanTravelTimeS ?? NaN} b={live[1]?.meanTravelTimeS ?? NaN} unit="sn" lower />
        <LiveCard label="Ortalama hız (koşu boyunca)" a={avg('a', 'speed')} b={avg('b', 'speed')} unit="km/sa" digits={1} lower={false} />
        <LiveCard label="Ortalama toplam kuyruk" a={avg('a', 'queue')} b={avg('b', 'queue')} unit="m" lower />
        <LiveCard label="Tamamlanan yolculuk" a={live[0]?.completedTotal ?? NaN} b={live[1]?.completedTotal ?? NaN} unit="araç" lower={false} />
      </div>
      <div className="gs-comparecharts">
        {charts.map(c => <LineChart key={c.k} title={c.title} unit={c.unit} series={c.series} formatX={x => fmt.clock(x)} formatY={y => fmt.dec(y, c.digits)} height={140} width={320} />)}
      </div>
      <p className="gs-footnote"><Pill>Tek tekrar</Pill> Bu görünüm tek bir rastgelelik tohumunun canlı izlenmesidir; sonuç olarak “Etki” sekmesindeki 10 tekrarlı ölçüm kullanılır.</p>
    </div>
  );
}
