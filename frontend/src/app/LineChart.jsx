// Ortak çizgi grafik: tek eksen, imleç çizgisi ve o andaki bütün serileri gösteren bilgi kutusu (fare ya da ok tuşları).
import React, { useMemo, useState } from 'react';

// Kıyas renkleri: Önce (mavi) / Sonra (turuncu). Koyu zeminde renk körlüğü ayrımı denetlendi (ΔE ≥ 26).
export const BEFORE_COLOR = '#3987e5', AFTER_COLOR = '#d95926';

// "Güzel" adımlı eksen değerleri (1, 2, 5 × 10ⁿ)
export function niceTicks(lo, hi, count = 4) {
  const span = Math.max(hi - lo, 1e-9), raw = span / count, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * p).find(k => k >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const path = (pts, sx, sy) => { let d = '', pen = false; for (const [x, y] of pts) { if (y == null) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`; pen = true; } return d; };

// series: [{ key, label, color, points: [[x, y|null]], dots: x => 'full' | 'ring' | null }] · band: { label, points: [[x, lo, hi]] }
export default function LineChart({ series, band = null, title, unit = '', height = 150, width = 300, zero = true, formatX = x => x, formatY = y => y, xTicks = null, markX = null, legend = true, onPick }) {
  const [at, setAt] = useState(null);
  const L = 34, R = 10, T = 8, B = 20;
  const { xs, sx, sy, ticks } = useMemo(() => {
    const xs = [...new Set(series.flatMap(s => s.points.map(p => p[0])))].sort((a, b) => a - b);
    const ys = [...series.flatMap(s => s.points.map(p => p[1])), ...(band?.points.flatMap(p => [p[1], p[2]]) ?? [])].filter(v => v != null);
    const ticks = niceTicks(zero ? 0 : Math.min(...ys, 0), Math.max(...ys, zero ? 1 : 0));
    const x0 = xs[0] ?? 0, x1 = xs.at(-1) ?? 1, y0 = ticks[0], y1 = ticks.at(-1);
    return { xs, ticks, sx: x => L + ((x - x0) / ((x1 - x0) || 1)) * (width - L - R), sy: y => T + (1 - (y - y0) / ((y1 - y0) || 1)) * (height - T - B) };
  }, [series, band, width, height, zero]);
  const x = at != null && xs.length ? xs[Math.min(at, xs.length - 1)] : null;
  const nearest = e => { const box = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * width; let k = 0; xs.forEach((v, i) => { if (Math.abs(sx(v) - px) < Math.abs(sx(xs[k]) - px)) k = i; }); return k; };
  const valueAt = s => s.points.find(p => p[0] === x)?.[1];
  const bandAt = band && x != null ? band.points.find(p => p[0] === x) : null;
  const shown = xTicks ?? [...new Set([xs[0], xs[Math.floor(xs.length / 2)], xs.at(-1)])].filter(v => v != null);
  return (
    <figure className="gs-linechart">
      <figcaption><b>{title}</b>{unit && <span>{unit}</span>}</figcaption>
      {legend && series.length > 1 && <div className="gs-linelegend">
        {series.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
        {band && <span><i className="band" />{band.label}</span>}
      </div>}
      <div className="gs-lineplot">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" tabIndex={0} aria-label={`${title}: ${series.map(s => s.label).join(', ')}`} style={onPick ? { cursor: 'pointer' } : undefined}
          onPointerMove={e => setAt(nearest(e))} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onClick={onPick ? e => onPick(xs[nearest(e)]) : undefined}
          onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setAt(k => Math.min(xs.length - 1, Math.max(0, (k ?? (d > 0 ? -1 : xs.length)) + d))); } }}>
          {ticks.map(t => <g key={t}><line x1={L} x2={width - R} y1={sy(t)} y2={sy(t)} className="grid" /><text x={L - 5} y={sy(t) + 3} textAnchor="end">{formatY(t)}</text></g>)}
          {shown.map(t => <text key={t} x={sx(t)} y={height - 5} textAnchor="middle">{formatX(t)}</text>)}
          {band && band.points.length > 1 && <path className="band" d={`${path(band.points.map(p => [p[0], p[2]]), sx, sy)}L${[...band.points].reverse().map(p => `${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('L')}Z`} />}
          {markX != null && <line x1={sx(markX)} x2={sx(markX)} y1={T} y2={height - B} className="mark" />}
          {series.map(s => <path key={s.key} d={path(s.points, sx, sy)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
          {series.map(s => s.dots && s.points.filter(p => p[1] != null && s.dots(p[0])).map(p => <circle key={`${s.key}${p[0]}`} cx={sx(p[0])} cy={sy(p[1])} r="3.4" fill={s.dots(p[0]) === 'ring' ? 'var(--gs-panel)' : s.color} stroke={s.dots(p[0]) === 'ring' ? s.color : 'var(--gs-panel)'} strokeWidth="1.6" />))}
          {x != null && <><line x1={sx(x)} x2={sx(x)} y1={T} y2={height - B} className="cross" />
            {series.map(s => { const y = valueAt(s); return y == null ? null : <circle key={s.key} cx={sx(x)} cy={sy(y)} r="4" fill={s.color} stroke="var(--gs-panel)" strokeWidth="2" />; })}</>}
        </svg>
        {x != null && (
          <div className="gs-linetip" style={sx(x) > width / 2 ? { right: `${100 - (sx(x) / width) * 100 + 3}%` } : { left: `${(sx(x) / width) * 100 + 3}%` }}>
            <em>{formatX(x)}</em>
            {series.map(s => { const y = valueAt(s); return <span key={s.key}><i style={{ background: s.color }} /><b>{y == null ? '—' : `${formatY(y)} ${unit}`}</b>{s.label}</span>; })}
            {bandAt && <span><i className="band" /><b>{formatY(bandAt[1])}–{formatY(bandAt[2])}</b>{band.label}</span>}
          </div>
        )}
      </div>
    </figure>
  );
}
