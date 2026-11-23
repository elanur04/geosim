// Ekran kaydı: tasarım setindeki 16 ekranın menü grubu, başlığı ve açıklaması.
export const NAV_GROUPS = [
  { title: 'Çalışma alanı', crumb: 'Haritalama', items: [1, 2, 3, 4] },
  { title: 'Simülasyon', crumb: 'Simülasyon', items: [5, 6, 7, 8, 9] },
  { title: 'Araştırma', crumb: 'Araştırma', items: [10, 11, 12, 13] },
  { title: 'Kayıtlar', crumb: 'Kayıtlar', items: [14, 15, 16] },
];

export const SCREENS = {
  1: { nav: 'Çalışma alanları', title: 'Çalışma alanları', subtitle: 'Bir bölge seçin. Haritalayın, düzenleyin ve etkisini test edin.' },
  2: { nav: 'Harita & alan seçimi', title: 'Haritada alan seçimi', subtitle: 'Haritada sınırlandırdığınız alan ayrı bir simülasyon çalışma alanına taşınır.' },
  3: { nav: 'Hibrit analiz', title: 'Bina tespiti & hibrit analiz', subtitle: 'Uydu görüntüsünden düzenlenebilir bina ve yol katmanlarına.' },
  4: { nav: 'Harita düzenleyici', title: 'Harita düzenleyici', subtitle: 'Bina ve yol geometrilerini, özelliklerini ve talep girdilerini düzenleyin.' },
  5: { nav: 'Aktarım kontrolü', title: 'Simülasyona aktarım', subtitle: 'Seçili alanın sınırını, yol bağlantılarını ve aktarılacak sürümü kontrol edin.' },
  6: { nav: 'Senaryo stüdyosu', title: 'Senaryo tasarım stüdyosu', subtitle: 'Aynı alan üzerinde mevcut ağ, yol kapatma ve yeni bağlantı alternatifleri.' },
  7: { nav: 'Trafik simülasyonu', title: 'Trafik simülasyonu', subtitle: 'Seçilen alanda araçların hareketini ve ağın tepkisini inceleyin.' },
  8: { nav: 'Karşılaştırma', title: 'Senaryo karşılaştırması', subtitle: 'Aynı talep ve eşleştirilmiş tohumlarla senaryoların göreli etkisi.' },
  9: { nav: 'Deney merkezi', title: 'Deney merkezi', subtitle: '90 ana koşu ve 60 duyarlılık koşusunu tek deney planında yönetin.' },
  10: { nav: 'Referans çizimi', title: 'Kör referans çizimi', subtitle: 'Yalnızca ham görüntü üzerinden bağımsız referans bina poligonları oluşturun.' },
  11: { nav: 'Model & doğrulama', title: 'Model eğitimi & doğrulama', subtitle: 'Modeli ve güven eşiğini bağımsız D1 penceresinde seçip dondurun.' },
  12: { nav: 'Doğruluk analizi', title: 'Bilimsel doğruluk analizi', subtitle: 'OSM, yapay zekâ ve hibrit yöntemi aynı bağımsız referansla karşılaştırın.' },
  13: { nav: 'Geometri kontrolü', title: 'Geometri & kayma kontrolü', subtitle: 'Poligon geçerliliğini ve çatı–zemin kaymasının sonuçlara etkisini inceleyin.' },
  14: { nav: 'Arşiv & kaynaklar', title: 'Arşiv, sürümler & kaynaklar', subtitle: 'Her çalışma alanını kaynakları, değişiklik geçmişi ve tekrar üretim paketiyle saklayın.' },
  15: { nav: 'Performans', title: 'Performans laboratuvarı', subtitle: 'Analiz süresini ve araç yükü altındaki arayüz performansını ölçün.' },
  16: { nav: 'Rapor & dışa aktarma', title: 'Rapor & dışa aktarma', subtitle: 'Seçilen haritaları, deneyleri ve bilimsel değerlendirmeleri paylaşılabilir çıktıya dönüştürün.' },
};

export const crumbOf = id => NAV_GROUPS.find(g => g.items.includes(id))?.crumb ?? '';
