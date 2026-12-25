import React, { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Check, Detail, Empty, Note, Panel, Pill, Stat, Stats } from '../app/ui';
import { fmt } from '../app/constants';
import { DT } from '../simulation/engine';
import { downloadFile } from '../app/ui';
import { readFpsTests } from '../app/fpsStats';

const TARGETS = [100, 300, 500];
const BUDGET_MS = 1000 / 30; // 30 FPS kare bütçesi

function useFps() {
  const [fps, setFps] = useState(null);
  useEffect(() => {
    let frames = 0, last = performance.now(), id;
    const loop = now => {
      frames++;
      if (now - last >= 1000) { setFps((frames * 1000) / (now - last)); frames = 0; last = now; }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
  return fps;
}

function deviceProfile() {
  const cores = navigator.hardwareConcurrency, mem = navigator.deviceMemory;
  let gpu = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
  } catch { /* GPU bilgisi alınamadı */ }
  return { cores, mem, gpu };
}

// "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A0) Direct3D11 …)" → "Intel(R) Iris(R) Xe Graphics"
const gpuName = raw => {
  if (!raw) return 'Bilinmiyor';
  const parts = raw.replace(/^ANGLE \(/, '').split(', ');
  return (parts[1] ?? parts[0]).replace(/\s*(\(0x|Direct3D|OpenGL|Metal|vs_).*$/, '').trim() || raw;
};

export default function Screen15Performance() {
  const ws = useWorkspace();
  const fps = useFps();
  const [bench, setBench] = useState({ status: 'idle', results: [], error: '' });
  const workerRef = useRef(null);
  const [device] = useState(deviceProfile);
  useEffect(() => () => workerRef.current?.terminate(), []);

  const start = () => {
    if (ws.simRoads.length < 2) { ws.notify('Yük testi için önce bir alanı analiz edin.', 'error'); return; }
    workerRef.current?.terminate();
    const w = new Worker(new URL('../simulation/perf.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = w;
    setBench({ status: 'running', results: [], error: '' });
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') setBench(b => ({ ...b, results: data.results }));
      else if (data.type === 'done') { setBench({ status: 'done', results: data.results, error: '' }); w.terminate(); }
      else if (data.type === 'error') { setBench({ status: 'error', results: [], error: data.message }); w.terminate(); }
    };
    w.postMessage({ profile: ws.sim.settings.profile, roads: ws.simRoads, buildings: ws.simBuildings, boundary: ws.transfer?.simRing ?? ws.transfer?.ring, targets: TARGETS });
  };

  const log = ws.analysisLog.slice(0, 4);
  const maxStep = Math.max(1, ...bench.results.map(r => r.msPerStep));
  const [fpsTests] = useState(readFpsTests);

  return (
    <>
      <Stats>
        <Stat label="Analiz süresi hedefi" value="≤ 15 sn" hint={log[0] ? `Son analiz: ${fmt.dec(log[0].totalMs / 1000, 1)} sn uçtan uca` : 'Bölge başına uçtan uca'} tone={log[0] && log[0].totalMs > 15000 ? 'amber' : undefined} />
        <Stat label="500 araç hedefi" value="≥ 30 FPS" hint={fps ? `Bu sayfa şu an ${Math.round(fps)} FPS çiziyor` : 'Ayrı eşzamanlı yük testi'} />
        <Stat label="Fizik zaman adımı" value={`${fmt.dec(DT, 1)} sn`} hint="Ekran FPS'sinden bağımsız" />
        <Stat label="Çizim & fizik" value="Ayrı" hint="WebGL / Web Worker" />
      </Stats>
      <div className="gs-grid2">
        <Panel title="100 / 300 / 500 araç fizik yük testi" action={bench.status === 'done' ? <Pill>Ölçüldü</Pill> : bench.status === 'running' ? <Pill tone="amber">Ölçülüyor</Pill> : <Pill tone="muted">Bekliyor</Pill>}>
          {bench.results.length ? (
            <>
              <div className="gs-loadchart">
                {bench.results.map(r => (
                  <div key={r.target}>
                    <span>{r.target} araç</span>
                    <i style={{ width: `${(r.msPerStep / maxStep) * 70}%`, background: r.msPerStep > BUDGET_MS ? '#d67062' : '#58b99e' }} />
                    <b>{fmt.dec(r.msPerStep, 3)} ms/adım</b>
                  </div>
                ))}
              </div>
              <div className="gs-target">Kare bütçesi: 30 FPS → {fmt.dec(BUDGET_MS, 1)} ms. Fizik adımı bu bütçenin çok altında kalmalı.</div>
              <div className="gs-tablewrap">
                <table>
                  <thead><tr><th>Ölçüm</th>{bench.results.map(r => <th key={r.target}>{r.target} araç</th>)}</tr></thead>
                  <tbody>
                    <tr><td>Ulaşılan araç</td>{bench.results.map(r => <td key={r.target}>{r.reached}</td>)}</tr>
                    <tr><td>Adım süresi</td>{bench.results.map(r => <td key={r.target}>{fmt.dec(r.msPerStep, 3)} ms</td>)}</tr>
                    <tr><td>Gerçek zaman katı</td>{bench.results.map(r => <td key={r.target}>{fmt.int(r.realtimeFactor)}×</td>)}</tr>
                  </tbody>
                </table>
              </div>
              {bench.results.some(r => r.reached < r.target) && <Note tone="warning">Bu ağ hedef araç sayısını taşıyamadı (kuyruk girişte birikiyor); daha geniş bir alanla tekrarlayın.</Note>}
            </>
          ) : <Empty>{bench.error || 'Test, seçili alanın yol ağında araç sayısını 100/300/500\'e çıkarıp tek fizik adımının süresini ölçer.'}</Empty>}
        </Panel>
        <Panel title="Analiz süreleri">
          {log.length ? log.map(l => (
            <div key={l.at}>
              <Detail label={`${l.region ?? `${l.lat.toFixed(3)}, ${l.lon.toFixed(3)}`} · ${new Date(l.at).toLocaleTimeString('tr-TR')}`}>{fmt.dec(l.totalMs / 1000, 1)} sn</Detail>
              <div className="gs-progress"><span style={{ width: `${Math.min(1, l.totalMs / 15000) * 100}%`, background: l.totalMs > 15000 ? '#d67062' : undefined }} /></div>
            </div>
          )) : <p className="gs-muted" style={{ fontSize: 11 }}>Bu oturumda tamamlanan YZ analizi yok.</p>}
          <Note>Süreler bu oturumdaki gerçek ölçümlerdir (vektör katmanı + YZ taraması, uçtan uca). Cihaz bilgisi her test kaydına eklenir.</Note>
          <Detail label="Cihaz profili">{device.cores ?? '?'} çekirdek{device.mem ? ` · ${device.mem} GB+` : ''}</Detail>
          <Detail label="GPU">{gpuName(device.gpu)}</Detail>
          <Detail label="Son sunucu süresi">{log[0]?.serverS != null ? `${fmt.dec(log[0].serverS, 1)} sn` : '—'}</Detail>
          <Button primary block disabled={bench.status === 'running'} onClick={start}>{bench.status === 'running' ? 'Ölçülüyor…' : 'Performans testini başlat'}</Button>
        </Panel>
      </div>
      <Panel title="Gerçek çizim hızı · trafik haritasında" action={fpsTests.length > 0 && <Button small onClick={() => downloadFile('fps-olcumleri.json', JSON.stringify(fpsTests, null, 2), 'application/json')}>Kayıtları indir</Button>}>
        {fpsTests.length ? (
          <div className="gs-tablewrap">
            <table>
              <thead><tr><th>Zaman</th><th>Alan</th><th>Ort. araç</th><th>FPS</th><th>p95 kare</th><th>Sonuç</th></tr></thead>
              <tbody>{fpsTests.map(t => (
                <tr key={t.at}><td>{fmt.date(t.at)}</td><td>{t.area}</td><td>{fmt.int(t.meanVehicles)}</td><td>{fmt.dec(t.fps, 1)}</td><td>{fmt.dec(t.p95FrameMs, 1)} ms</td>
                  <td>{t.passed ? <Pill>≥ 30 FPS</Pill> : <Pill tone="amber">Karşılanmadı</Pill>}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty action={<Button small onClick={() => ws.setScreen(7)}>Trafik ekranını aç</Button>}>Henüz ölçüm yok. Trafik simülasyonu ekranında "500 araç FPS testi" düğmesine basın.</Empty>}
      </Panel>
      <Panel title="Yük testi ayrımı">
        <div className="gs-grid2" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <Check title="Araç üretim hızı ≠ aktif araç sayısı">λ değerleri deney talebini belirler.</Check>
          <Check title="150 trafik koşusundan ayrı">500 araç yalnızca yük testinin hedefidir.</Check>
          <Check title="Düşük FPS'de çizim örnekleme">Fizik hesabı ve deney talebi korunur.</Check>
        </div>
      </Panel>
    </>
  );
}
