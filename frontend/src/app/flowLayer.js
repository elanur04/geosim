// Yol kapatmanın akış değişimi katmanı: trafiğin arttığı sokak kırmızı, azaldığı mavi; kalınlık ve koyuluk
// değişimin büyüklüğüyle. Kapatılan sokak ve küçük değişimler (en az 5 araç/sa ve en büyük değişimin %5'i) çizilmez.
import { PathLayer } from '@deck.gl/layers';

export const FLOW_UP_RGB = [226, 60, 52], FLOW_DOWN_RGB = [70, 140, 230];

// Haritada gösterilecek sokaklar (katmandan ayrı; test edilebilir)
export function visibleFlowChanges(flows) {
  if (!flows?.length) return { data: [], max: 1 };
  const max = Math.max(...flows.map((f) => Math.abs(f.diff)), 1);
  return { data: flows.filter((f) => !f.closed && Math.abs(f.diff) >= Math.max(5, 0.05 * max)), max };
}

export function flowChangeLayer(flows) {
  if (!flows?.length) return null;
  const { data, max } = visibleFlowChanges(flows);
  return new PathLayer({ id: 'flow-change', data, getPath: (d) => d.path, widthUnits: 'meters', widthMinPixels: 2, capRounded: true, jointRounded: true,
    getWidth: (d) => 3 + 7 * Math.abs(d.diff) / max,
    getColor: (d) => [...(d.diff > 0 ? FLOW_UP_RGB : FLOW_DOWN_RGB), 60 + Math.round(170 * Math.abs(d.diff) / max)], pickable: false });
}
