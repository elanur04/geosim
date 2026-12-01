// Referans çiziminin tarayıcıdaki yedeği (QA-16). Sunucuya kayıt başarılı olunca silinir.
export const draftKey = id => `geosim.refDraft.${id}`;

export function readDraft(storage, id) {
  try {
    const draft = JSON.parse(storage.getItem(draftKey(id)));
    return draft?.buildings?.length ? draft : null;
  } catch { return null; }
}

// Yedek, kullanıcı istemeden yok edilmez: "kayıtlıyı kullan" denince ayrı anahtara taşınır.
export function shelveDraft(storage, id) {
  try {
    const raw = storage.getItem(draftKey(id));
    if (raw) storage.setItem(`geosim.refDraftOld.${id}`, raw);
    storage.removeItem(draftKey(id));
  } catch { /* depolama kapalı */ }
}

// Coğrafi koordinata gidip gelen köşeler küsuratta değişir; 0,05 pikselden küçük fark aynı sayılır.
export function sameBuildings(a, b, tolerance = 0.05) {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map(x => [x.id, x]));
  return a.every(x => {
    const y = byId.get(x.id);
    return !!y && x.rings.length === y.rings.length && x.rings.every((r, i) => r.length === y.rings[i].length
      && r.every((p, j) => Math.abs(p[0] - y.rings[i][j][0]) <= tolerance && Math.abs(p[1] - y.rings[i][j][1]) <= tolerance));
  });
}

// Sunucudaki sürümden sonra yazılmış ve ondan farklı yedek
export function draftIsNewer(draft, serverUpdatedAt, serverBuildings) {
  if (!draft || !(Date.parse(draft.savedAt) > Date.parse(serverUpdatedAt))) return false;
  return !sameBuildings(draft.buildings, serverBuildings);
}

// Otomatik kayıt: son değişiklikten 8 sn sonra; aralıksız çizimde en geç 45 sn'de bir.
export const autosaveDelay = (now, dirtySince) => Math.max(500, Math.min(8000, 45000 - (now - dirtySince)));
