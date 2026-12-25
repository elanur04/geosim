// Yol kapatmanın akış değişimi katmanı: trafiğin arttığı sokak kırmızı, azaldığı mavi; kalınlık ve koyuluk
// değişimin büyüklüğüyle. Kapatılan sokak ve küçük değişimler (en az 5 araç/sa ve en büyük değişimin %5'i) çizilmez.
// Tekrarlar arasında tutarsız değişimler (%95 güven aralığı sıfırı içeriyor) de çizilmez: bunlar rastgele dalgalanmadır.
import { PathLayer } from '@deck.gl/layers';
import { FLOW_TONES, QUEUE_STEPS_M, QUEUE_TONES, SPILL } from './palette.js';

export { FLOW_TONES };
const NEW_ROAD_NAME = 'Yeni yol'; // impact.js'in eklenen yola verdiği ad


// Haritada gösterilecek sokaklar (katmandan ayrı; test edilebilir)
export function visibleFlowChanges(flows) {
  if (!flows?.length) return { data: [], max: 1, hidden: 0 };
  const real = flows.filter((f) => !f.closed && f.consistent !== false); // eski sonuçlarda alan yok: hepsi gösterilir
  const max = Math.max(...real.map((f) => Math.abs(f.diff)), 1);
  const data = real.filter((f) => Math.abs(f.diff) >= Math.max(5, 0.05 * max));
  const hidden = flows.filter((f) => !f.closed && f.consistent === false && Math.abs(f.diff) >= 5).length;
  return { data, max, hidden };
}

// Yeni yolun kendi rengi ve etiketi var: akış farkı onun üstüne çizilmez (sayısı Etki panelindeki listede)
export const onExistingRoads = (data) => data.filter((f) => f.name !== NEW_ROAD_NAME);

// Değişim büyüklüğü 3 tona ayrılır (en büyük değişime göre üçte bir dilimler); koyu ton = büyük değişim.
// Saydamlık kullanılmaz: turkuaz yolun üstünde soluk renk bulanık görünüyordu.
const CASING = [8, 18, 24, 230];
export const flowTone = (diff, max) => Math.min(2, Math.floor((3 * Math.abs(diff)) / max));
export function flowLegend(flows) {
  const { max } = visibleFlowChanges(flows);
  return [0, 1, 2].map((k) => ({ k, from: Math.round((max * k) / 3), to: Math.round((max * (k + 1)) / 3) }));
}

export const SPILL_NEW_RGB = SPILL.fresh, SPILL_OLD_RGB = SPILL.old;

// Kuyruğu taşan sokaklar: değişiklikten sonra dolanlar. isNew: mevcut ağda taşmıyordu.
export function spillStreets(queues, share) {
  return (queues ?? []).filter((q) => q.s1.spill >= share).map((q) => ({ ...q, isNew: q.s0.spill < share }));
}

export function spillLayer(queues, share) {
  const data = spillStreets(queues, share);
  if (!data.length) return [];
  const common = { data, getPath: (d) => d.path, widthUnits: 'pixels', capRounded: true, jointRounded: true, pickable: false };
  return [new PathLayer({ ...common, id: 'queue-spill-casing', getWidth: 6, getColor: CASING }),
    new PathLayer({ ...common, id: 'queue-spill', getWidth: 3.5, getColor: (d) => [...(d.isNew ? SPILL_NEW_RGB : SPILL_OLD_RGB), 255] })];
}

export function flowChangeLayer(flows) {
  if (!flows?.length) return [];
  const { data: all, max } = visibleFlowChanges(flows), data = onExistingRoads(all);
  // Koyu kenar + renkli çizgi: yolun turkuazından ayrılır; büyük değişim biraz daha kalın
  const common = { data, getPath: (d) => d.path, widthUnits: 'pixels', capRounded: true, jointRounded: true, pickable: false };
  const width = (d) => 2.5 + flowTone(d.diff, max);
  return [new PathLayer({ ...common, id: 'flow-change-casing', getWidth: (d) => width(d) + 2.5, getColor: CASING }),
    new PathLayer({ ...common, id: 'flow-change', getWidth: width, getColor: (d) => [...FLOW_TONES[d.diff > 0 ? 'up' : 'down'][flowTone(d.diff, max)], 255] })];
}

// Öncesi/sonrası haritası: sokak başına ortalama kuyruk (which: 's0' önce, 's1' sonra); 1 m altı çizilmez
export const queueTone = (m) => (m >= QUEUE_STEPS_M[2] ? 2 : m >= QUEUE_STEPS_M[1] ? 1 : 0);
export function queueLayers(queues, which, id) {
  const data = (queues ?? []).filter((q) => (q[which]?.mean ?? 0) >= QUEUE_STEPS_M[0]);
  if (!data.length) return [];
  const common = { data, getPath: (d) => d.path, widthUnits: 'pixels', capRounded: true, jointRounded: true, pickable: false };
  const width = (d) => 2.5 + queueTone(d[which].mean);
  return [new PathLayer({ ...common, id: `${id}-casing`, getWidth: (d) => width(d) + 2.5, getColor: CASING }),
    new PathLayer({ ...common, id, getWidth: width, getColor: (d) => [...QUEUE_TONES[queueTone(d[which].mean)], 255] })];
}
