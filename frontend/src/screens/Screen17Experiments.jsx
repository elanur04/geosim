// Kayıtlı deneyler: her deneyin önceki ve yeni hali yan yana, trafiğe etkisinin raporu ve simülasyonda yeniden açma
import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import GeoMap, { boundsOfFeatures } from '../app/GeoMap';
import { ChangedStreets, ImpactCards } from '../app/ImpactPanel';
import { Button, Empty, Field, Note, Panel, Pill, Segment, downloadFile } from '../app/ui';
import { CHANGE_KIND, CHANGE_STATE, DENSITY_LABELS, SCENARIO_LABELS, fmt } from '../app/constants';
import { changeRows, experimentHtml, mainLevel, metricRows, sourceRows } from '../app/experiments';
import { scenarioShapes } from '../app/roadChanges';
import { flowPaint } from '../app/impact3d';
import { flowChangeLayer, queueLayers } from '../app/flowLayer';
import { QUEUE_STEPS_M, QUEUE_TONES, cssRgb } from '../app/palette';

const NO_CHANGE = { closure: [], connectors: [] };
const TONE = { good: 'gs-green', bad: 'gs-red', flat: 'gs-muted' };

export function ExperimentReport({ rec, onOpen }) {
  const { payload: p } = rec, { result, area } = p;
  const [level, setLevel] = useState(() => mainLevel(result));
  const [view3d, setView3d] = useState(true);
  const [show, setShow] = useState('flow'); // haritada: 'flow' trafik değişimi | 'queue' kuyruklar | 'none'
  const [camera, setCamera] = useState(null);
  const [cameraCmd, setCameraCmd] = useState(null);
  const [street, setStreet] = useState(null);
  const highlight = useMemo(() => scenarioShapes(p.scenario, area.roads), [p.scenario, area.roads]);
  const bounds = useMemo(() => area.bounds ?? boundsOfFeatures(area.roads), [area]);
  const before = useMemo(() => (show === 'queue' ? queueLayers(result.queues?.[level], 's0', 'exp-before') : []), [show, result, level]);
  const after = useMemo(() => (show === 'queue' ? queueLayers(result.queues?.[level], 's1', 'exp-after')
    : show === 'flow' ? (view3d ? flowPaint(result.flows?.[level], street) : flowChangeLayer(result.flows?.[level])) : []), [show, result, level, view3d, street]);
  const pick = f => {
    if (street === f.key) { setStreet(null); return; }
    setStreet(f.key); setShow('flow');
    setCameraCmd({ id: Date.now(), bounds: boundsOfFeatures([{ geometry: { coordinates: f.path } }]) });
  };
  const map = { variant: 'traffic', buildings: area.buildings, roads: area.roads, pickable: false, fitBounds: bounds, view3d, photoGround: true, lightMode: 'day', heightScale: 0.6, syncView: { view: camera, setView: setCamera } };
  const changes = changeRows(result, level), sources = sourceRows(result, p.target, level);
  const print = () => {
    const win = window.open('', '_blank');
    if (!win) { downloadFile('trafik-etki-raporu.html', experimentHtml(rec), 'text/html'); return; }
    win.document.write(experimentHtml(rec)); win.document.close(); setTimeout(() => win.print(), 400);
  };
  return (
    <>
      <Panel title="Önceki ve yeni hali" action={<div className="gs-buttonrow">
        <Segment value={show} onChange={setShow} options={[{ value: 'flow', label: 'Trafik değişimi' }, { value: 'queue', label: 'Kuyruklar' }, { value: 'none', label: 'Yalnız yollar' }]} />
        <Segment value={view3d ? '3' : '2'} onChange={v => setView3d(v === '3')} options={[{ value: '3', label: '3B' }, { value: '2', label: '2B' }]} />
      </div>}>
        <div className="gs-comparemaps">
          <div className="gs-mapframe sim"><GeoMap {...map} highlight={NO_CHANGE} extraLayers={before} cameraCmd={cameraCmd} compass={false} credit={false}><div className="gs-sidelabel before">ÖNCE <span>{CHANGE_STATE[p.target][0]}</span></div></GeoMap></div>
          <div className="gs-mapframe sim"><GeoMap {...map} highlight={highlight} extraLayers={after}><div className="gs-sidelabel">SONRA <span>{CHANGE_STATE[p.target][1]}</span></div></GeoMap></div>
        </div>
        <p className="gs-footnote">{highlight.closure.length > 0 && <><i className="gs-key closed" /> kapalı sokak · </>}{highlight.connectors.length > 0 && <><i className="gs-key added" /> yeni yol · </>}
          {show === 'flow' ? 'kırmızı: daha çok araç geçiyor · mavi: daha az araç geçiyor'
            : show === 'queue' ? QUEUE_TONES.map((c, i) => <React.Fragment key={i}><i className="gs-key" style={{ background: cssRgb(c) }} /> {['kısa', 'orta', 'uzun'][i]} kuyruk ({QUEUE_STEPS_M[i]} m+) · </React.Fragment>) : 'yalnız yol değişiklikleri'}</p>
        <div className="gs-buttonrow">
          <Button primary onClick={() => onOpen(true)}>Önce / sonra canlı izle</Button>
          <Button onClick={() => onOpen(false)}>Simülasyonda aç ve düzenle</Button>
          <Button onClick={print}>Raporu yazdır / PDF</Button>
          <Button onClick={() => downloadFile('trafik-etki-raporu.html', experimentHtml(rec), 'text/html')}>Raporu indir</Button>
        </div>
      </Panel>
      <Panel title="Trafiğe etkisi" action={<Field label="Yoğunluk"><select className="gs-input" value={level} onChange={e => setLevel(e.target.value)}>
        {Object.entries(result.perDensity).map(([l, d]) => <option key={l} value={l}>{DENSITY_LABELS[l] ?? l} · {fmt.int(d.rate * 3600)} araç/saat</option>)}</select></Field>}>
        <ImpactCards fresh={result} level={level} kind={CHANGE_KIND[p.target]} />
        <div className="gs-tablewrap" style={{ marginTop: 12 }}><table>
          <thead><tr><th>Ölçüt</th><th>Önce</th><th>Sonra</th><th>Fark</th><th>%95 güven aralığı</th></tr></thead>
          <tbody>{metricRows(result.perDensity[level]).map(r => <tr key={r.label}><td>{r.label}</td><td>{r.before}</td><td>{r.after}</td><td className={TONE[r.tone]}>{r.diff}</td><td>{r.ci}</td></tr>)}</tbody>
        </table></div>
        <p className="gs-footnote">Yeşil: iyileşme · kırmızı: kötüleşme · gri: fark belirsiz (güven aralığı sıfırı içeriyor).</p>
      </Panel>
      {changes.length > 0 && <Panel title="Her değişikliğin kendi etkisi">
        <ul className="gs-changes">{changes.map(c => <li key={`${c.kind}${c.label}`}><i className={c.kind} aria-hidden="true" /><span><b>{c.label}</b><small>{c.kind === 'closed' ? 'Kapatıldı' : 'Eklendi'} · {fmt.int(c.length)} m</small></span><span>{c.text}</span></li>)}</ul>
      </Panel>}
      {sources.length > 0 && <Panel title="Etki nereden geliyor?">
        <div className="gs-tablewrap"><table>
          <thead><tr><th>Değişiklik</th><th>Yolculuk süresi farkı</th><th>Toplam kuyruk farkı</th></tr></thead>
          <tbody>{sources.map(r => <tr key={r.label}><td>{r.label}</td><td className={TONE[r.travel.tone]}>{r.travel.diff}</td><td className={TONE[r.queue.tone]}>{r.queue.diff}</td></tr>)}</tbody>
        </table></div>
        <p className="gs-footnote">Hepsi mevcut ağa göre, aynı araçlarla ölçülür. İki etki birbirini etkilediği için toplamları "Birlikte" satırına eşit olmayabilir.</p>
      </Panel>}
      <Panel title="En çok değişen sokaklar"><ChangedStreets flows={result.flows?.[level]} selected={street} onPick={pick} /></Panel>
      <Note>Her yoğunlukta {result.seeds} eşleştirilmiş tekrar. Sonuçlar modele dayanır; göreli yorumlanmalıdır.</Note>
    </>
  );
}

export default function Screen17Experiments() {
  const ws = useWorkspace(), x = ws.experiments;
  const { items, selected, setSelected, load, get } = x;
  const [rec, setRec] = useState(null), [problem, setProblem] = useState(''), [name, setName] = useState(null), [confirm, setConfirm] = useState(false);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!selected && items?.length) setSelected(items[0].id); }, [selected, items, setSelected]);
  useEffect(() => {
    let live = true;
    setRec(null); setProblem(''); setName(null); setConfirm(false);
    if (selected) get(selected).then(r => { if (live) setRec(r); }).catch(e => { if (live) setProblem(e.message); });
    return () => { live = false; };
  }, [selected, get]);
  const head = items?.find(i => i.id === selected);
  const attempt = async fn => { try { await fn(); } catch (e) { ws.notify(e.message, 'error'); } };

  if (items && !items.length) return <>{x.error && <Note tone="warning">{x.error}</Note>}
    <Panel><Empty action={<Button primary onClick={() => ws.setScreen(7)}>Trafik simülasyonunu aç →</Button>}>Henüz kayıtlı deney yok. Simülasyonda sokak kapatın ya da yeni yol çizin, "Etki" sekmesinde etkiyi ölçün; ölçüm bitince deney kendiliğinden buraya kaydedilir.</Empty></Panel></>;
  return (
    <div className="gs-experiments">
      <Panel title={`Kayıtlı deneyler${items ? ` · ${items.length}` : ''}`}>
        {x.error && <Note tone="warning">{x.error}</Note>}
        {!items && <p className="gs-muted">Yükleniyor…</p>}
        <ol className="gs-explist">
          {(items ?? []).map(i => <li key={i.id}><button type="button" className={i.id === selected ? 'active' : ''} aria-pressed={i.id === selected} onClick={() => setSelected(i.id)}>
            <b>{i.name}</b><span>{fmt.date(i.created_at)}</span>
            {i.summary.verdict && <small className={i.summary.tone}>{i.summary.verdict} · {fmt.dec(i.summary.before, 1)} → {fmt.dec(i.summary.after, 1)} sn</small>}
          </button></li>)}
        </ol>
      </Panel>
      <div>
        {head && <div className="gs-exphead">
          {name == null ? <><h2>{head.name}</h2><Pill>{head.summary.target} · {SCENARIO_LABELS[head.summary.target]}</Pill></>
            : <form onSubmit={e => { e.preventDefault(); attempt(async () => { await x.rename(head.id, name); setName(null); }); }}><input className="gs-input" autoFocus aria-label="Deney adı" maxLength={160} value={name} onChange={e => setName(e.target.value)} /><Button small primary type="submit" disabled={!name.trim()}>Kaydet</Button><Button small type="button" onClick={() => setName(null)}>Vazgeç</Button></form>}
          {name == null && <span className="gs-buttonrow">
            <Button small onClick={() => setName(head.name)}>Adını değiştir</Button>
            {confirm ? <><Button small danger onClick={() => attempt(() => x.remove(head.id))}>Kalıcı olarak sil</Button><Button small onClick={() => setConfirm(false)}>Vazgeç</Button></> : <Button small onClick={() => setConfirm(true)}>Sil</Button>}
          </span>}
        </div>}
        {problem && <Note tone="warning">{problem}</Note>}
        {selected && !rec && !problem && <Panel><Empty>Deney açılıyor…</Empty></Panel>}
        {rec && <ExperimentReport key={rec.id} rec={{ ...rec, name: head?.name ?? rec.name }} onOpen={compare => ws.openExperiment(rec, compare)} />}
      </div>
    </div>
  );
}
