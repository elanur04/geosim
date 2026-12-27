// Ekran kaydı: ekranların menü grubu, simgesi, başlığı ve açıklaması.
import {
  Archive, CarFront, FolderClock, ChartNoAxesCombined, FileText, FlaskConical, Gauge, BrainCircuit, LayoutGrid,
  MapPinned, PenTool, PencilRuler, Route, ScanLine, Send, Shapes, Target,
} from 'lucide-react';

// Günlük kullanım 7 ekranla yürür; tezin deney ve doğruluk ekranları "Araştırma araçları" altında kapalı gelir (folded).
export const NAV_GROUPS = [
  { title: 'Harita', crumb: 'Haritalama', items: [1, 2, 6] },
  { title: 'Simülasyon', crumb: 'Simülasyon', items: [7, 17, 8, 16] },
  { title: 'Araştırma araçları', crumb: 'Araştırma', items: [3, 5, 9, 10, 11, 12, 13, 14, 15], folded: true },
];

export const SCREENS = {
  1: { icon: LayoutGrid, nav: 'Çalışma alanları', title: 'Çalışma alanları', subtitle: 'Bir bölge seçin. Haritalayın, düzenleyin ve etkisini test edin.' },
  2: { icon: MapPinned, nav: 'Harita & alan seçimi', title: 'Haritada alan seçimi', subtitle: 'Haritada sınırlandırdığınız alan ayrı bir simülasyon çalışma alanına taşınır.' },
  3: { icon: ScanLine, nav: 'Hibrit analiz', title: 'Bina tespiti & hibrit analiz', subtitle: 'Uydu görüntüsünden düzenlenebilir bina ve yol katmanlarına.' },
  // 4, 6'nın "Haritayı düzelt" sekmesidir: menüde ayrı yeri yok (tabOf), adresi (#/04) çalışmaya devam eder
  4: { icon: PencilRuler, tabOf: 6, nav: 'Harita ve yol düzenleme', title: 'Harita ve yol düzenleme', subtitle: 'Haritadaki bina ve yolları gerçeğe uygun hale getirin.' },
  5: { icon: Send, nav: 'Aktarım kontrolü', title: 'Simülasyona aktarım', subtitle: 'Seçili alanın sınırını, yol bağlantılarını ve aktarılacak sürümü kontrol edin.' },
  6: { icon: Route, nav: 'Harita ve yol düzenleme', title: 'Harita ve yol düzenleme', subtitle: 'Sokak kapatın, yeni yol ekleyin ve trafiğe etkisini ölçün.' },
  7: { icon: CarFront, nav: 'Trafik simülasyonu', title: 'Trafik simülasyonu', subtitle: 'Seçilen alanda araçların hareketini ve ağın tepkisini inceleyin.' },
  8: { icon: ChartNoAxesCombined, nav: 'Karşılaştırma', title: 'Senaryo karşılaştırması', subtitle: 'Aynı talep ve eşleştirilmiş tohumlarla senaryoların göreli etkisi.' },
  9: { icon: FlaskConical, nav: 'Deney merkezi', title: 'Deney merkezi', subtitle: '90 ana koşu ve 60 duyarlılık koşusunu tek deney planında yönetin.' },
  10: { icon: PenTool, nav: 'Referans çizimi', title: 'Kör referans çizimi', subtitle: 'Yalnızca ham görüntü üzerinden bağımsız referans bina poligonları oluşturun.' },
  11: { icon: BrainCircuit, nav: 'Model & doğrulama', title: 'Model eğitimi & doğrulama', subtitle: 'Modeli ve güven eşiğini bağımsız D1 penceresinde seçip dondurun.' },
  12: { icon: Target, nav: 'Doğruluk analizi', title: 'Bilimsel doğruluk analizi', subtitle: 'OSM, yapay zekâ ve hibrit yöntemi aynı bağımsız referansla karşılaştırın.' },
  13: { icon: Shapes, nav: 'Geometri kontrolü', title: 'Geometri & kayma kontrolü', subtitle: 'Poligon geçerliliğini ve çatı–zemin kaymasının sonuçlara etkisini inceleyin.' },
  14: { icon: Archive, nav: 'Arşiv & kaynaklar', title: 'Arşiv, sürümler & kaynaklar', subtitle: 'Her çalışma alanını kaynakları, değişiklik geçmişi ve tekrar üretim paketiyle saklayın.' },
  15: { icon: Gauge, nav: 'Performans', title: 'Performans laboratuvarı', subtitle: 'Analiz süresini ve araç yükü altındaki arayüz performansını ölçün.' },
  16: { icon: FileText, nav: 'Rapor & dışa aktarma', title: 'Rapor & dışa aktarma', subtitle: 'Seçilen haritaları, deneyleri ve bilimsel değerlendirmeleri paylaşılabilir çıktıya dönüştürün.' },
  17: { icon: FolderClock, nav: 'Kayıtlı deneyler', title: 'Kayıtlı deneyler & etki raporu', subtitle: 'Yaptığınız yol değişikliklerinin önceki ve yeni halini açın; trafiğe etkisini inceleyin.' },
};
export const SCREEN_COUNT = Object.keys(SCREENS).length;
export const SAVED_SCREEN = 17;

// Ekranın menüdeki karşılığı (sekme ise bağlı olduğu ekran)
export const navIdOf = id => SCREENS[id]?.tabOf ?? id;
export const crumbOf = id => NAV_GROUPS.find(g => g.items.includes(navIdOf(id)))?.crumb ?? '';

// Seçili çalışma alanını simüle eden ekranlar: alan değişince bu ekranlar yeni alanla baştan kurulur
export const SIM_SCREENS = [6, 7, 8];
