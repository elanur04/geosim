# Güncel TÜBİTAK kaynağı ve test sonuçlarının doğrulanması

23 Kasım 2026, revizyon 2. Güncel kaynak: kullanıcının belirttiği `C:/Users/ELANUR BEYCAN/Downloads/tübitak_rapor.pdf` (12 sayfa).

## Sonuç

Güncel öneri, ilk denetimin temel araştırma kapsamını değiştirmiyor. Bununla birlikte ilk raporun bütün ifadelerini ve “26 açık bulgu” sayısını güncel durum olarak kullanmak doğru değil. Kaynak yorumundaki ayrıntılar düzeltildi; sonradan değişen kodda sınırlı tekrar kontrolü yapıldı. Bu işlem tam bir yeniden denetim değildir.

## Öneri karşılaştırması

| Konu | Güncel PDF'deki durum | Denetim raporuna etkisi |
|---|---|---|
| Kapsam | Sayfa 3: 2B bina ayak izi/yol haritası; üç boyutlu fotogrametrik modelleme kapsam dışı | 2D arayüz eksiklik değildir; 3D görünüm zorunlu teslim ölçütü değildir |
| Trafik deneyleri | Sayfa 6–7 ve 9: T2, 3 senaryo ×3 yoğunluk ×10 tohum =90 ana; 30 OSM ve 30 kat=1 ek koşu | 150 koşuluk plan ve eksik OSM koluna ilişkin ilk değerlendirme yöntem açısından geçerli |
| Trafik modeli | Sayfa 6: dt=0,1 s; 60 sn ısınma +300 sn ölçüm; statik Dijkstra; yön başına tek şerit; sinyalsiz düğüm geçişi ≥2 sn | Dinamik rota/çok şerit/sinyal seçeneklerini araştırma profilinden ayırma önerisi korunuyor |
| Tohum numaraları | Sayfa 6: Mulberry32 ve on sabit tohum var; 202601…202610 sayıları artık yazılmıyor. Bootstrap'ta 2.000 tekrar var, 2026 tohumu yazılmıyor | Eski rapordaki kesin sayılar zorunlu TÜBİTAK koşulu olarak sunulmamalı; uygulama ayarı olarak seçilip kaydedilebilir |
| H1 ve 5 F1 puanı | Sayfa 3–4 ve 8: iki karşılaştırmada güven aralığı alt sınırının sıfır üstünde olması H1 ölçütü; 5 F1 puanı ayrı pratik anlamlılık eşiği | 5 puan garanti edilecek artış gibi okunmamalı; gerçek fark ve belirsizlik raporlanmalı |
| D1/T1/T2/T3 ve referans | Sayfa 6: yaklaşık 100 bina/pencere; kör çizim; %20 tekrar çizim için en az iki hafta. Sayfa 8: tekrar çizim IoU≥0,85 | Referans ihtiyacı ve 14 günlük takvim bağımlılığı korunuyor |
| Yerel model ve seçim | Sayfa 5–6 ve 8: üç ayrık eğitim penceresi, YOLOv8-seg ince ayarı; D1'de model ve 0,25/0,40/0,60 eşik seçimi | Yerel model denemesi ve gerçek D1 verisiyle dondurma gerekliliği korunuyor |
| Doğruluk ve kayma | Sayfa 5–7: özgün OSM/AI/hibrit; IoU 0,50 ve 0,30; kayma uygulanmış ayrı duyarlılık kolu; 2.000 bootstrap | Kayma kolu ve pencere filtresine ilişkin bulguların dayanağı sürüyor |
| Performans | Sayfa 4 ve 9: 500 eşzamanlı araçta ≥30 FPS, bölge başına ≤15 sn. Sayfa 9 B planı: fizik hesabı korunarak çizim örneklenebilir | Önceki “500 aracın tamamı mutlaka çizilmeli” yorumu fazla katıydı. Gerçek harita yükü, aktif/çizilen araç sayısı ve örnekleme modu ayrı kaydedilmeli; boş sayfa FPS'si yine kanıt değildir |
| Diğer değişiklikler | Özet kısaltılmış, atıflar/kaynakça düzeltilmiş, küçük örneklemde geniş güven aralıkları vurgulanmış; eski ön denemedeki 0,25 eşiğinin bazı ayrıntıları çıkarılmış | Bunlar ilk kod/API gözlemlerini geçersiz kılmıyor; yeni sonuç veya ek deney yapılmış gibi yorumlanmıyor |

İki dosyanın SHA-256 değerleri farklı. Tam fark `tubitak-version-diff.txt`, karşılaştırma özeti `tubitak-version-comparison.json`, güncel metin `tubitak-current-source.txt` dosyalarında tutulur. Sayfa 3, 6, 8 ve 9 görsel olarak da incelendi.

## Kısmi kod tekrar kontrolü

İlk denetimden sonra çalışma kopyası değişmişti. `check-workspace.mjs` ve `check-components.mjs` yeniden çalıştırıldı. Aşağıdaki durumlar yalnız bu kontrollerin kapsamını ifade eder:

| Durum | Kayıtlar | Sayı |
|---|---|---:|
| Eski hata artık tekrar üretilmedi | QA-01, QA-02, QA-03, QA-04, QA-06, QA-07, QA-08, QA-09, QA-22 | 9 |
| Hata tekrar üretildi | QA-10 pencere filtresi; QA-11 kayma kolu seçimi | 2 |
| Bu turda yeniden denetlenmedi | QA-12/13/14/15/16/17/18/19/20/21/23/24/25/26/27 | 15 |
| Önceden elenen şüphe; koruma tekrar geçti | QA-05, düzenleme sırasında AI isteğinin iptali | Açık bulgu sayısına dahil değil |

QA-03 için eski denetim betiği sadece alan halkası karşılaştırmasını kopyalıyordu. Güncel ekran `transferStale` durumunu kullanıyor. Betik bu yeni dışa açılan durumu okuyacak şekilde düzeltildi; bina katı değişince `dirty=true` ve `transferStale=true` görüldü. Bu düzeltme yapılmadan eski betiğin çıktısıyla yeni sürümde hata sürüyor denemezdi.

Dokuz maddenin tam kapanışı için kabul ölçütlerinin bütünü ve ilgili gerçek tarayıcı akışları da doğrulanmalıdır. Örneğin örnek F1 artık aday kazanmasa da model seçiminin bütün veri/manifest bağları bu tek kontrolle tamamlanmış sayılmaz.

Son tekrar çıktıları `verification-current/` içinde zaman bilgisi ve ilgili kaynak hash'leriyle saklandı. İlk rapor metinleri `initial-report/` içinde, önce verilen PDF de ilk dosya adıyla korunuyor. Yeni PDF revizyon 2 olarak ayrı üretilir.

Kök denetim klasöründeki `workspace-checks.json` ve `component-checks.json` dosyaları tekrar çalıştırmalarda güncellenmiştir; bunlar ilk çalıştırmanın değişmez ham kaydı olarak kullanılmamalıdır. İlk bulguların anlatımı eski PDF/metinlerde korunur; bu revizyonun ham tekrar sonuçları ayrı klasördedir.

## Değişmeyen sınırlar

- 61 frontend +51 backend testinin geçmesi ilk denetim anındaki sonuçtur. Bu turda tam test paketi, üretim derlemesi veya API süreleri tekrar ölçülmedi.
- Referans/veri envanteri ilk denetim anına aittir; bu turda veritabanları yeniden sayılmadı.
- Gerçek tarayıcı uçtan uca kabulü, mobil görünüm ve 500 araçlı WebGL performansı tamamlanmış değildir.
- “26 bulgu” ilk denetim envanteridir. Güncel olarak 26 açık hata var veya yalnızca 2 hata kaldı denemez.
- Altı haftalık yol haritasının ana sırası geçerli; 150–225 saat tahmini ilk denetim içindir, güncel kalan iş tahmini olarak kullanılmamalıdır.
