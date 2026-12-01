# GeoSim ayrıntılı test ve teslim hazırlığı raporu

**İnceleme tarihi:** 23 Kasım 2026; güncel öneriyle doğrulama: 23 Kasım 2026, revizyon 2  
**Kapsam:** Yerel GeoSim çalışma kopyası, çalışan API, 16 ekranın kaynakları ve TÜBİTAK araştırma önerisi.  
**Karar:** Uygulama üzerinde araştırma yapılabilecek bir prototip var; mevcut sonuçlar bilimsel teslim için henüz güvenilir ve tamamlanmış kabul edilemez.

## Güncel öneri doğrulaması ve durum düzeltmesi

Kullanıcının güncel olarak belirttiği `tübitak_rapor.pdf` dosyasının 12 sayfası önceki kaynakla karşılaştırıldı. İki dosya aynı değil. Temel yöntem ve kabul hedefleri korunuyor; özet/kaynakça düzenlemelerine ek olarak kesin tohum numaraları metinden çıkarılmış ve 5 F1 puanının pratik anlamlılık eşiği olduğu daha açık yazılmış. Ayrıntılı karşılaştırma [güncel kaynak doğrulama notunda](guncel-rapor-dogrulamasi.md), dosya kimlikleri [sürüm karşılaştırmasında](tubitak-version-comparison.json) bulunur.

**Kaynak yorumunda düzeltmeler:** Trafikte `202601…202610` ve bootstrap'ta `2026` artık güncel raporun zorunlu sayıları olarak sunulamaz; bunlar seçilip kaydedilebilecek uygulama ayarlarıdır. Trafikte on sabit/eşleştirilmiş tohum ve bootstrap'ta 2.000 tekrar gerekliliği sürer. 5 F1 puanı garantilenecek başarı değil, ayrıca raporlanacak pratik anlamlılık eşiğidir. Performans B planı, 500 aracın fizik hesabını korurken çizilen araçları örneklemeye izin verir; önceki denetimde bütün araçların çizilmesini koşulsuz zorunluluk gibi yazmak fazla katıydı.

**Kodun güncel durumu ayrı kontrol edildi:** İlk denetimden sonra değişen kodda 11 eski bulguya yönelik kontroller tekrarlandı. QA-01/02/03/04/06/07/08/09/22 artık bu kontrollerde tekrar üretilmiyor (9 bulgu); QA-10 ve QA-11 tekrar üretiliyor (2 bulgu). Kalan 15 bulgu bu turda yeniden çalıştırılmadı. Bu nedenle aşağıdaki 26 bulgu ve 19 P1/7 P2 sayıları ilk denetim envanteridir; güncel açık hata sayısı değildir. Gerçek tarayıcı kabulü yapılmadığından dokuz bulgu için de tam kullanıcı akışı kapanışı henüz verilmez.

QA-03 denetim betiği eski yalnız-halka kontrolünü kopyalıyordu. Yeni kodun `transferStale` çıktısını kontrol edecek biçimde güncellendi; kat değişiminde bu değer true oldu. İlk eski-kod bulgusu ile güncel davranış ayrılmıştır. Mevcut 61 frontend/51 backend test sonucu ilk denetim tarihine aittir; bu turda tam test paketi, API envanteri ve performans ölçümü yenilenmedi.

## 1. Yönetici değerlendirmesi

Projede önemli altyapı mevcut: bina/yol analizi cevap veriyor, sürümlü bölge kayıtları ve analiz arşivi var, trafik motoru gerçek Balat verisinde çalışıyor, mevcut 112 otomatik test geçiyor. Buna karşılık bölge, düzenleme, model kararı ve deney sonuçları arasındaki bağlarda doğruluk sorunları var. Bazı ekranlarda seçici veya onay görünmesine rağmen seçim ilgili hesaplamayı değiştirmiyor.

**İlk denetimde 26 bulgu kaydedildi: 19 P1 ve 7 P2.** Bunların 15'i çalıştırılan kontrollerle yeniden üretildi; 11'i kaynak incelemesinde belirlenen hata veya eksik akış. P1 bu raporda veri doğruluğunu, sonuçların korunmasını veya araştırma geçerliliğini etkileyen ve bilimsel teslimden önce kapanması gereken bulgudur. Sistem genelini durduran P0 doğrulanmadı. Bu sınıflandırma bir güvenlik denetiminin sonucu değildir.

İlk denetimde en önemli teslim riski, yanlış veya eksik veriye doğruymuş gibi bakılabilmesiydi. Eski bölgenin sonucunun taşınması, örnek F1 ile model seçimi ve donmuş modelin isteğe uygulanmaması o sürümde gözlendi; ilgili tekrar kontrolleri artık bu davranışları üretmiyor. Güncel sürüm için ayrıca gerçek kullanıcı akışı kapanışı ve yeniden denenmeyen bulguların kontrolü gerekir.

Araştırma tarafında, incelenen yerel referans veritabanında **kayıtlı referans sayısı 0**. Bu nedenle gerçek D1 model karşılaştırması ve T1–T3 bina doğruluğu henüz bu kayıtlardan doğrulanamıyor. Yerel YOLO ağırlığı da hazır değil. Bağımsız referans üretimine hemen başlanmalı: önerideki ikinci çizim için en az 14 gün bekleme şartı, takvimin ertelenemeyen bağımlılığıdır.

## 2. Rapor dosyaları

| Dosya | İçerik |
|---|---|
| [Hata kaydı](hata-kaydi.md) | İlk denetimin 26 bulgusu, tekrar kontrol durumu, kaynaklar ve kapanış ölçütleri |
| [Test matrisi](test-matrisi.md) | Çalıştırılan kontroller, 16 ekranın kapsamı, açık tarayıcı testleri ve tekrar çalıştırma komutları |
| [6 haftalık yapılacaklar planı](6-haftalik-yol-haritasi.md) | İlk 48 saat, haftalık işler, bağımlılıklar, kabul koşulları, kapasite ve kapsam kararları |
| [API kanıtları](api-checks.json) | Gerçek HTTP yanıtları, doğrulama hataları, analiz nesne sayıları ve süreler |
| [Veri envanteri](inventory.json) | Arşiv durumu, referans sayısı ve seçili arşivlerin hash denetimi |
| [Çalışma alanı kontrolleri](workspace-checks.json) | Bölge/aktarım/model/istatistik/geometri hatalarının makinece okunabilir sonuçları |
| [Ekran bileşeni kontrolleri](component-checks.json) | Model, pencere filtresi ve kayma kolu sonuçları |
| [Gerçek veriyle motor denemesi](simulation-smoke.json) | Balat üzerinde dokuz keşifsel koşu ve web/CLI graf farkları |
| [Son durum dosya özeti](source-snapshot.json) | Rapor kapanışında kaynak dosya hash'leri; testlerin tamamına ait değişmez commit olduğu iddia edilmez |

## 3. İnceleme yöntemi ve sınırlar

İlk denetimde 12 sayfalık `1919B012605626_ELANUR BEYCAN_arastirma_onerisi (8).pdf` kullanıldı; metni [tubitak-source.txt](tubitak-source.txt) içinde korunur. Güncel kaynak, kullanıcının bu kontrol için belirttiği 12 sayfalık `tübitak_rapor.pdf` dosyasıdır; tam metni [tubitak-current-source.txt](tubitak-current-source.txt) içindedir. İki kaynak karşılaştırılarak yöntem yorumları bu revizyonda düzeltildi. Özellikle amaçlar, yöntem, değerlendirme tasarımı, iş paketleri ve risk planı esas alındı. Bu rapor öneriyi değiştirir veya resmî süreyi uzatır nitelikte değildir.

İncelenen kaynak temel commit'i `8b9a9560fadc188c8532fb736552d9d644f6e94b`; çok sayıda henüz commit edilmemiş değişiklik vardı. Denetim sürerken kavşak/sinyal geliştirmesi de geldi ve frontend test sayısı 49'dan 61'e çıktı. Dolayısıyla bulgular 23 Kasım çalışma kopyasına aittir; kaynak satırları değişebilir. Nihai deney için ayrıca sabit sürüm oluşturulmalıdır.

Kontroller beş katmanda yapıldı: mevcut otomatik testler; React hook/bileşenlerinin jsdom ortamında işletilmesi; gerçek yerel API istekleri; gerçek harita verisiyle motor çalıştırılması; kaynak kod ve yerel kayıtların incelenmesi. jsdom kontrollerinde bazı HTTP/Worker bağımlılıkları taklit edildi. Bu kontroller gerçek harita çizimini veya fare etkileşimini ölçmez.

**Gerçek tarayıcı kabul testi tamamlanamadı.** Uygulama içi tarayıcı localhost açılışında zaman aşımına uğradı; Windows bilgisayar kontrolü, geçerli tarayıcı adresini politika kontrolü için güvenle doğrulayamadığı gerekçesiyle durdu. Kontrol başka bir otomasyonla aşılmadı. Bu nedenle gerçek sürükleme/çizim, WebGL görüntüsü, mobil düzen, klavye odağı, tarayıcı konsolu, dosya indirme ve 500 araç FPS testi açık bırakıldı. “16 ekran incelendi” ifadesi bu ekranların tamamının gerçek tarayıcıda geçtiği anlamına gelmez.

Üretim/deploy ortamı için URL verilmediğinden inceleme yerel `localhost:5173` ve `localhost:8000` üzerinde yapıldı. Bu çalışma uygulama düzeltmesi değil denetimdir; uygulama kaynakları bu denetim kapsamında değiştirilmedi. Denetim dosyaları eklendi; normal analiz endpointi çağrıldı. Kullanıcının kayıtlı çalışma alanlarına deneme verisi yazılmadı.

## 4. Çalıştırılan testlerin sonucu

| Kontrol | Sonuç | Yorumu |
|---|---|---|
| Frontend mevcut testleri | **61/61 geçti**, yaklaşık 6,73 sn | Mevcut test kapsamı geçiyor; aşağıdaki yeni kusurların olmadığı anlamına gelmez |
| Backend mevcut testleri | **51/51 geçti**, yaklaşık 1,67 sn | Starlette/httpx test istemcisi için kullanımdan kaldırma uyarısı var |
| Üretim derlemesi | **Başarılı**, Vite 8.2.0, 1084 modül | Büyük paket uyarısı: ana paket yaklaşık 1,02 MB, Mapbox yaklaşık 1,86 MB; sıkıştırılmamış boyutlar |
| Lint | **0 hata, 6 uyarı** | Fast Refresh dışa aktarım uyarıları |
| Hedefli kusur tekrar üretimi | **15 açık bulgu doğrulandı** | Başarılı tekrar üretim, ürün davranışının doğru olduğu anlamına gelmez |
| İptal edilen AI isteği sırasında düzenleme | Koruma çalıştı | QA-05 şüphesi elendi; açık hata sayısına dahil edilmedi |
| API olumsuz girdileri | Beklenen **404/422** yanıtları | Eksik kayıt, geçersiz revizyon, arşiv kimliği, koordinat ve model sağlayıcı |
| Balat hızlı analiz | **200**, 1565 nesne | HTTP ölçümü yaklaşık 2,52 sn |
| Balat hibrit analiz | **200**, 1582 nesne | Yanıt metadatasında 25 karo, 0 başarısız karo, özgün OSM girdisi tam |
| Son üç arşivin bütünlüğü | **18 dosyada 0 hash uyuşmazlığı** | Tüm 132 arşiv için tam bütünlük denetimi yapılmadı |
| Motor denemesi | **9/9 koşu tamamlandı** | Tek tohum; motor sayaçlarında 0 kilitlenme ve 0 örtüşme |

Hibrit istek yaklaşık 2,11 saniyede, tekrarı 2,10 saniyede döndü; ikisi aynı `run_id` ve 9,295 saniyelik kayıtlı sunucu süresini taşıdı. Bunlar yeni model çıkarım süresi olarak kullanılamaz. Yanıtta açık `cache_hit` bilgisi bulunmuyor. T1–T3 için 15 saniye hedefini doğrulamak üzere soğuk ve önbellekli ölçümler ayrı yapılmalıdır.

### Keşifsel trafik sonucu

Balat hibrit verisinde 3 senaryo × 3 yoğunluk × yalnız bir tohum (`202601`), koşu başına 60 saniye ısınma +300 saniye ölçüm uygulandı. Bu deneme dinamik rotalı mevcut motor profilini kullanır; önerideki sabit araştırma profili değildir. Aşağıdaki değerler tamamlanmış yolculukların ortalama seyahat süresidir.

| Senaryo | Düşük yoğunluk | Orta yoğunluk | Yüksek yoğunluk |
|---|---:|---:|---:|
| S0 mevcut ağ | 68,90 sn | 75,72 sn | 84,58 sn |
| S1 yol kapatma | 72,77 sn | 78,62 sn | 90,70 sn |
| S2 yeni bağlantı | 71,17 sn | 74,53 sn | 87,78 sn |

Motorun çalışması olumlu; ancak tek tohum, tamamlanma oranlarından ayrı okunan seyahat süresi ve kalibre edilmemiş trafik modeliyle H2 doğrulanamaz. S2'nin her yoğunlukta iyileşmemesi tek başına yazılım hatası değildir. Senaryo geometrileri ve analiz yöntemi nihai sonuçlar görülmeden önce sabitlenmelidir.

## 5. Mevcut veri ve model durumu

Envanter anında 132 analiz arşivi vardı: **115 complete, 17 partial**. Sağlayıcı bilgisi 107 kayıtta Roboflow, 4 kayıtta GeoAI, 21 kayıtta bilinmiyor/eksikti. `complete` etiketi dosya/girdi durumudur; başarılı bilimsel değerlendirme anlamına gelmez.

Kayıtlı dört çalışma alanının tamamında kapsam onayı ve geometri incelemesi tamamlanmamıştı; API `simulation_ready=false` döndürdü. Bölge kayıtları: Bartın Merkez 380 bina/120 yol; iki adsız çalışma alanı 339/77 ve 1444/142; Avcılar 166/98. Bu kayıtları otomatik olarak yeni D1/T1/T2/T3 pencereleri kabul etmek doğru olmaz.

Model durumu Roboflow ve GeoAI için hazır, YOLO için eksik `best.pt` bildiriyor. “Hazır” servis kotasının, tüm görüntülerde çıkarımın veya model doğruluğunun doğrulandığı anlamına gelmez. Referans veritabanında sıfır kayıt bulunması ve model seçimi ekranındaki örnek sayılar nedeniyle bugünkü görünür F1 değerleri nihai araştırma başarısı olarak sunulmamalıdır.

## 6. TÜBİTAK hedefleriyle karşılaştırma

| Önerideki gereklilik | Bugünkü durum | Tamamlanma kanıtı |
|---|---|---|
| Ön denemelerden farklı D1/T1/T2/T3; yaklaşık 0,22 m/piksel ve her birinde yaklaşık 100 bina | Yeni, bağımsız ve rolü sabit dört pencere bu denetimde doğrulanmadı | Koordinat/rol/çözünürlük/görüntü hash'i olan dört kayıt |
| Kör elle referans; en az 14 gün sonra %20 yeniden çizim; ortalama IoU≥0,85 | Referans sayısı 0; ikinci tur iş akışı eksik | İki ayrı çizim, gizleme ve tarih kayıtları, örneklem ve hesaplanmış IoU |
| Ayrık üç eğitim penceresinde yerel YOLO ince ayarı; yerel/bulut/hazır model karşılaştırması | Modüler sağlayıcı yapısı var; yerel YOLO ağırlığı yok | Eğitim kaydı, ağırlık hash'i, D1 aday sonuçları |
| D1'de AI F1 ile model ve 0,25/0,40/0,60 eşik seçimi, hibritte aynı eşik | Örnek veri seçime katılıyor; donmuş seçim analize uygulanmıyor | QA-04/09 kapalı, gerçek ölçüme bağlı değişmez yapılandırma |
| OSM, AI, hibrit için precision/recall/F1; IoU≥0,50 ve 0,30 duyarlılığı | Değerlendirme kodu var; gerçek referans/nihai sonuç kanıtı yok; pencere filtresi çalışmıyor | Her pencere/kol için referans revizyonuna bağlı gerçek sonuç |
| 2.000 eşleştirilmiş bootstrap; H1 ve 5 F1 puanı pratik anlamlılık eşiği; tohum uygulamada kaydedilir | Uygulama altyapısı sonuç kanıtına dönüşmemiş | İki F1 farkı, %95 güven aralıkları, örnekleme tanımı; hedef tutmazsa gerçek sonuç |
| FFT kayma vektörünün OSM/hibrit duyarlılık koluna uygulanması | Seçici hesaplamayı değiştirmiyor; uygulama eksik | Ham ve kaydırılmış geometri/hash ile ayrı metrikler |
| Geçerli kapalı poligon oranı≥%95; düzenleme ve sürüm kaydı | Kayıt altyapısı var; sıfır alan kontrolü ve yeni editör onay akışı eksik | Backend doğrulamasıyla uyumlu kalite raporu, kaydet/aç/çakışma testi |
| Statik Dijkstra, yön başına tek şerit, sinyalsiz 2 sn düğüm aralığı, dt=0,1 sn | Mevcut dinamik rota/çok şerit/kavşak seçenekleri öneriden ayrışıyor | Ayrı dondurulmuş araştırma profili veya danışmanla kararlaştırılmış yöntem değişikliği |
| T2'de 90 ana +30 OSM +30 kat=1 koşu | Motor çalışıyor; OSM kolu eksik, bilimsel uygunluk ve kayıt koruması yetersiz | Aynı protokole bağlı, tüm kolları etiketlenmiş 150 koşu |
| Ağı bölmeyen S1, sabit S2, eşleştirilmiş tohumlar | Güvensiz kapatma fallback'i ve web/CLI graf farkı var | QA-21/26 kapalı, müdahale geometrileri donmuş, tekrar koşusu eşleşiyor |
| H2 için karma model veya koşullu Wilcoxon/Page yolu; Bonferroni ve etki aralıkları | Bu istatistiksel analizleri üreten tamamlanmış akış bulunmadı | Sürümü kayıtlı analiz betiği ve gerçek 150 koşudan üretilen sonuçlar |
| Ayrı yük testinde 500 eşzamanlı araç≥30 FPS; T1–T3 analiz≤15 sn | Gerçek çizim yükünde FPS kanıtı yok; API süreleri önbellek etkili | Donanım/tarayıcı/çözünürlük/aktif araç kayıtları ve ayrı soğuk analiz ölçümü |
| Tekrar üretilebilir arşiv ve teslim paketi | Arşiv/hash altyapısı mevcut; yeniden açma, deney kalıcılığı ve manifest sorunlu | Ağ kapalı arşiv açma, sabit manifest, temiz kurulum ve yedekten dönüş |

Bu tablo bir tamamlanma yüzdesi vermez. Ekranların bulunması, bilimsel gerekliliğin karşılandığını göstermediği için yüzde ilerleme yerine kapanış kanıtı kullanılmıştır.

## 7. Öncelikli müdahale sırası

1. **Sonuçların doğru bölgeye ve sürüme bağlanması:** QA-01/02/03/16/19/20. Bölgeyi değiştirmek, ayar değiştirmek veya sayfayı yenilemek ölçümün anlamını ve kaydını bozmamalı.
2. **Model seçimi ve doğruluk ekranlarının gerçeği göstermesi:** QA-04/09/10/11. Örnek veriyle model seçimi engellenmeli; seçilen model gerçekten kullanılmalı.
3. **Geometri ve istatistik doğruluğu:** QA-06/07/08/12/24. Kayıp yol, yanlış bina alanı ve eksik değeri sıfır sayma hataları ölçümleri etkiliyor.
4. **Araştırma deneyinin bütünlüğü:** QA-13/14/15/21/26/27. Bağımsız referans, tüm deney kolları, güvenli senaryo ve tek protokol tamamlanmalı.
5. **Teslim kanıtları:** QA-17/18/22/23/25. Gerçek tarayıcı, arşivden açma, performans ve dışa aktarılmış dosya kontrolü tamamlanmalı.

İş grupları sıralıdır; referans çizimi bunlarla paralel yürütülmelidir. Model eğitiminin çalışması için sonuç ekranındaki bütün görsel iyileştirmelerin bitmesi beklenmez; fakat nihai ölçümlere veri kimliği ve protokol sabitlenmeden geçilmez.

## 8. Teslim kararı ve çıkış koşulları

Bu kısmi tekrar kontrolü bilimsel teslim onayı sağlamaz; **nihai sonuçlar, kalan bulgular ve kabul testleri tamamlanınca kesinleştirilmelidir**. Altı haftalık teslimin mümkün olup olmadığı ilk haftada bağımsız pencere/referans başlangıcı, kritik veri hatalarının kapanma hızı ve haftalık çalışma kapasitesiyle yeniden değerlendirilmelidir. [Ayrıntılı plan](6-haftalik-yol-haritasi.md) 23 Kasım–3 Ocak aralığını planlama varsayımı olarak kullanır.

- Kritik tarayıcı yürüyüşü kanıtlarıyla tamamlanmış; kalan P1'ler kapanmış veya danışmanla açıkça kapsam dışına alınmış olmalı.
- D1 ve test referansları, yeniden çizim kontrolü, model/eşik kararı ve geometri kalitesi kayıtlı olmalı.
- T1–T3 doğruluk sonuçları ile 150 trafik koşusu gerçek veriden, donmuş protokolle üretilmeli; olumsuz sonuçlar da raporlanmalı.
- Sonuç CSV'si, arşiv, geometri, model, referans revizyonu ve manifest aynı kimliklerle eşleşmeli; yeniden çalıştırma ve yenileme sonuçları korumalı.
- 500 eşzamanlı aracın fizik yükünde performans, üç pencerenin analiz süresi, temiz kurulum, indirilen rapor ve yedekten dönüş denenmiş olmalı. Çizim örneklemesi B planı kullanılırsa aktif ve çizilen araç sayıları ayrı yazılmalı.
- Nihai rapor uygulanmış yöntemi anlatmalı; saha kalibrasyonu yapılmadığı için trafik sonuçları gerçek şehir için mutlak tahmin diye sunulmamalı.

## 9. Kanıtların kullanımı

Bu klasördeki `check-*.mjs`, `check-api.py`, `inspect-inventory.py` ve `test_backend_audit.py` kontrolleri yeniden üretmeye yarar. `reproduced=true`, kusurun tekrarlandığını belirtir. QA-05 ilk şüpheyi yanlışlayan kontrol olarak korunmuştur; açık hata değildir.

Geçen mevcut testler, yeni bulgulara yönelik düzeltmelerden sonra genişletilmelidir. Her düzeltmenin kapanışı için ilgili kusur tekrarı doğru davranışı göstermeli; UI akışı olan bulgular ayrıca gerçek tarayıcıda doğrulanmalıdır. Yeni tarayıcı kanıtları veya kaynak değişiklikleri geldikçe bu raporun tarihi/sürümü güncellenmelidir.
