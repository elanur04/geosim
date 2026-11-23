// Küçük önizlemeler için hafif SVG harita (kartlar, karşılama alanı, rapor kâğıdı).
// WebGL bağlamı açmaz; aynı ekranda birden çok önizleme güvenle kullanılabilir.
import React, { useMemo } from 'react';
import { localProjector } from './geometry';
import { boundsOfFeatures } from './GeoMap';

const THEMES = {
  vector: { bg: '#11212b', fill: '#183c4c', line: '#418099', road: '#64838c', roadW: 2.4 },
  blueprint: { bg: '#0f1d25', fill: '#16313b', line: '#4b8ea3', road: '#7aa3ad', roadW: 2.2 },
  satellite: { bg: '#1b2a24', fill: '#26678c44', line: '#75c8f4', road: '#ffb35c', roadW: 1.8 },
};

export default function MapPreview({ buildings = [], roads = [], bounds, theme = 'vector', ring, style, maxBuildings = 1600 }) {
  const t = THEMES[theme] ?? THEMES.vector;
  const content = useMemo(() => {
    const box = bounds ?? boundsOfFeatures([...buildings, ...roads]);
    if (!box) return null;
    const proj = localProjector((box.north + box.south) / 2);
    const [x0, y1] = proj([box.west, box.south]), [x1, y0] = proj([box.east, box.north]);
    const w = x1 - x0 || 1, h = y0 - y1 || 1;
    const P = c => { const [x, y] = proj(c); return `${(x - x0).toFixed(1)},${(y0 - y).toFixed(1)}`; };
    const path = ring => ring.map(P).join(' ');
    const polys = [];
    for (const f of buildings.slice(0, maxBuildings)) {
      const g = f.geometry;
      const outer = g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [];
      outer.forEach((rg, i) => polys.push(<polygon key={`${f.id}-${i}`} points={path(rg)} />));
    }
    const lines = roads.map((f, i) => (f.geometry?.type === 'LineString'
      ? <polyline key={`${f.id}-${i}`} points={path(f.geometry.coordinates)} /> : null));
    return { w, h, polys, lines, area: ring ? path(ring) : null };
  }, [buildings, roads, bounds, ring, maxBuildings]);

  return (
    <div style={{ position: 'absolute', inset: 0, background: t.bg, ...style }}>
      {content && (
        <svg viewBox={`0 0 ${content.w} ${content.h}`} className="gs-preview" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" aria-hidden="true">
          <g fill={t.fill} stroke={t.line} strokeWidth="1">
            {content.polys}
          </g>
          <g fill="none" stroke={t.road} strokeWidth={t.roadW} strokeLinejoin="round" strokeLinecap="round">
            {content.lines}
          </g>
          {content.area && <polygon points={content.area} fill="#55e5bb12" stroke="#78efc5" strokeWidth="2.5" strokeDasharray="8 4" />}
        </svg>
      )}
    </div>
  );
}
