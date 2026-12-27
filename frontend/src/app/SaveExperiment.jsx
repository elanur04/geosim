// Ölçüm bitince: deneyi haritası ve sonucuyla kaydeder, raporunu açar (Trafik simülasyonu ve Harita ve yol düzenleme)
import React, { useState } from 'react';
import { Button } from './ui';
import { buildExperiment } from './experiments';
import { SAVED_SCREEN } from './screens';

export default function SaveExperiment({ ws, target, result }) {
  const [busy, setBusy] = useState(false);
  const { sim, experiments, transfer } = ws, scenario = sim.report?.scenarios?.[target], id = experiments.idOf(result);
  const open = async () => {
    if (id) { experiments.setSelected(id); ws.setScreen(SAVED_SCREEN); return; }
    setBusy(true);
    try {
      await experiments.save(buildExperiment({ transfer, roads: ws.simRoads, buildings: ws.simBuildings, regionName: ws.regionName, settings: sim.settings, target, scenario, result }));
      ws.notify('Deney kaydedildi; önceki ve yeni hali istediğiniz zaman açabilirsiniz.');
      ws.setScreen(SAVED_SCREEN);
    } catch (e) { ws.notify(e.message, 'error'); } finally { setBusy(false); }
  };
  return <Button block primary disabled={busy || (!id && (!scenario || sim.status === 'building'))} onClick={open}>{busy ? 'Kaydediliyor…' : id ? 'Etki raporunu aç →' : 'Deneyi kaydet ve raporu aç →'}</Button>;
}
