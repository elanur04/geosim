// Kapatma / yeni yol etki ölçümü (60 koşu): Harita ve yol düzenleme ve Trafik simülasyonu ekranları aynı sonucu paylaşır.
import { useCallback, useMemo } from 'react';
import useClosureImpact from '../simulation/useClosureImpact';
import { SEEDS } from '../simulation/rng';
import { STUDY_DENSITIES } from './constants';

// Ölçümün ait olduğu değişiklik ve model ayarları; biri değişince eski sonuç gösterilmez. Seçim ayarlardan alınır
// (motorun yeni raporu beklenmeden), böylece ağ kurulurken başlatılan ölçüm de doğru kapatmaya bağlanır.
export function impactKeyOf(target, s, { revision, roads, buildings }) {
  return JSON.stringify([target === 'S2' ? s.connector : target === 'S3' ? [s.closeAt, s.connector] : [s.closeAt, s.closeWayId, s.closureRank], s.profile, s.routing, s.laneMode, s.junctionControl,
    s.signalPolicy, s.signalMode, s.signalCycle, s.protectedLeft, s.signalOverrides, s.floorsMode, revision, roads.length, buildings.length]);
}

// onMeasured({ target, settings, scenario, roads, buildings, transfer, result, key }): ölçüm başladığı andaki değişiklikle birlikte
export default function useImpactStudy({ sim, roads, buildings, transfer, onMeasured }) {
  const closure = useClosureImpact(), connector = useClosureImpact(), both = useClosureImpact(); // ayrı tutulur; biri ötekini silmez
  const s = sim.settings, scenarios = sim.report?.scenarios, revision = transfer?.revision, boundary = transfer?.simRing ?? transfer?.ring ?? undefined;
  const study = useCallback(target => {
    const impact = target === 'S3' ? both : target === 'S2' ? connector : closure;
    const key = impactKeyOf(target, s, { revision, roads, buildings }), current = impact.key === key, scenario = scenarios?.[target];
    return {
      ...impact, current, fresh: current && impact.status === 'done' ? impact.result : null,
      measure: () => impact.run({
        roads, buildings, boundary, profile: s.profile, routing: s.routing, laneMode: s.laneMode, junctionControl: s.junctionControl,
        signalPolicy: s.signalPolicy, signalMode: s.signalMode, signalCycle: s.signalCycle, protectedLeft: s.protectedLeft, signalOverrides: s.signalOverrides,
        floorsMode: s.floorsMode, closeAt: s.closeAt ?? undefined, closeWayId: s.closeWayId ?? undefined,
        closureRank: s.closureRank ?? 0, connector: s.connector ?? undefined, target, densities: STUDY_DENSITIES, seeds: SEEDS,
      }, key, result => { if (scenario) onMeasured?.({ target, settings: s, scenario, roads, buildings, transfer, result, key }); }),
    };
  }, [closure, connector, both, s, scenarios, revision, roads, buildings, boundary, transfer, onMeasured]);
  const { restore: restoreClosure } = closure, { restore: restoreConnector } = connector, { restore: restoreBoth } = both;
  // Kayıtlı deney: saved = { target, settings, result }, ctx = { revision, roads, buildings } (kaydın kendi haritası)
  const restore = useCallback((saved, ctx) => ({ S1: restoreClosure, S2: restoreConnector, S3: restoreBoth })[saved.target](saved.result, impactKeyOf(saved.target, saved.settings, ctx)),
    [restoreClosure, restoreConnector, restoreBoth]);
  return useMemo(() => ({ of: study, restore }), [study, restore]);
}
