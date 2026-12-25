// Tek renk sistemi: aynı anlam her ekranda, haritada, açıklama kutusunda ve raporda aynı renk.
// CSS karşılıkları styles/geosim.css :root içindeki --gs-* değişkenleridir (değer değişirse ikisi birlikte değişmeli).
export const PALETTE = Object.freeze({
  accent: [81, 239, 211],   // --gs-accent: seçim, eklenen (YZ binası)
  newRoad: [150, 70, 240],   // senaryoya eklenen yol (akıcı yolun yeşilinden ve akış farkının kırmızı/mavisinden ayrı)
  closure: [190, 255, 0],    // --gs-closure: kapatılan sokak (limon yeşili; başka hiçbir anlamda kullanılmaz)
  good: [92, 200, 140],      // --gs-good: akıcı / iyileşme
  warn: [240, 170, 70],      // --gs-warn: yavaş / dikkat
  bad: [226, 72, 60],        // --gs-bad: kuyruk / kötüleşme / alan dışı
  guide: [190, 120, 255],    // kullanıcının araca verdiği rota
  ink: [10, 30, 30],         // nokta ve çizgilerin koyu kenarı
});

// Akış değişimi: açık → koyu = küçük → büyük fark (en koyu tonlar --gs-flow-up / --gs-flow-down)
export const FLOW_TONES = Object.freeze({
  up: [[255, 158, 140], [244, 84, 66], [200, 24, 30]],
  down: [[150, 200, 255], [76, 146, 245], [28, 86, 214]],
});

// Ortalama kuyruk uzunluğu: kısa / orta / uzun
export const QUEUE_TONES = Object.freeze([[255, 214, 140], [245, 150, 60], [222, 52, 44]]);
export const QUEUE_STEPS_M = Object.freeze([1, 10, 30]);

export const SPILL = Object.freeze({ fresh: [214, 70, 220], old: [240, 196, 60] });

export const hexOf = (rgb) => `#${rgb.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
export const cssRgb = (rgb) => `rgb(${rgb.slice(0, 3).join(',')})`;
