// Kullanıcının ağda yaptığı değişiklikler: istediği kadar kapatılan sokak ve yeni yol (saf JS; test edilebilir).
// Ayarlarda closeAt ve connector liste olarak tutulur; eski kayıtlardaki tek değer de okunur.
import { asList } from '../simulation/scenarios.js';
import { nearestLine } from './streetTools.js';

export const closuresOf = (s) => asList(s.closeAt);
export const linksOf = (s) => asList(s.connector);

// Değişikliklere uyan senaryo: ikisi de varsa birlikte (S3)
const patch = (closures, links) => ({
  closeAt: closures.length ? closures : null, closeWayId: null, connector: links.length ? links : null,
  scenario: closures.length && links.length ? 'S3' : closures.length ? 'S1' : links.length ? 'S2' : 'S0',
});
export const addClosure = (s, item) => patch([...closuresOf(s), item], linksOf(s));
export const addLink = (s, item) => patch(closuresOf(s), [...linksOf(s), item]);
export const removeClosure = (s, index) => patch(closuresOf(s).filter((_, i) => i !== index), linksOf(s));
export const removeLink = (s, index) => patch(closuresOf(s), linksOf(s).filter((_, i) => i !== index));
export const clearChanges = () => patch([], []);

// Kurulan senaryolardan en kapsamlısı
export const fullScenario = (scenarios) => ['S3', 'S1', 'S2'].find((k) => scenarios?.[k]) ?? null;

// Etki ölçümünün koşu sayısı: önce + sonra; birlikte (S3) ise yalnız kapatma ve yalnız yeni yol da koşulur
export const impactRuns = (target, scenarios) => 30 * (2 + (target === 'S3' ? ['S1', 'S2'].filter((k) => scenarios?.[k]).length : 0));

// Senaryonun haritada çizilecek yolları. closure: kapatılan sokakların çizgileri (index: listedeki sıra),
// connectors: yeni yolların noktaları
export function scenarioShapes(scenario, roads = []) {
  const info = scenario?.closure, link = scenario?.connector;
  const closure = !info ? [] : info.paths?.length || info.items
    ? (info.items ?? [info]).flatMap((c, k) => (c.paths ?? []).map((coordinates, i) => ({ type: 'Feature', id: `${c.id ?? c.wayId}#${i}`, geometry: { type: 'LineString', coordinates },
      properties: { type: 'road', name: c.name ?? null, highway: c.highway ?? null, index: c.index ?? k } })))
    : info.wayId == null ? [] : roads.filter((r) => String(r.id) === String(info.wayId)); // eski kayıt: yol kimliğiyle
  return { closure, connectors: !link ? [] : (link.items ?? [link]).map((c) => c.pathLonLat ?? [c.fromLonLat, c.toLonLat]) };
}

// Tıklanan yer zaten kapalı bir sokaksa listedeki sırası, değilse null (ikinci tıklama sokağı yeniden açar)
export function closedIndexAt(closure, roads, lonLat) {
  const hit = nearestLine(closure, lonLat, 14);
  if (!hit) return null;
  const road = nearestLine(roads, lonLat, 14);
  return !road || hit.distanceM <= road.distanceM + 0.5 ? hit.road.properties.index ?? null : null;
}
