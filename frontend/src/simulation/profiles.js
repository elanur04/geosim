// Model profilleri.
//  - research: araştırma önerisindeki model birebir. Ana deney (150 koşu) yalnız bununla yapılır:
//    her yönde tek şerit, sinyalsiz, kavşakta düğüm başına en az 2 sn aralık (motorda nodeHeadway), serbest akış
//    süresiyle bir kez Dijkstra, 1,5 m birleştirme toleransı, sabit v0, dönüşte yavaşlama yok; talep yalnız bina
//    ağırlıklarından (öneride dış kapı / transit yolculuk yoktur).
//  - advanced: canlı gösterim ve keşif. Çok şerit, OSM ışıkları, öncelik kuralları, dönüş hızı, dış kapılar.
export const PROFILE_LABELS = Object.freeze({
  research: 'Araştırma · önerideki model',
  advanced: 'Gelişmiş · şerit, kavşak kuralı, dış trafik',
});

export const RESEARCH_PROFILE = Object.freeze({
  boundary: null, snapToleranceM: 1.5, speedMode: 'fixed', laneMode: 'single',
  routing: 'static', junctionControl: 'simple', nodeHeadway: 2.0, externalShare: 0, turnSpeeds: false, turnRules: false,
});

// İstenen ayarlar; araştırma profilinde modele ait her ayar profilin değeriyle değiştirilir.
export function applyProfile(settings = {}) {
  return settings.profile === 'research' ? { ...settings, ...RESEARCH_PROFILE } : settings;
}

// Motor seçenekleri (yalnız verilenler; gerisi motor varsayılanı)
export function simulationOptions(settings = {}) {
  const s = applyProfile(settings), out = {};
  for (const k of ['routing', 'junctionControl', 'externalShare', 'nodeHeadway', 'turnSpeeds', 'turnRules', 'signalPolicy', 'tlsGuess', 'signalMode', 'signalCycle', 'protectedLeft', 'signalOverrides']) {
    if (s[k] != null) out[k] = s[k];
  }
  return out;
}
