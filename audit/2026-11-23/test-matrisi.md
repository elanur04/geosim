# GeoSim test matrisi ve açık kabul testleri

23 Kasım 2026, revizyon 2. İlk denetim sonuçları aşağıda tarihsel olarak korunmuştur. Kısmi tekrar kontrolünde 11 bulgunun 9’u üretilmedi, QA-10/11 sürdü; QA-05 koruması yine geçti. Tam paket/API/performance yeniden çalıştırılmadı. “Geçti” yalnız belirtilen test katmanını kapsar; jsdom ve motor testleri gerçek WebGL/tarayıcı kullanımının yerine geçmez.

## Çalıştırılan kontroller

| Kontrol | Sonuç | Kanıt ve sınır |
|---|---|---|
| Mevcut frontend testleri | 61/61 geçti | İlk tur 49/49; eşzamanlı kavşak geliştirmesi sonrası son tur 61/61, 6,73 sn |
| Mevcut backend testleri | 51/51 geçti | unittest discover; 1,67 sn; testclient kullanımına ilişkin deprecation uyarısı |
| Üretim derlemesi | Geçti | Vite 8.2.0, son tur 1084 modül; büyük paket uyarısı var |
| Lint | Hata yok, 6 uyarı | Fast Refresh / only-export-components |
| Hook ve saf işlev denetimi | İlk tur: 8 hata; son tekrar: bu 8 hata üretilmedi; QA-05 koruması geçti | verification-current/workspace-checks.json; HTTP/Worker taklitli |
| Ekran bileşeni denetimi | İlk tur: 3 hata; son tekrar: QA-09 üretilmedi, QA-10/11 sürüyor | verification-current/component-checks.json; jsdom, görsel düzen ölçülmedi |
| Avlulu bina talebi | Alan uyumsuzluğu tekrarlandı | demand-check.json |
| Negatif kat sayısı | Backend kabul açığı tekrarlandı | backend-validation-check.json; gerçek DB'ye yazılmadı |
| Güvenli yol kapatma | Ağı bölen fallback tekrarlandı | closure-check.json |
| Aynı veriden web/CLI grafı | Farklı graf ayarları doğrulandı | simulation-smoke.json |
| Gerçek Balat motor denemesi | 9 koşu bitti; motor sayaçlarında 0 kilitlenme, 0 örtüşme | Tek tohum; görsel çarpışma, gerçek trafik kalibrasyonu ve H2 kanıtı değildir |
| Yerel frontend HTTP | 200 | localhost:5173 |
| Model durumu | 200 | Roboflow/GeoAI hazır, YOLO best.pt yok; hazır ifadesi servis kotası doğrulaması değildir |
| Hatalı API girdileri | Beklenen 404/422 | api-checks.json |
| Balat hızlı/hibrit analiz | 200/200 | 1565/1582 nesne; hibritte 25 karo, 0 başarısız; özgün OSM girdisi complete |
| Hibrit tekrar isteği | Aynı run_id | Önbellekli cevap; bağımsız soğuk analiz sayılmaz |
| Son 3 arşiv bütünlüğü | 18 dosya, 0 hash hatası | inventory.json |
| Gerçek tarayıcı uçtan uca | Engellendi | IAB localhost timeout; Windows CUA URL doğrulama engeli. Başka otomasyonla aşılmadı |

## 16 ekranın kapsamı

| Ekran | İncelenen akış | Bu oturumdaki doğrulama | Açık tarayıcı kabul adımları |
|---|---|---|---|
| 01 Çalışma alanları | Liste, hazır/kayıtlı alan açma | API listesi, kod, mevcut kayıt açma testleri | Kart, başlık, kaydedilmemiş değişiklikle geçiş, başarısız açma |
| 02 Alan seçimi | Arama, koordinat, dikdörtgen/poligon, kayıt, aktarım | Hook, kırpma testleri, API giriş sınırı | Arama klavyesi/sonuç yok; haritada seç; iptal; dar ekran; QA-06 |
| 03 Hibrit analiz | Hızlı→AI, kaynak, kısmi sonuç, yeniden deneme | Gerçek API analizleri, kaynak kod | İlerleme/hata görünürlüğü; AI servisi kesintisi; Esri yedek altlık; eksik karo |
| 04 Harita düzenleyici | Sürükle çiz/taşı/köşe, sil, geri al, kaydet | Mevcut jsdom testleri, kat/alan kontrolleri | Gerçek imleç/drag; Ctrl+Z/S; iki sekmede 409; yeniden açma; onay akışı |
| 05 Aktarım | Donmuş geometri, sürüm, uygunluk | Hook ve kod; QA-01/03/14 | Değişen geometri, eski sürüm uyarısı; tüm alan/seçili alan ayrımı |
| 06 Senaryo stüdyosu | S1 seçimi, S2, bağlılık | Motor ve kod; QA-21/25/26 | Yol tıklama, geri al, doğru vurgular, S2 yok durumu |
| 07 Simülasyon | Başlat/duraklat/sıfırla, yoğunluk/tohum/hız, araç takip | Motor testleri; 9 gerçek veri koşusu | 1×/2×/5×/10×, 360 sn sonu, gerçek araç çizimi/çarpışma, yakınlaşma |
| 08 Karşılaştırma | Filtre, eşli fark/GA, boş sonuç | Test ve saf işlev; QA-02/08 | Kısmi koşu, farklı yoğunluk/tohum filtresi, NA gösterimi |
| 09 Deney merkezi | Ana/katsız kollar, plan, durdur | Kod ve gerçek motor smoke | 90+30+30, iptal/devam/yenileme, bilimsel kilit, QA-13/14/20 |
| 10 Referans | Kör çizim, avlu, kayıt, rol, F1, tekrar çizim | Referans koordinat/API testleri ve kod | Gerçek çizim, yakınlaştırma, kaydetmeden çıkış, iki tur körlük, 14 günlük kayıt |
| 11 Model | Aday/eşik, durum, dondur | jsdom QA-09; hook QA-04; model-status | Gerçek D1 adaylarının seçimi; hata/eksik ağırlık; yapılandırma kullanım kanıtı |
| 12 Doğruluk | T1–T3, IoU, kayma, F1/GA | jsdom QA-10/11; backend testleri | Gerçek referans sonrası üç pencere, seçilen kola doğru veri |
| 13 Geometri | Geçerlilik, onarım, kayma | Saf işlev QA-07 ve kod | Sorunlu poligon seç/onar/geri al; Shapely uyumu; kaydırılmış kol |
| 14 Arşiv | Sürüm farkı, kopya, hash, indir/aç | API ve 18 hash kontrolü; kod | İndirmeler, bozuk hash uyarısı, ağ kapalı arşiv açma |
| 15 Performans | Fizik yükü, FPS, analiz süresi | Kod; gerçek API süreleri | 100/300/500 gerçek çizim ve p95 ölçümü; cihaz kaydı; QA-18 |
| 16 Rapor | Kapsam, HTML/PDF, CSV/manifest/GeoJSON | Kod; QA-02/19/23 | Dosya gerçekten insin/açılsın; tablo/harita/GA eşleşsin; PDF sayfa taşmaları |

## Tarayıcı kabul yürüyüşü

1. Yeni oturum aç; ilk yüklemede boş/kısmi/yüklendi durumlarını ve konsolu kaydet.
2. Balat analiz et; doğru kaynak ve 25/25 karo görünümünü API ile karşılaştır.
3. Alan seç; iki ucu dışarıda kalan yolun içerideki kısmının aktarılmasını dene.
4. Ayrı QA çalışma alanı kaydet; sayfayı yenile ve aynı bina/yol sayısıyla aç.
5. Bina çiz/taşı/kat değiştir; yol çiz/tek yön değiştir/sil; her işlemi geri al.
6. İki sekmede aynı sürümü düzenle; eski sekmenin kaydı 409 vermeli ve değişikliği korunmalı.
7. Simülasyona aktar; editöre dönüp kat değiştir; eski kopya uyarısını kontrol et.
8. S0/S1/S2 çalıştır; gösterilen müdahale ve motor ağı aynı olmalı.
9. Oynatma hızlarını, duraklat/sıfırla ve araç takibini dene; 360 sn bitişini kontrol et.
10. Deneyi başlat/durdur/yenile/devam ettir; aynı koşu kimliği iki kez sayılmamalı.
11. Başka bölge aç; eski deneyin yeni bölgeye aitmiş gibi gösterilmediğini kontrol et.
12. Referans çiz/kaydet/yeniden aç; kaydetmeden menü değiştirmenin korunduğunu kontrol et.
13. D1 ölç/dondur; sonraki /analyze isteğinin seçilen provider/eşiği taşıdığını izle.
14. T1–T3 ve duyarlılık filtreleriyle gerçek farklı sonuçların geldiğini doğrula.
15. Arşivden internet olmadan veriyi aç; hash uyuşmazlığı anlaşılır hata vermeli.
16. HTML/PDF/CSV/manifest/GeoJSON indir; dosyaları açıp kimlik, parametre ve görsel eşleşmesini kontrol et.

Her adımda tarayıcı sürümü, ekran boyutu, veri/deney kimliği, adımlar, beklenen/gözlenen sonuç, konsol/ağ hatası ve ekran görüntüsü saklanmalı. Bu listedeki adımlar bu oturumda tarayıcıda tamamlandı olarak işaretlenmemiştir.

## Yeniden çalıştırma

Proje kökünden:

```powershell
node audit/2026-11-23/check-workspace.mjs
node audit/2026-11-23/check-components.mjs
node audit/2026-11-23/check-simulation.mjs
node audit/2026-11-23/check-closure.mjs
```

Mevcut testler README'deki komutlarla çalışır. Backend izole audit kontrolü için backend klasöründe:

```powershell
..\.venv\Scripts\python.exe -m unittest discover -s ../audit/2026-11-23 -p test_backend_audit.py
```

check-api.py normal analiz endpointini çağırır; servis isteği ve analiz arşivi oluşturabilir. Diğer audit betikleri gerçek kullanıcı çalışma alanını değiştirmez. Hata tekrar üretim betiklerindeki reproduced=true, uygulamanın doğru olduğunu değil kaydedilen kusurun mevcut olduğunu ifade eder. Düzeltme sonrası testler beklenen doğru davranışı doğrulayacak regresyon testlerine dönüştürülmelidir.

