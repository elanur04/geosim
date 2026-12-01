# GeoSim hata kaydı

23 Kasım 2026 · İlk denetim envanteri: 26 bulgu (19 P1, 7 P2). Revizyon 2: güncel kaynak ve kısmi tekrar kontrolü.

**Güncel durum:** QA-01/02/03/04/06/07/08/09/22 tekrar kontrollerinde artık üretilmiyor; QA-10/11 tekrar üretiliyor. Diğer 15 bulgu bu turda yeniden denetlenmedi. Aşağıdaki adımlar ve gözlemler ilk sürüme aittir; 26 sayısı güncel açık hata sayısı değildir. Gerçek tarayıcı kapanışı tümü için bekliyor. Güncel kanıtlar `verification-current/` klasöründedir.

P1, doğru sonuç üretimini, araştırma geçerliliğini veya veri korunmasını etkiler; bilimsel teslimden önce kapanmalıdır. P2, belirli bir akışın doğruluğunu/kullanılabilirliğini etkiler. Sistem genelini durduran P0 doğrulanmadı. Bu bir tam güvenlik sertifikasyonu veya tamamlanmış tarayıcı kabul testi değildir.

Çalıştırılan kontroller React/jsdom, saf işlevler, gerçek veriyle motor deneyi ve izole backend doğrulamasıdır. “Kod incelemesi” yazanların mantık hatası/geliştirme boşluğu kaynakta saptandı; gerçek tarayıcı tekrar adımları henüz işletilmedi. Kaynak satırları inceleme anına aittir; eşzamanlı geliştirme nedeniyle değişebilir.

| Kimlik | Öncelik | Bulgu | Kanıt |
|---|---|---|---|
| QA-01 | P1 | Yeni bölge açılınca eski simülasyon alanı kalıyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-02 | P1 | Eski deney ve doğruluk sonucu yeni bölgeye taşınıyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-03 | P1 | Aktarım sonrası düzenleme için güncellik uyarısı yok | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-04 | P1 | Dondurulan model ve eşik gerçek analiz isteğine bağlanmıyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-06 | P1 | Alanı kesen yolun iki ucu dışarıdaysa yol kayboluyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-07 | P2 | Geometri ekranı sıfır alanlı poligonu geçerli sayıyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-08 | P1 | Eksik seyahat süresi sıfırmış gibi istatistiğe giriyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-09 | P1 | Örnek F1 değerleri gerçek model seçiminde aday oluyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-10 | P2 | T1 T2 T3 filtresi tabloyu filtrelemiyor | Çalıştırılarak doğrulandı |
| QA-11 | P1 | Kayma düzeltmeli kol seçimi sonuçlara uygulanmıyor | Çalıştırılarak doğrulandı ve kod incelemesi |
| QA-12 | P1 | Simülasyon talebinde avlular düşülmüyor ve çok parçalı bina eksik hesaplanıyor | Çalıştırılarak doğrulandı; MultiPolygon kısmı kod incelemesi |
| QA-13 | P1 | 150 koşuluk planın OSM kolu uygulamada eksik | Kod incelemesi |
| QA-14 | P1 | Bilimsel deney uygunluğu başlatmayı gerçekten kısıtlamıyor | Kod incelemesi |
| QA-15 | P1 | Tekrar çizim denetimi metin ve form düzeyinde kalmış | Kod incelemesi |
| QA-16 | P1 | Referans düzenlemeleri navigasyonda kaybolabilir ve eski F1 geçerli kalır | Kod incelemesi |
| QA-17 | P2 | Arşiv ekranı kayıtlı haritayı aynı girdilerle açmıyor | Kod incelemesi |
| QA-18 | P1 | 500 araç 30 FPS hedefini ölçen birleşik test yok | Kod incelemesi |
| QA-19 | P1 | Dışa aktarılan manifest koşunun sabit girdilerini temsil etmiyor | Kod incelemesi |
| QA-20 | P1 | Deney sonuçları yenilemede kayboluyor | Kod incelemesi |
| QA-21 | P1 | Web ve komut satırı aynı yol grafını üretmiyor | Gerçek veriyle çalıştırılarak doğrulandı |
| QA-22 | P2 | Koordinat hatası kullanıcıya anlaşılmaz biçimde gösteriliyor | İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi |
| QA-23 | P2 | Rapor önizlemesindeki harita dışa aktarılan raporda yok | Kod incelemesi |
| QA-24 | P2 | Kat sayısı backend tarafından doğrulanmıyor | İzole backend deneyiyle doğrulandı |
| QA-25 | P2 | S2 haritası S1'de kapatılan yolu da vurguluyor | Kod incelemesi |
| QA-26 | P1 | Güvenli kapatma bulunmayınca ağı bölen S1 yine oluşturuluyor | Çalıştırılarak doğrulandı |
| QA-27 | P1 | Yeni editörde geometri ve kapsam onayını tamamlama yolu yok | Kod incelemesi |

## QA-01 Yeni bölge açılınca eski simülasyon alanı kalıyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/app/useGeoWorkspace.js:278`.
- **Tekrar adımları:** Balat'ta alan seç → simülasyona aktar → başka bölgeyi analiz et.
- **Gözlenen:** Etkin bölge NEW REGION olurken simülasyon kopyası İstanbul / Balat kaldı.
- **Düzeltme:** Aktarım bilinçli olarak korunacaksa ayrı çalışma adıyla açıkça gösterilmeli; bölge değiştirme eski seçimi/aktarımı temizlemeli veya kullanıcıya açık seçim sunmalı.
- **Kapanış ölçütü:** Bölge A→B geçişinde üst başlık, harita, simülasyon, rapor aynı kayıt kimliğine bağlı olsun.
- **Ek kanıt:** `workspace-checks.json`.

## QA-02 Eski deney ve doğruluk sonucu yeni bölgeye taşınıyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/app/useGeoWorkspace.js:47`.
- **Tekrar adımları:** A bölgesinde deney/F1 oluştur → B bölgesini aç → karşılaştırma ve rapora git.
- **Gözlenen:** A'nın koşusu ve old-run değerlendirmesi bellekte kaldı; sonuç ekranı başlığı güncel çalışma alanından üretiliyor.
- **Düzeltme:** Sonuçları regionId+revision+analysisRun+configHash ile sakla; etkin alan değişince eski sonucu otomatik ilişkilendirme.
- **Kapanış ölçütü:** B raporuna A sonucu yazılamasın; eski deneyi açık kimliğiyle seçmek mümkün olsun.
- **Ek kanıt:** `workspace-checks.json`.

## QA-03 Aktarım sonrası düzenleme için güncellik uyarısı yok

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/screens/Screen05Transfer.jsx:12`.
- **Tekrar adımları:** Alanı aktar → aynı bina için kat sayısını 8 yap → aktarım ekranına dön.
- **Gözlenen:** Düzenleyici dirty=true; stale=false. Kontrol yalnız halka nesnesinin değişmesine bakıyor.
- **Düzeltme:** Halka yanında geometri/özellik revizyonu veya hash karşılaştır; yeniden aktar düğmesini bu durumda göster.
- **Kapanış ölçütü:** Kat/yol/yön/bina değişimi eski kopyayı geçersiz veya açıkça eski sürüm olarak işaretlesin.
- **Ek kanıt:** `workspace-checks.json`.

## QA-04 Dondurulan model ve eşik gerçek analiz isteğine bağlanmıyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/app/useGeoWorkspace.js:107`.
- **Tekrar adımları:** Modeli GeoAI 0,60 olarak dondur → yeni analiz çalıştır.
- **Gözlenen:** İstek yine roboflow ve 0,40 gönderiyor. Dondurma yalnız localStorage kaydı.
- **Düzeltme:** Doğrulanmış model yapılandırmasını tek kaynaktan analiz isteğine, arşive ve değerlendirmeye bağla.
- **Kapanış ölçütü:** Dondurulmuş provider/eşik/ağırlık hash'i sonraki istekte ve manifestte birebir aynı olsun.
- **Ek kanıt:** `workspace-checks.json`.

## QA-06 Alanı kesen yolun iki ucu dışarıdaysa yol kayboluyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/app/geometry.js:101`.
- **Tekrar adımları:** [0,1] karesini seç; (-1,0.5)→(2,0.5) yolunu kırp.
- **Gözlenen:** İçeride (0,0.5)→(1,0.5) parçası beklenirken sıfır parça çıktı.
- **Düzeltme:** Her segmentin sınır kesişimlerini hesaplayan gerçek poligon kırpma kullan; içbükey alanları da kapsa.
- **Kapanış ölçütü:** İki uç dışarıda, bir uç içeride, sınır üstünde ve çoklu giriş/çıkış vakalarında yol parçaları ve kimlikleri korunsun.
- **Ek kanıt:** `workspace-checks.json`.

## QA-07 Geometri ekranı sıfır alanlı poligonu geçerli sayıyor

- **Öncelik / kanıt:** P2 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/app/geometry.js:166`.
- **Tekrar adımları:** (0,0),(1,1),(2,2),(0,0) kapalı halkasını kontrol et.
- **Gözlenen:** polygonIssues boş liste döndürüyor; alan sıfır ve köşeler aynı doğru üzerinde.
- **Düzeltme:** Özgün köşe sayısı, pozitif alan, delik yerleşimi ve backend Shapely sonucu ile ortak doğrulama yap.
- **Kapanış ölçütü:** UI geçerli dediği geometriyi backend reddetmesin; sıfır alan açık hata olsun.
- **Ek kanıt:** `workspace-checks.json`.

## QA-08 Eksik seyahat süresi sıfırmış gibi istatistiğe giriyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/app/batchStats.js:40`.
- **Tekrar adımları:** Aynı tohumda S0 seyahat süresi null, S1 süresi 10 olan çifti karşılaştır.
- **Gözlenen:** 10-null=10 nedeniyle n=1 ve ortalama fark=10 çıktı; geçerli çift sayısı 0 olmalı.
- **Düzeltme:** Çıkarma işleminden önce iki değerin de sonlu sayı olduğunu doğrula; dışlanan çiftleri raporla.
- **Kapanış ölçütü:** Hiç yolculuk tamamlanmayan koşular farkı veya güven aralığını yapay olarak değiştirmesin.
- **Ek kanıt:** `workspace-checks.json`.

## QA-09 Örnek F1 değerleri gerçek model seçiminde aday oluyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/screens/Screen11Model.jsx:45`.
- **Tekrar adımları:** Roboflow için üç gerçek F1=0,50 yükle; YOLO ağırlığı yokken modeli dondur.
- **Gözlenen:** Örnek YOLO F1=0,84 gerçek sonucu geçti; provider=yolo, measured=false donduruldu. Bir ölçüm bulununca genel örnek uyarısı da kalkıyor.
- **Düzeltme:** Aday listesine yalnız eksiksiz D1 ölçümü ve hazır ağırlığı olan modelleri al; örnekleri hesaplamadan çıkar.
- **Kapanış ölçütü:** Eksik model seçilemesin; her satırda ölçüm kaydı görülsün; örnek veriyle bilimsel dondurma yapılamasın.
- **Ek kanıt:** `component-checks.json`.

## QA-10 T1 T2 T3 filtresi tabloyu filtrelemiyor

- **Öncelik / kanıt:** P2 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/screens/Screen12Accuracy.jsx:18`.
- **Tekrar adımları:** Doğruluk ekranında Test penceresi seçimini T3 yap.
- **Gözlenen:** Seçici değişti, tablo aynı kaldı; win veri seçimine katılmıyor.
- **Düzeltme:** Değerlendirmeleri pencere kimliğiyle tut ve filtrele; mevcut olmayan pencerede boş durum göster.
- **Kapanış ölçütü:** T1/T2/T3 ve toplu görünüm ilgili ölçümleri göstermeli.
- **Ek kanıt:** `component-checks.json`.

## QA-11 Kayma düzeltmeli kol seçimi sonuçlara uygulanmıyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı ve kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen12Accuracy.jsx:20`.
- **Tekrar adımları:** Duyarlılık kolunu ham geometriden kayma düzeltmeliye getir.
- **Gözlenen:** arm değişiyor ama ölçüm aynı. Backend yalnız IoU=0,30 ek kolunu hesaplıyor; geometri kaydırma kolu yok. Ekran 13 düğmesi devre dışı.
- **Düzeltme:** Ham/kaydırılmış × IoU 0,50/0,30 sonuçlarını ayrı hesapla ve etiketle.
- **Kapanış ölçütü:** Aynı görüntü ve referansla kayma uygulanan geometrinin hash'i ve ayrı metrikleri kaydedilsin.
- **Ek kanıt:** `component-checks.json; backend/evaluate_buildings.py:185`.

## QA-12 Simülasyon talebinde avlular düşülmüyor ve çok parçalı bina eksik hesaplanıyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı; MultiPolygon kısmı kod incelemesi.
- **Kaynak:** `frontend/src/simulation/demand.js:28`.
- **Tekrar adımları:** İç avlulu bina için editör taban alanı ile buildingRecords alanını karşılaştır.
- **Gözlenen:** Denemede editör 7014 m², motor 9327 m² hesapladı. Motor delikleri atlıyor; MultiPolygon için yalnız en büyük dış halkayı seçiyor.
- **Düzeltme:** Aynı ortak alan hesabını kullan; delikleri çıkar, tüm parçaları topla ve alan ağırlıklı merkez hesapla.
- **Kapanış ölçütü:** Avlulu ve çok parçalı binalar için UI alanı ile talep girdisi tolerans içinde aynı olsun.
- **Ek kanıt:** `demand-check.json`.

## QA-13 150 koşuluk planın OSM kolu uygulamada eksik

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen09Experiments.jsx:112`.
- **Tekrar adımları:** Deney merkezi üzerinden 90 ana +30 kat=1 +30 yalnız OSM çalıştırmayı dene.
- **Gözlenen:** Ana deney ve kat=1 için Worker var; yalnız OSM için ayrı durum/başlatma/export birleşimi yok. Ekran yine toplam 150 planlıyor.
- **Düzeltme:** Aynı T2 yol ağı ve sabit protokolle özgün OSM bina talebini ayrı kol olarak çalıştır; Mapbox eklerini ayıkla.
- **Kapanış ölçütü:** 90+30+30 ayrı kol kimliğiyle 150 satır üretilebilsin; her kolda aynı on tohum bulunsun.
- **Ek kanıt:** `frontend/src/app/useGeoWorkspace.js:312`.

## QA-14 Bilimsel deney uygunluğu başlatmayı gerçekten kısıtlamıyor

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen05Transfer.jsx:68`.
- **Tekrar adımları:** Eksik/atanmamış alanı aktar; Kullanım=Bilimsel deney seç; ana deneyi başlat.
- **Gözlenen:** Bilimsel kuyruğun veri kontrolünden sonra açılacağı yazıyor; başlatma yalnız yol sayısına bakıyor. Pencere ve girdi seçicileri sadece indirilen planı etkiliyor.
- **Düzeltme:** Keşifsel modu açık bırak; bilimsel modu T2 kimliği, tam arşiv, özgün OSM, donmuş protokol ve doğru revizyon koşullarına bağla.
- **Kapanış ölçütü:** Eksik girdide bilimsel etiketli koşu başlayamasın; keşifsel çıktıda bu nitelik kalıcı olsun.
- **Ek kanıt:** `frontend/src/screens/Screen09Experiments.jsx:21; frontend/src/app/useGeoWorkspace.js:321`.

## QA-15 Tekrar çizim denetimi metin ve form düzeyinde kalmış

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/components/map/ReferenceAnnotator.jsx:142`.
- **Tekrar adımları:** Kaydedilmiş referansı tekrar aç; yüzde 20 tekrar çizim denetimini tamamla.
- **Gözlenen:** Önceki çizimler yüklenip çiziliyor; gizli ikinci tur, rastgele örneklem ve tekrar-IoU hesabı yok. Backend ikinci alan oranı da istiyor, yeni formda bu alan yok.
- **Düzeltme:** İlk çizimi kilitle; sabit tohumla %20 örneklem seç; ayrı gizli ikinci çizim katmanı ve tarih/IoU ölçümü ekle. Protokolde bina oranı ile alan oranı şartını netleştir.
- **Kapanış ölçütü:** En az 14 gün sonra yapılan ikinci çizim ayrı saklansın; ortalama IoU≥0,85 gerçek geometriyle hesaplansın.
- **Ek kanıt:** `backend/references.py:135; frontend/src/components/map/ReferenceAnnotator.jsx:27`.

## QA-16 Referans düzenlemeleri navigasyonda kaybolabilir ve eski F1 geçerli kalır

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/components/map/ReferenceAnnotator.jsx:36`.
- **Tekrar adımları:** Referansta çizim/değişiklik yap; sol menüden başka ekrana git. Ayrıca F1 ölçtükten sonra referansı değiştir.
- **Gözlenen:** Kapat düğmesi dirty iken kapalı olsa da genel menü korumalı değil; bileşen state'i unmount olur. invalidate yalnız yerel raporu siler, ws.evaluation eski sonucu tutar.
- **Düzeltme:** Referans taslağını kalıcılaştır/çıkış koruması ekle; her referans revizyonunda paylaşılan değerlendirmeyi geçersiz kıl.
- **Kapanış ölçütü:** Kaydetmeden ekran değiştirmede açık koruma olsun; eski F1 yeni referansın sonucu olarak dışa aktarılamasın.
- **Ek kanıt:** `frontend/src/App.jsx:32; frontend/src/app/AppShell.jsx:60`.

## QA-17 Arşiv ekranı kayıtlı haritayı aynı girdilerle açmıyor

- **Öncelik / kanıt:** P2 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen14Archive.jsx:131`.
- **Tekrar adımları:** Arşivden bir analiz seç → Bu kaydın bölgesini yeniden aç.
- **Gözlenen:** Kayıtlı hybrid.geojson yüklemek yerine koordinatla analyze çağrılıyor; internet ve güncel varsayılan model devreye giriyor.
- **Düzeltme:** Arşiv kopyasını aç ve canlı yeniden analiz et eylemlerini ayrı sun; ilki dosya/hash doğrulamasıyla çalışsın.
- **Kapanış ölçütü:** Ağ kapalıyken arşivlenmiş bina/yol haritası aynı kimlikle açılabilsin.
- **Ek kanıt:** `frontend/src/screens/Screen14Archive.jsx`.

## QA-18 500 araç 30 FPS hedefini ölçen birleşik test yok

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen15Performance.jsx:12`.
- **Tekrar adımları:** Performans sayfasında 100/300/500 yük testini çalıştır.
- **Gözlenen:** Worker fizik adımı süresini ölçüyor; FPS ise harita/500 araç çizilmeyen performans sayfasının requestAnimationFrame sayısı. Cihaz bilgisinin kayda eklendiği yazsa da kalıcı test kaydı yok.
- **Düzeltme:** Gerçek trafik haritasında fizik hesabında en az 500 eşzamanlı araç varken FPS/p95 kare süresini ölç; fizik yükünü ayrı kaydet.
- **Kapanış ölçütü:** Donanım, çözünürlük, çizilen/aktif araç sayısı ve zaman serisiyle 500 eşzamanlı araç fizik yükünde ≥30 FPS ölçülsün. Önce tam çizim denenir; önerideki B planı kullanılırsa çizim örnekleme oranı açık kaydedilir ve fizik yükü azaltılmaz.
- **Ek kanıt:** `frontend/src/simulation/perf.worker.js`.

## QA-19 Dışa aktarılan manifest koşunun sabit girdilerini temsil etmiyor

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen16Report.jsx:20`.
- **Tekrar adımları:** Bir deney bitir → canlı simülasyon ayarını/alanını değiştir → manifest ve CSV indir.
- **Gözlenen:** Manifest batch.config yerine güncel ws.sim.settings/meta kullanıyor; otomatik yol seçimi gerçek kimlik yerine otomatik kalabiliyor. CSV'de çalışma revizyonu ve config hash'i yok.
- **Düzeltme:** Tamamlanan batch'e ait değişmez çalışma/parametre/bağlantı geometrisi/model/hash manifestini üret; çıktıların tümüne run ve arm kimliği ekle.
- **Kapanış ölçütü:** Ayarlar sonradan değişse de eski deneyi yeniden üretmeye yarayan manifest değişmesin.
- **Ek kanıt:** `frontend/src/app/batchStats.js:47; frontend/src/simulation/useExperimentBatch.js:22`.

## QA-20 Deney sonuçları yenilemede kayboluyor

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/simulation/useExperimentBatch.js:7`.
- **Tekrar adımları:** Deneyi bitir veya yarıda durdur → sayfayı yenile → deney merkezini aç.
- **Gözlenen:** Koşular yalnız React state'inde; kalıcı kayıt, devam etme, sonuç içe alma yok.
- **Düzeltme:** Deney planını ve her biten koşuyu backend/IndexedDB'ye kaydet; yarım koşu kuyruğunu kimlikle devam ettir.
- **Kapanış ölçütü:** Yenileme sonrasında tamamlanan koşular aynı değerlerle geri gelsin; tekrar çalıştırma eskisini sessizce silmesin.
- **Ek kanıt:** `frontend/src/simulation/useExperimentBatch.js`.

## QA-21 Web ve komut satırı aynı yol grafını üretmiyor

- **Öncelik / kanıt:** P1 · Gerçek veriyle çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/scripts/run-sim.mjs:19`.
- **Tekrar adımları:** Aynı Balat yollarını graphOptions ile ve run-sim'in kullandığı varsayılanlarla kur.
- **Gözlenen:** Web: snap=8 m, 7 sınır kapısı, düşen kenar=3; CLI: snap=1,5 m, kapı=0, düşen kenar=9. Talep/ağ farklılaşıyor.
- **Düzeltme:** Web, batch, CLI, bağlantı kontrolü ve performans için tek protokol kurucusu kullan; tüm seçenekleri manifestte tut.
- **Kapanış ölçütü:** Aynı veri+protokol hash'i tüm giriş noktalarında aynı graf ve aynı tohumda aynı sonucu üretsin.
- **Ek kanıt:** `simulation-smoke.json`.

## QA-22 Koordinat hatası kullanıcıya anlaşılmaz biçimde gösteriliyor

- **Öncelik / kanıt:** P2 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/screens/Screen02AreaSelection.jsx:40`.
- **Tekrar adımları:** 89,28.95 gir; ön yüz bunu kabul ederken backend enlem üst sınırı 85 nedeniyle 422 döndürür.
- **Gözlenen:** Pydantic detail dizisi Error'a verilince mesaj [object Object] oluyor; sayfa çökmesi doğrulanmadı.
- **Düzeltme:** Ön/arka yüz sınırlarını eşitle; detail dizisinden alan ve insan tarafından okunabilir mesaj üret; boş/ek koordinatları reddet.
- **Kapanış ölçütü:** Geçersiz girişte kullanıcı hangi alanı düzeltmesi gerektiğini görsün; yeni analiz başlamasın.
- **Ek kanıt:** `workspace-checks.json; api-checks.json`.

## QA-23 Rapor önizlemesindeki harita dışa aktarılan raporda yok

- **Öncelik / kanıt:** P2 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen16Report.jsx:44`.
- **Tekrar adımları:** Harita bölümünü seç → HTML/PDF raporu hazırla.
- **Gözlenen:** Önizleme SVG harita gösteriyor; reportHtml yalnız bina/yol sayıları tablosu üretiyor. Harita görseli ve F1 güven aralıkları rapora eklenmiyor.
- **Düzeltme:** Önizleme ile tek rapor modeli kullan; harita SVG/PNG'si ve ilgili güven aralıklarını çıktıya dahil et.
- **Kapanış ölçütü:** İndirilen rapor, seçili kapsamı ve önizlemede vaat edilen görselleri içersin; dış dosyada görsel QA yapılsın.
- **Ek kanıt:** `frontend/src/screens/Screen16Report.jsx:40`.

## QA-24 Kat sayısı backend tarafından doğrulanmıyor

- **Öncelik / kanıt:** P2 · İzole backend deneyiyle doğrulandı.
- **Kaynak:** `backend/regions.py:96`.
- **Tekrar adımları:** Bina properties.floors=-2 gönderilen koleksiyonu doğrula.
- **Gözlenen:** Negatif kat sayısı kabul edildi. Backend height/width doğruluyor, floors doğrulamıyor.
- **Düzeltme:** Kat sayısını sonlu, pozitif ve kararlaştırılan aralıkta doğrula; null ve tahmin durumunu açık ayır.
- **Kapanış ölçütü:** -2,0,aşırı değer,metin ve NaN reddedilsin; geçerli elle girilen kat sayısı simülasyona aynen taşınsın.
- **Ek kanıt:** `backend-validation-check.json`.

## QA-25 S2 haritası S1'de kapatılan yolu da vurguluyor

- **Öncelik / kanıt:** P2 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen06ScenarioStudio.jsx:42`.
- **Tekrar adımları:** S2 yeni bağlantı senaryosuna geç.
- **Gözlenen:** highlight.closure, aktif senaryo S0 dışında olduğunda açılıyor; S2 de S1 kapatma çizgisini gösteriyor. S2 grafı S0+bağlantı.
- **Düzeltme:** Kapatma vurgusunu yalnız S1 için çiz; S2'de yeni bağlantıyı vurgula.
- **Kapanış ölçütü:** Görsel müdahale ile motorun kullandığı senaryo birebir eşleşsin.
- **Ek kanıt:** `frontend/src/screens/Screen07TrafficSim.jsx:98`.

## QA-26 Güvenli kapatma bulunmayınca ağı bölen S1 yine oluşturuluyor

- **Öncelik / kanıt:** P1 · Çalıştırılarak doğrulandı.
- **Kaynak:** `frontend/src/simulation/scenarios.js:26`.
- **Tekrar adımları:** Alternatif yolu olmayan iki parçalı zincir ağda otomatik senaryo üret.
- **Gözlenen:** S1.closure.disconnects=true ve reachabilityPreserved=false olmasına rağmen S1 mevcut.
- **Düzeltme:** Bilimsel modda uygun kapatma bulunamadığını bildirip o deneyi başlatma; keşifsel kopukluk deneyini ayrıca etiketle.
- **Kapanış ölçütü:** Ağı bölmeyen yol şartı sağlanmayan T2 için 90 koşu tamamlandı denilemesin.
- **Ek kanıt:** `closure-check.json`.

## QA-27 Yeni editörde geometri ve kapsam onayını tamamlama yolu yok

- **Öncelik / kanıt:** P1 · Kod incelemesi.
- **Kaynak:** `frontend/src/screens/Screen04Editor.jsx:170`.
- **Tekrar adımları:** Bir kaydı açıp nesne incelemelerini ve çalışma alanı kapsam onayını tamamlamaya çalış.
- **Gözlenen:** Hook coverageReviewed ve review_status altyapısını taşıyor; yeni Screen04 bu onayları değiştirecek kontrol sunmuyor. Mevcut 4 kaydın tamamı kapsam onaysız.
- **Düzeltme:** Nesne inceleme ve bölge kapsam onayını görünür iş akışına geri bağla; düzenleme sonrası doğru onayları sıfırla.
- **Kapanış ölçütü:** İncelenmiş alanın kalite durumu UI üzerinden tamamlanabilsin; değiştirilince onay gerektiği kadar geri alınsın.
- **Ek kanıt:** `frontend/src/components/map/useRegionWorkspace.js:280; api-regions.json`.

## QA-05 elenen şüphe

“YZ cevabı düzenlemeyi ezer” iddiası son kontrolde doğrulanmadı. İlk ağ taklidi AbortSignal'i dikkate almıyordu. Gerçek iptal davranışını uygulayan taklitle düzenleme, devam eden isteği durdurdu ve korundu. Bu nedenle QA-05 açık hata sayısına dahil değildir. `workspace-checks.json` içindeki protectionPassed=true bu korumayı kaydeder.

## Diğer gözlemler

- Derleme başarılı; ana paket yaklaşık 1,02 MB, Mapbox paketi 1,86 MB sıkıştırılmamış. Bu tek başına performans hatası değildir; düşük donanım/ağ ölçümüyle önceliklendirilmelidir.
- Lint 6 Fast Refresh uyarısı verdi, hata vermedi.
- Erişilebilirlik, gerçek mobil görünüm, tarayıcı konsolu/ağ hataları, 500 araç WebGL FPS ve indirilen PDF'nin görünümü test edilemedi; bunlar kanıtlı hata sayısına dahil değildir.

