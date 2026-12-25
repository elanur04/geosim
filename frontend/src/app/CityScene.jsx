import React from 'react';

// Veri yüklenmeden önce gösterilen dekoratif izometrik şehir (SVG). Veri taşımaz, ekran okuyuculardan gizlenir.
const CELL = { w: 74, h: 37 };          // izometrik hücre yarı genişliği / yarı yüksekliği
const GRID_RADIUS = 6;                  // -6..6 arası blok ızgarası
const VIEW = { x: -360, y: -190, w: 720, h: 380 };
const LANDMARK = { i: -1, j: -1, extra: 75 }; // en yüksek bina

const COLORS = {
  grid: '#35628a', side: '#15315b', shade: '#0b193c', edge: '#538ed0',
  roof: '#224b83', roofTall: '#266a91', roofEdge: '#74c5ff',
  window: '#4677bc', windowLit: '#68f5ff', flowIn: '#4affd8', flowOut: '#ffac63',
};

// Blok yüksekliği: sinüs deseniyle deterministik; rastgelelik yok, her açılışta aynı şehir
const heightAt = (i, j) => 14 + Math.round(58 * Math.sin(i * 32 + j * 13) ** 4) + (i === LANDMARK.i && j === LANDMARK.j ? LANDMARK.extra : 0);

// Arkadan öne çizim sırası için y'ye göre sıralı bloklar
const BLOCKS = (() => {
  const list = [];
  for (let i = -GRID_RADIUS; i <= GRID_RADIUS; i++) {
    for (let j = -GRID_RADIUS; j <= GRID_RADIUS; j++) {
      const x = (i - j) * CELL.w, y = (i + j) * CELL.h;
      if (Math.abs(x) > 450 || y < -220 || y > 340) continue;
      list.push({ x, y, h: heightAt(i, j) });
    }
  }
  return list.sort((a, b) => a.y - b.y);
})();

const GRID_LINES = Array.from({ length: 15 }, (_, i) => (i - 7) * CELL.w + CELL.h);

function Block({ x, y, h }) {
  const floors = Math.floor((h - 5) / 9);
  return (
    <g transform={`translate(${x} ${y})`} stroke={COLORS.edge} strokeWidth=".8">
      <path fill={COLORS.side} d={`M-48 0l48 24 48 -24v-${h}l-48 24 -48 -24Z`} />
      <path fill={COLORS.shade} d={`M0 24l48 -24v-${h}l-48 24Z`} />
      <path fill={h > 60 ? COLORS.roofTall : COLORS.roof} stroke={COLORS.roofEdge} d={`M-48 -${h}l48 -24 48 24 -48 24Z`} />
      {Array.from({ length: floors }, (_, k) => (
        <path key={k} d={`M-42 ${3 - (k + 1) * 9}l42 21 42 -21`} strokeDasharray="4 4" strokeWidth="2"
          stroke={(x + y + k) % 5 ? COLORS.window : COLORS.windowLit} />
      ))}
    </g>
  );
}

export default React.memo(function CityScene() {
  return (
    <svg className="gs-city" viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g transform="matrix(1 .5 -1 .5 0 0)">
        {GRID_LINES.map(p => <path key={p} d={`M-750 ${p}h1500 M${p} -750v1500`} stroke={COLORS.grid} strokeWidth="2" />)}
        {/* Akan trafik: iki yönde hareketli kesikli çizgiler (animasyon theme.css'te) */}
        <path className="gs-flow" stroke={COLORS.flowIn} d="M-730 37H111V-730 M-111 730V-185H730" />
        <path className="gs-flow reverse" stroke={COLORS.flowOut} d="M730 185H-37V730 M730 -37H-730" />
      </g>
      {BLOCKS.map(b => <Block key={`${b.x},${b.y}`} {...b} />)}
    </svg>
  );
});
