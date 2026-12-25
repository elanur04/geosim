import React, { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import ReferenceAnnotator from '../components/map/ReferenceAnnotator';
import { Button, Empty, Panel, Pill } from '../app/ui';
import { BACKEND_URL, fmt } from '../app/constants';

export function useAnalysisRuns() {
  const [runs, setRuns] = useState([]);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/analysis-runs`);
      if (!response.ok) throw new Error('Analiz arşivi listelenemedi.');
      setRuns((await response.json()).runs); setError('');
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return { runs, error, refresh };
}

// GET /api/analysis-runs → reference_status ('missing' gösterilmez)
const REFERENCE_STATUS = { draft: 'referans taslağı var', complete: 'referans tamamlandı' };

export const runLabel = run => {
  const lat = run.request.latitude;
  const place = Math.abs(lat - 41.5518) < 1e-4 ? 'Kutlubey' : Math.abs(lat - 41.6374) < 1e-4 ? 'Bartın merkez'
    : Math.abs(lat - 41.0295) < 1e-4 ? 'İstanbul / Balat' : `${lat.toFixed(4)}, ${run.request.longitude.toFixed(4)}`;
  return `${place} · eşik ${fmt.dec(run.request.confidence, 2)} · ${fmt.date(run.captured_at)}`;
};

export default function Screen10Reference() {
  const ws = useWorkspace();
  const { runs, error, refresh } = useAnalysisRuns();
  const [selected, setSelected] = useState('');
  const [manifest, setManifest] = useState(null);
  const [busy, setBusy] = useState(false);

  // QA-16: Kaydedilmemiş referans çizimi varken başka ekrana geçişi koru
  const handleDirtyChange = useCallback(isDirty => {
    if (isDirty) {
      ws.setNavigationGuard(() => window.confirm('Kaydedilmemiş referans çiziminiz var. Yine de başka ekrana geçmek istiyor musunuz?'));
    } else {
      ws.setNavigationGuard(null);
    }
  }, [ws]);
  useEffect(() => () => ws.setNavigationGuard(null), [ws]);

  useEffect(() => {
    if (!selected && runs.length) setSelected((runs.find(r => r.status === 'complete' && r.reference_status === 'draft') ?? runs.find(r => r.status === 'complete') ?? runs[0]).id); // yarım kalan çizim öncelikli
  }, [runs, selected]);

  const open = async () => {
    setBusy(true);
    try {
      const response = await fetch(`${BACKEND_URL}/api/analysis-runs/${selected}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Analiz açılamadı.');
      setManifest(data);
    } catch (e) { ws.notify(e.message, 'error'); }
    finally { setBusy(false); }
  };

  return (
    <>
      <div className="gs-banner">
        <b>Körleme açık</b>
        <span>OSM, model çıktıları ve önceki çizimler bu çalışma alanında gizlenir.</span>
        <Pill tone="muted">D1 / T1 / T2 / T3</Pill>
      </div>
      {manifest ? (
        <ReferenceAnnotator key={manifest.id} manifest={manifest} backendUrl={BACKEND_URL}
          onClose={() => { handleDirtyChange(false); setManifest(null); }}
          onReport={ws.setEvaluation}
          onInvalidate={() => ws.setEvaluation(null)}
          onDirtyChange={handleDirtyChange} />
      ) : (
        <Panel title="Referans penceresi seç" action={<Button small onClick={refresh}>Arşivi yenile</Button>}>
          {runs.length ? (
            <>
              <select className="gs-input" value={selected} onChange={e => setSelected(e.target.value)} aria-label="Referans penceresi">
                {runs.map(r => <option key={r.id} value={r.id} disabled={r.status !== 'complete'}>{runLabel(r)}{r.status !== 'complete' ? ' · eksik girdi' : ''}{REFERENCE_STATUS[r.reference_status] ? ` · ${REFERENCE_STATUS[r.reference_status]}` : ''}</option>)}
              </select>
              <p className="gs-footnote">Yalnızca eksiksiz arşivlenmiş analizler (tüm karolar + özgün OSM) referans için açılabilir. Referans, aynı kayıtlı görüntüde OSM/YZ önerileri gösterilmeden çizilir.</p>
              <div className="gs-buttonrow"><Button primary disabled={!selected || busy} onClick={open}>{busy ? 'Açılıyor…' : 'Referans oturumunu aç'}</Button></div>
            </>
          ) : (
            <Empty>{error || 'Arşivlenmiş analiz yok. YZ taraması tamamlanan her analiz otomatik arşivlenir.'}</Empty>
          )}
        </Panel>
      )}
    </>
  );
}
