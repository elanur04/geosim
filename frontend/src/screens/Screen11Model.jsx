import React, { useEffect, useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import { Button, Check, Detail, Note, Panel, Pill, Steps } from '../app/ui';
import { BACKEND_URL, MODEL_CONFIDENCE, fmt } from '../app/constants';

const NAMES = { dinov3: 'DINOv3s · HOTOSM (yerel ONNX)', yolo: 'Yerel YOLOv8-seg', roboflow: 'Bulut model', geoai: 'Açık ağırlıklı hazır model (GeoAI)' };
const THRESHOLDS = [0.25, 0.4, 0.6];
const STORE_KEY = 'geosim.frozenModel';

export default function Screen11Model() {
  const ws = useWorkspace();
  const [providers, setProviders] = useState([]);
  const [frozen, setFrozen] = useState(() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)); } catch { return null; } });
  useEffect(() => {
    const c = new AbortController();
    fetch(`${BACKEND_URL}/model-status`, { signal: c.signal }).then(r => r.json()).then(d => setProviders(d.providers ?? [])).catch(() => {});
    return () => c.abort();
  }, []);

  // Gerçek D1 eşik karşılaştırması (referans ekranından) varsa yalnızca ölçülmüş ve hazır modelleri aday yap (QA-09)
  // Ölçülen model, haritadaki son analizin değil, referansı çizilen arşiv kaydının modelidir
  const real = ws.evaluation?.thresholds?.results;
  const measuredProvider = ws.evaluation?.provider ?? ws.meta?.model_provider;
  const rows = ['dinov3', 'yolo', 'roboflow', 'geoai'].map(p => {
    const status = providers.find(x => x.provider === p);
    const realF1 = real && p === measuredProvider ? THRESHOLDS.map(t => real.find(r => r.inference_confidence === t)?.methods.ai.f1 ?? null) : null;
    const complete = !!realF1 && realF1.every(Number.isFinite);
    const ready = status ? !!status.ready : false;
    return { p, status, ready, f1: realF1 ?? [null, null, null], measured: complete, eligible: complete && ready };
  });
  const eligibleRows = rows.filter(r => r.eligible);
  const best = eligibleRows.length
    ? eligibleRows.reduce((a, r) => (Math.max(...r.f1) > Math.max(...a.f1) ? r : a), eligibleRows[0])
    : null;
  const bestIdx = best ? best.f1.indexOf(Math.max(...best.f1)) : -1;
  const anyMeasured = rows.some(r => r.measured);
  // Yapılmamış adımlar yapılmış gibi görünmesin: ince ayar ağırlığı yoksa sıra ilk adımdadır
  const tuned = !!rows.find(r => r.p === 'yolo')?.ready;

  const freeze = () => {
    if (!best || bestIdx < 0) {
      ws.notify('Dondurma için eksiksiz D1 ölçümü ve hazır ağırlığa sahip en az bir aday model gerekli.', 'error');
      return;
    }
    const value = {
      provider: best.p,
      threshold: THRESHOLDS[bestIdx],
      measured: true,
      at: new Date().toISOString(),
      weights_sha256: best.status?.weights_sha256 ?? null,
      evaluation_run: ws.evaluation?.run_id ?? ws.evaluation?.analysis_run_id ?? null,
    };
    try { localStorage.setItem(STORE_KEY, JSON.stringify(value)); } catch { /* tarayıcı depolaması kapalı */ }
    setFrozen(value);
    ws.setFrozenModel?.(value);
    ws.notify(`Model ve eşik donduruldu: ${NAMES[value.provider]} @ ${fmt.dec(value.threshold, 2)}.`);
  };

  return (
    <>
      <Steps items={['Eğitim pencereleri', 'İnce ayar', "D1'de karşılaştır", 'Modeli dondur']} current={frozen ? 3 : tuned || anyMeasured ? 2 : 0} />
      <div className="gs-cols wide">
        <div>
          <Panel title="D1 · model ve güven eşiği karşılaştırması" action={anyMeasured ? <Pill>Ölçülen</Pill> : <Pill tone="muted">Ölçüm bekleniyor</Pill>}>
            <div className="gs-tablewrap">
              <table>
                <thead><tr><th>Model</th><th>Durum</th>{THRESHOLDS.map(t => <th key={t}>{fmt.dec(t, 2)} F1</th>)}<th>Seçim</th></tr></thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.p}>
                      <td>{NAMES[r.p]}</td>
                      <td>{r.status ? (r.status.ready ? <span className="gs-green">Hazır</span> : <span className="gs-amber">Ağırlık yok</span>) : '—'}</td>
                      {r.f1.map((v, i) => <td key={i}>{fmt.dec(v, 2)}</td>)}
                      <td>{best && r.p === best.p ? <Pill>Aday</Pill> : r.measured && !r.ready ? <Pill tone="amber">Ağırlık yok</Pill> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!anyMeasured && <p className="gs-footnote">Ölçülmüş D1 sonucu yok. Referans çizimi ekranında D1 rolündeki bir pencerede "D1 eşiklerini karşılaştır" çalıştırıldığında yalnızca gerçek ve hazır ağırlıklı modeller aday olur.</p>}
          </Panel>
          <Panel title="İnce ayar oturumu" action={<Pill tone="muted">Henüz eğitim yok</Pill>}>
            {/* Uydurma eğri gösterilmez: gerçek eğitim kaydı olunca kayıp eğrisi buraya eklenir */}
            <p className="gs-muted" style={{ padding: '18px 4px', margin: 0 }}>
              Henüz ince ayar eğitimi yapılmadı. Şu an hazır ağırlıklı modeller kullanılıyor; eğitim tamamlanınca kayıp eğrisi burada görünür.
            </p>
            <div className="gs-grid2" style={{ gap: 14 }}>
              <div><Detail label="Eğitim penceresi">3</Detail><Detail label="Çıktı">ONNX / PyTorch</Detail></div>
              <div><Detail label="Ağırlık özeti">{providers.find(p => p.provider === 'yolo')?.weights_sha256?.slice(0, 12) ?? 'SHA-256 (eğitim sonrası)'}</Detail><Detail label="Eğitim betiği">backend/train_building_model.py</Detail></div>
            </div>
          </Panel>
        </div>
        <div>
          <Panel title="Veri ayrımı kuralları">
            <Check state="wait" title="Eğitim / 3 Türkiye penceresi">D1 ve T1–T3 ile kesişmez</Check>
            <Check state={anyMeasured ? 'ok' : 'wait'} title="D1 doğrulama">Model ve eşik burada seçilir</Check>
            <Check state="wait" title="T1–T3 test">Seçim aşamasında kullanılmaz</Check>
            <Note>Kazanan model yalnızca yapay zekâ kolundaki D1 F1 skoruna göre belirlenir. Hibritte aynı eşik kullanılır.</Note>
          </Panel>
          <Panel title="Seçilen yapılandırma">
            <Detail label="Aday">{best ? NAMES[best.p] : 'Ölçülmüş aday yok'}</Detail>
            <Detail label="Güven eşiği">{best ? fmt.dec(THRESHOLDS[bestIdx], 2) : '—'}</Detail>
            <Detail label="Uygulamadaki eşik">{fmt.dec(frozen?.threshold ?? MODEL_CONFIDENCE, 2)}</Detail>
            <Detail label="Durum" tone={frozen?.measured ? 'green' : undefined}>{frozen ? `Donduruldu · ${NAMES[frozen.provider] ?? frozen.provider} @ ${fmt.dec(frozen.threshold, 2)}${frozen.measured ? '' : ' (eski taslak)'}` : 'Dondurulmadı'}</Detail>
            <div className="gs-buttonrow">
              <Button primary disabled={!best} onClick={freeze}>Model ve eşiği dondur</Button>
              <Button onClick={() => ws.setScreen(12)}>Test değerlendirmesine geç</Button>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
