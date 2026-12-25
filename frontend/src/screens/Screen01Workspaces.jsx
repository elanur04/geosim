import React, { useState } from 'react';
import { useWorkspace } from '../app/WorkspaceContext';
import MapPreview from '../app/MapPreview';
import RegionPreview from '../app/RegionPreview';
import balatPreview from '../app/balat-preview.svg?inline';
import { Button, Dialog, Pill } from '../app/ui';
import { fmt } from '../app/constants';
import { loadPresets, savePresets, addRegionPreset, renamePreset, removePreset } from '../app/presets';

function regionStatus(r) {
  if (r.quality?.coverage_reviewed) return { tone: '', text: 'Simülasyona hazır' };
  return { tone: 'amber', text: 'Harita düzenleme' };
}

export default function Screen01Workspaces() {
  const ws = useWorkspace();
  const { regions } = ws.editor;
  const activeId = ws.editor.region?.id;
  const hasMap = ws.roads.length > 0 || ws.buildings.length > 0;
  const [presets, setPresets] = useState(loadPresets);
  const updatePresets = next => { setPresets(next); savePresets(next); };
  const locked = ws.editor.dirty || ws.editor.busy;
  const run = async (action, okText) => {
    try { await action(); if (okText) ws.notify?.(okText); } catch (e) { ws.notify?.(e.message || 'İşlem tamamlanamadı.', 'error'); }
  };
  // Küçük pencere: { kind: 'rename' | 'delete' | 'presetRename' | 'presetRemove', item }
  const [dlg, setDlg] = useState(null);
  const [draft, setDraft] = useState('');
  const ask = (kind, item) => { setDlg({ kind, item }); setDraft(kind === 'rename' ? item.name : kind === 'presetRename' ? item.short : ''); };
  const confirmDialog = () => {
    const { kind, item } = dlg;
    const name = draft.trim();
    if (kind === 'rename') {
      if (!name) return;
      if (name !== item.name) run(async () => {
        await ws.editor.renameSaved(item, name);
        if (presets.some(p => p.regionId === item.id)) updatePresets(presets.map(p => (p.regionId === item.id ? { ...p, short: name } : p)));
      });
    } else if (kind === 'delete') {
      run(async () => { await ws.editor.deleteSaved(item); updatePresets(presets.filter(p => p.regionId !== item.id)); });
    } else if (kind === 'presetRename') {
      if (!name) return;
      updatePresets(renamePreset(presets, item.id, name));
    } else updatePresets(removePreset(presets, item.id));
    setDlg(null);
  };
  const dlgText = dlg && {
    rename: { title: 'Çalışma alanının adını değiştir', ok: 'Kaydet' },
    presetRename: { title: 'Hazır bölgenin adını değiştir', ok: 'Kaydet' },
    delete: { title: 'Çalışma alanını sil', ok: 'Sil', body: `“${dlg.item.name}” tüm sürümleriyle silinecek. Bu işlem geri alınamaz.` },
    presetRemove: { title: 'Hazır bölgeden kaldır', ok: 'Kaldır', body: `“${dlg.item.short}” Hazır bölgeler listesinden kaldırılacak. Çalışma alanı silinmez.` },
  }[dlg.kind];
  const renameRegion = r => ask('rename', r);
  const deleteRegion = r => ask('delete', r);
  const renameShort = p => ask('presetRename', p);
  const openPreset = p => {
    if (p.regionId) { run(async () => { if (await ws.editor.openRegion(p.regionId)) ws.setScreen(4); }); return; }
    ws.analyze({ lat: p.lat, lon: p.lon, zoom: p.zoom, name: p.short, osmOnly: true });
    ws.setScreen(2);
  };

  return (
    <>
      <div className="gs-welcome">
        <div>
          <div className="gs-eyebrow">GEOSIM / KENTSEL KARAR DESTEĞİ</div>
          <h2>Bir alan seç.<br /><em>Olasılıkları gör.</em></h2>
          <p>Uydu görüntüsünden hibrit haritaya,<br />haritadan ölçülebilir trafik senaryolarına.</p>
          <Button primary onClick={() => ws.setScreen(2)}>Yeni çalışma alanı oluştur →</Button>
        </div>
        <div className="gs-hero-map">
          {hasMap ? (
            <MapPreview buildings={ws.buildings} roads={ws.roads} theme="blueprint" />
          ) : (
            <img src={balatPreview} alt="" />
          )}
        </div>
      </div>

      <div className="gs-sectiontitle"><h3>Çalışmaya devam et</h3><span>{regions.length + 1} çalışma alanı</span></div>
      <div className="gs-projects">
        <article className={`gs-project${!activeId ? ' active' : ''}`}>
          {hasMap && (
            <div className="gs-mini-map">
              <MapPreview buildings={ws.buildings} roads={ws.roads} theme="satellite" ring={ws.area?.ring} />
            </div>
          )}
          <div className="gs-projectbody">
            {ws.isAnalyzing || ws.isAiEnriching ? <Pill tone="amber">Analiz sürüyor</Pill>
              : ws.transfer ? <Pill>Simülasyona hazır</Pill> : ws.area ? <Pill tone="amber">Aktarım bekliyor</Pill> : <Pill>Bölge seçimi bekleniyor</Pill>}
            <h3>{ws.area ? ws.areaName : ws.regionName}{ws.area ? ` / ${ws.area.id}` : ''}</h3>
            <p>Etkin oturum · {fmt.int(ws.counts.building)} bina · {fmt.int(ws.counts.road)} yol</p>
            <Button small onClick={() => ws.setScreen(ws.transfer ? 7 : 2)}>Çalışma alanını aç ↗</Button>
          </div>
        </article>
        {regions.map(r => {
          const st = regionStatus(r);
          return (
            <article key={r.id} className={`gs-project${activeId === r.id ? ' active' : ''}`}>
              <div className="gs-mini-map">
                {activeId === r.id ? <MapPreview buildings={ws.buildings} roads={ws.roads} theme="blueprint" />
                  : <RegionPreview id={r.id} revision={r.revision} />}
              </div>
              <div className="gs-projectbody">
                <Pill tone={st.tone}>{st.text}</Pill>
                <h3>{r.name}</h3>
                <p>Kayıtlı çalışma · sürüm {String(r.revision).padStart(2, '0')} · {fmt.date(r.updated_at)}</p>
                <div className="gs-cardactions">
                  <Button small disabled={locked}
                    onClick={async () => { if (await ws.editor.openRegion(r.id)) ws.setScreen(4); }}>Aç ↗</Button>
                  <Button small disabled={locked} title="Bu alanı doğrudan trafik simülasyonunda açar"
                    onClick={async () => { if (await ws.editor.openRegion(r.id)) ws.setScreen(7); }}>Simüle et ↗</Button>
                  <Button small disabled={presets.some(p => p.regionId === r.id)} title="Bu alanı Hazır bölgeler listesine ekler"
                    onClick={() => updatePresets(addRegionPreset(presets, r))}>{presets.some(p => p.regionId === r.id) ? 'Hazır bölgelerde' : '+ Hazır bölge'}</Button>
                  <Button small disabled={locked || activeId === r.id} title={activeId === r.id ? 'Açık alan değiştirilemez; önce başka bir alan açın' : 'Adı değiştir'}
                    onClick={() => renameRegion(r)}>Adı değiştir</Button>
                  <Button small danger disabled={locked || activeId === r.id} title={activeId === r.id ? 'Açık alan silinemez; önce başka bir alan açın' : 'Sil'}
                    onClick={() => deleteRegion(r)}>Sil</Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="gs-sectiontitle"><h3>Hazır bölgeler</h3><span>Tek tıkla analiz</span></div>
      <div className="gs-buttonrow gs-presets">
        {presets.map(p => (
          <span key={p.id} className="gs-preset">
            <Button disabled={ws.isAnalyzing || (p.regionId && locked)} onClick={() => openPreset(p)}>{p.short}</Button>
            <button type="button" className="gs-preset-tool" title="Adı değiştir" aria-label={`${p.short} adını değiştir`} onClick={() => renameShort(p)}>✎</button>
            <button type="button" className="gs-preset-tool" title="Listeden kaldır" aria-label={`${p.short} listeden kaldır`}
              onClick={() => ask('presetRemove', p)}>×</button>
          </span>
        ))}
        {!presets.length && <span className="gs-muted">Liste boş. Yukarıdaki bir çalışma alanında “+ Hazır bölge” ile ekleyebilirsin.</span>}
      </div>

      {dlg && (
        <Dialog narrow eyebrow="ÇALIŞMA ALANLARI" title={dlgText.title} onClose={() => setDlg(null)}
          footer={<><Button onClick={() => setDlg(null)}>Vazgeç</Button>
            <Button primary={!dlg.kind.endsWith('emove') && dlg.kind !== 'delete'} danger={dlg.kind === 'delete' || dlg.kind === 'presetRemove'}
              disabled={dlgText.body === undefined && !draft.trim()} onClick={confirmDialog}>{dlgText.ok}</Button></>}>
          {dlgText.body ? <p>{dlgText.body}</p> : (
            <form onSubmit={e => { e.preventDefault(); confirmDialog(); }}>
              <input className="gs-input" autoFocus maxLength={160} value={draft} onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()} aria-label="Yeni ad" />
            </form>
          )}
        </Dialog>
      )}

      <div className="gs-workflow">
        <span>01 <b>Alan seç</b></span><i>—</i><span>02 <b>Haritayı hazırla</b></span><i>—</i>
        <span>03 <b>Simüle et</b></span><i>—</i><span>04 <b>Karşılaştır</b></span>
      </div>
    </>
  );
}
