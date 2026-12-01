# GeoSim için 6 haftalık teslim planı

Bu plan, 23 Kasım 2026–3 Ocak 2027 arasındaki altı tam haftayı kapsar; kullanıcı tarafından belirtilen altı haftayı esas alır, resmî teslim tarihini varsaymaz. Bir geliştirici için haftada yaklaşık 25–30 odaklı saat ve haftada bir danışman görüşmesi çalışma varsayımıdır. Uygun zaman daha azsa kapsam danışmanla birlikte daraltılmalıdır.

**Revizyon 2:** Plan güncel `tübitak_rapor.pdf` ile karşılaştırıldı. İlk hata envanterindeki dokuz bulgu kısmi tekrar kontrolünde artık üretilmiyor; ilgili görevlerde kalan iş gerçek kullanıcı akışı/regresyon kapanışıdır. Aşağıdaki 150–225 saat ilk denetim tahminidir, güncel kalan iş tahmini değildir. Kalan 15 bulgu tekrar denetlenmediği için süre henüz yeniden hesaplanmadı.

Amaç, yeni ekran sayısını artırmak değil, mevcut prototipi doğru veriyi koruyan ve TÜBİTAK önerisindeki araştırma sorularını ölçebilen bir teslimata dönüştürmektir. Öncelik sırası: veri/sonuç kimliği → referans ve model kararı → sabit deney protokolü → bilimsel ölçümler → performans ve teslim.

## Kapasite ve sorumluluk varsayımları

Ekip dağılımı bilinmediği için sorumlular kişi adıyla değil rolle belirtilmiştir. Aynı kişi geliştirme ve araştırmayı üstleniyorsa aşağıdaki saatler toplanır. Süreler uygulama düzeltmesine başlamadan yapılmış kaba planlama tahminleridir; makine eğitim/bekleme süresi ve 14 günlük takvim aralığı odaklı çalışma saatine dahil değildir.

| İş grubu | Sorumlu rol | Tahmini odaklı süre | Bağımlılık |
|---|---|---:|---|
| Veri/sonuç kimliği, model kararı, geometri ve istatistik kusurları | Geliştirici | 30–45 saat | Mevcut sürümün sabitlenmesi |
| Deney kolları, ortak protokol, kalıcı sonuç, referans ve arşiv akışları | Geliştirici | 30–40 saat | Araştırma profilinin kararı |
| Pencere seçimi, kör referanslar, eğitim etiketleri ve tekrar çizim | Araştırmacı | 30–45 saat | Ham görüntüler, ikinci tur için en az 14 gün |
| Dar kapsamlı yerel eğitim, D1 kararı, T1–T3 doğruluk/duyarlılık | Araştırmacı/geliştirici | 25–40 saat | Ayrık eğitim verisi ve referanslar |
| 150 koşu, istatistik, tekrar üretim ve yorumlama | Araştırmacı | 15–25 saat | Donmuş T2/protokol/manifest |
| Gerçek tarayıcı kabulü, performans, rapor ve teslim provası | Test sorumlusu/araştırmacı | 20–30 saat | Sonuca bağlanmış hata düzeltmeleri |
| **Toplam** | | **150–225 saat** | |

Altı hafta ×25–30 saat =150–180 saat kapasite eder. Dolayısıyla planın yüksek süreli gerçekleşmesi tek kişi için kapasiteyi aşar; bu bir teslim garantisi değildir. İlk hafta sonunda gerçek hızla yeniden tahmin yapılmalıdır. İş yükü yüksek kalırsa teknik destek eklemek veya bilimsel kapsamı danışmanla açıkça yeniden kararlaştırmak gerekir. Sadece görsel iyileştirmeleri ertelemek her gecikmeyi karşılamayabilir.

Danışmanın karar rolü: rapor–uygulama yöntem farkı, pencere büyüklüğünün değiştirilmesi, yerel model B planı ve istatistiksel analiz yolu. Geliştiricinin rolü: veri bütünlüğü ve tekrar üretilebilirlik. Araştırmacının rolü: kör referans, ölçümler, yöntem kaydı ve sonuç yorumu. Test sorumlusunun rolü: hata kapanışını kod dışındaki gerçek kullanıcı akışında da doğrulamak.

## İş takip listesi

Her satır ancak ilgili hafta sonu kabulü sağlandığında tamamlandı sayılmalı. Başlama tarihini, harcanan süreyi ve kanıt dosyasını çalışma kaydına ekle.

- [ ] W1-A — Sürümü/veriyi yedekle; araştırma profili kararını kaydet.
- [ ] W1-B — QA-01/02/03/04/06/08/09/27 doğruluk paketini kapat; QA-07/22 küçük düzeltmelerini ekle.
- [ ] W1-C — D1/T1/T2/T3 pencerelerini kilitle; ilk kör çizimleri başlat; pencere bazında ikinci tur tarihini hesapla.
- [ ] W1-D — İlk gerçek tarayıcı kritik akışını çalıştır; yeni bulguları aynı hata kaydına ekle.
- [ ] W2-A — İlk referansları bitir; ayrık üç eğitim penceresini hazırla; yerel model denemesini tamamla.
- [ ] W2-B — D1 üzerinde ölçülmüş adaylarla model/eşiği dondur; yeni analiz isteğinde doğrula.
- [ ] W2-C — QA-12/13/14/16/19/20/21/24/26'yı kapat; 150 koşunun tüm kollarını kısa denemeyle işlet.
- [ ] W3-A — Tarihi gelen pencerelerde kör tekrar çizim ve IoU kontrolünü tamamla; QA-15'i kapat.
- [ ] W3-B — QA-10/11'i kapat; T1–T3 ham/kaydırılmış ve IoU duyarlılık ölçümlerini üret.
- [ ] W3-C — H1 farklarını ve bootstrap güven aralıklarını kaydet; geç tamamlanan referansların kontrolünü W4'e taşı.
- [ ] W4-A — Yoğunluk, S1/S2, tohumlar ve bütün girdi hash'lerini sabitle.
- [ ] W4-B — 90+30+30 koşuyu tamamla; eksik hücre, tamamlanma oranı ve aynı tohum tekrarını kontrol et.
- [ ] W4-C — Önceden belirlenmiş H2 analizini çalıştır; betik, varsayım kontrolleri ve sonuçları sakla.
- [ ] W5-A — QA-17/18/23/25 ve kalan P2'leri kapat; tüm ekranlarda gerçek tarayıcı kabulünü tamamla.
- [ ] W5-B — 100/300/500 gerçek araç çizimi, üç pencerede soğuk/önbellekli analiz ve ağ kapalı arşiv açmayı ölç.
- [ ] W5-C — İndirilen HTML/PDF/CSV/GeoJSON/manifest dosyalarının gerçek içeriğini doğrula.
- [ ] W6-A — Sürümü dondur; temiz kurulum, yedekten dönüş ve son regresyonu tamamla.
- [ ] W6-B — Gerçek sonuçlarla raporu bitir; veri/yöntem farklarını açıkla; demo ve soru-cevap provası yap.
- [ ] W6-C — Son teslim listesini danışmanla gözden geçir; son iki çalışma günü tamponunu koru.

## İlk 48 saat

1. Çalışan sürümün commit'ini ve veri yedeğini oluştur; testte kullanılan dosya hash'lerini sakla. Aynı dosyalarda eşzamanlı geliştirme olurken bilimsel koşuları başlatma.
2. QA-06 yol kırpma, QA-01/02/03 alan-sonuç bağları ve QA-04/09 model seçimini ilk hata paketi olarak ele al.
3. Danışmanla deney protokolünü karara bağla. Rapordaki statik Dijkstra, yön başına tek şerit, sinyalsiz model ile mevcut dinamik rota/çok şerit/kavşak kuralları aynı yöntem değildir.
4. Ön deneme görüntülerinden farklı D1, T1, T2, T3 pencerelerini seç; koordinat, çözünürlük, rol ve girdi hash'lerini kilitle.
5. D1 ve test referanslarını yalnız ham görüntüyle çizime başlat. Tekrar çizim için 14 gün bekleneceğinden bunu son haftalara bırakma.
6. Gerçek Chrome/Edge tarayıcı testi erişimini tamamla; test matrisindeki kritik akışı kaydet–aç–düzenle–aktar–simüle et–dışa aktar sırasıyla çalıştır.

## Hafta 1 · 23–29 Kasım · Güvenilir veri akışı ve araştırma pencereleri

**Yapılacaklar:** Alan/aktarılmış kopya/deney/değerlendirme kimliklerini açıkça bağla. Bölge değişiminde eski sonucu yeni rapora yazma problemini kapat. Yol kırpma kenar durumlarını düzelt. Eksik metriklerin istatistiğe girmesini engelle. Dondurulan modeli analizle bağla; örnek sayıları gerçek seçimden çıkar. Yeni editöre nesne/kapsam inceleme kontrollerini ekle.

D1 ve üç test penceresinin eksiksiz görüntü, özgün OSM, model çıktısı ve hash manifestini sakla. İlk referans çizimlerinin tamamlandığı tarihi pencere bazında kaydet. D1'i ve mümkünse dört pencereyi bu hafta bitirmeye çalış; tamamlanamayanları 2. haftanın ilk günlerine taşı.

**Kapanacak kayıtlar:** QA-01/02/03/04/06/08/09/27. QA-07 ve QA-22 küçük düzeltmeler olarak aynı pakete girebilir.

**Hafta sonu kabulü:** Bölge A'nın sonucu B'ye karışmıyor; alanı kesen yollar korunuyor; örnek model dondurulamıyor; aynı girdili testler geçiyor. Dört pencere kayıtlı, rolü belli, arşiv tam. D1 referansı kaydedilmiş. İlk gerçek tarayıcı kritik akışı kanıtlarıyla kayıtlı.

## Hafta 2 · 30 Kasım–6 Aralık · Referanslar, model karşılaştırması ve deney kilidi

**Yapılacaklar:** D1/T1/T2/T3 ilk referanslarını tamamla. Eğitim için bunlarla kesişmeyen üç pencereyi ayır; model tahminlerinin düzeltilmesi eğitim verisinde yapılabilir, D1/testte yapılmaz. Mevcut yerel YOLO ağırlığı yok; dar kapsamlı bir ince ayar denemesi üret. Süreyi sürekli yeni model aramaya ayırma.

Yerel YOLO, bulut model ve hazır GeoAI için aynı D1 girdilerinde 0,25 / 0,40 / 0,60 eşiklerini karşılaştır. Seçim yalnız AI kolu F1 üzerinden olsun. Yerel model üstün gelmezse rapordaki B planına göre bulut modeli seçilebilir; yerel denemenin sonucu yine raporlanır.

Web/CLI/batch/performance için ortak protokol kurucusunu tamamla. Kat/avlu/MultiPolygon talebini düzelt. Bilimsel modun koşullarını uygula. OSM duyarlılık kolunu ekle. Deney kaydı/manifest ve referans çıkış korumasını kur.

**Kapanacak kayıtlar:** QA-12/13/14/16/19/20/21/24/26.

**Hafta sonu kabulü:** Dört ilk referans tamam; üç eğitim penceresi ayrık ve izlenebilir; D1 model-eşik kararı tek bir yapılandırma kaydında. Aynı protokol, aynı tohum ve aynı veri web ile CLI'da aynı sonuç veriyor. 90+30+30 planının bütün kolları çalıştırılabilir; sonuçlar yenileme sonrası korunuyor.

**Karar noktası:** Referans yetişmiyorsa rapordaki B planına uygun biçimde pencereyi küçült ve gerçekleşen bina sayısını açıkça raporla. Test görüntüsünü model kararını iyileştirmek için kullanma. YOLO denemesi yetişmiyorsa bunu tamamlanmış göstermeden danışmanla teslim kapsamını netleştir.

## Hafta 3 · 7–13 Aralık · Referans tekrar çizimi ve bina doğruluğu

**Yapılacaklar:** Her pencerenin ilk tamamlanma tarihinden en az 14 gün sonra rastgele %20 yeniden çizimini yap. Örneğin 24 Kasım'da biten pencere 8 Aralık'tan önce yeniden çizilmez. Önceki çizimi gizle, ikinci çizimi ayrı sakla; ortalama IoU ve örneklem kimliklerini hesapla. İlk turu 6 Aralık'ta biten pencerenin kontrolü 20 Aralık'a kayar; takvimi pencere bazında takip et.

Donmuş modelle T1–T3 üzerinde OSM, AI ve hibrit precision/recall/F1/ortalama eşleşmiş IoU ölç. 2.000 eşleştirilmiş bootstrap ile iki F1 farkını raporla. Bootstrap tohumu önceden seçilip manifestte kaydedilsin; 2026 kullanılabilir, ancak güncel öneri bu sayıyı zorunlu tutmuyor. 5 F1 puanı pratik anlamlılık eşiği olarak ayrıca yorumlansın. IoU=0,30 duyarlılığını ve ayrı kayma düzeltmeli kolu çalıştır. Şu an kayma kolunun uygulaması eksik.

Geçerli ve kapalı poligon oranını her pencere/yöntem için pay/payda ile kaydet; önerideki hedef en az %95. Onarılan ve elenen geometrileri say; yalnız ekranda geçerli etiketi bulunmasını bu ölçümün yerine koyma.

**Kapanacak kayıtlar:** QA-10/11/15; geometri ve referans revizyonu kontrollerinin regresyonu.

**Hafta sonu kabulü:** Test pencereleri gerçek sonuçları gösteriyor; örnek sayılar bilimsel çıktıdan çıkarılmış. En az tarih koşulu dolan pencerelerde tekrar çizim IoU≥0,85 veya tutarsızlık/düzeltme açıkça kayıtlı. H1 iki karşılaştırmanın güven aralıklarıyla yorumlanıyor; hedefe ulaşılmadığında sonuç dürüstçe yazılıyor.

## Hafta 4 · 14–20 Aralık · Sabit T2 üzerinde 150 koşu ve istatistik

**Yapılacaklar:** T2'de ön koşularla yoğunlukları ve S1/S2 geometrilerini sabitle. S1 ulaşılabilirliği bozmasın; uygun kapatma yoksa başka uygun T2 ağı/alanı seç veya tasarımı danışmanla gözden geçir. S2 otomatik bağlantısının çizgisi araştırma varsayımı olarak açık olmalı.

Ana deney 3 senaryo × 3 yoğunluk × 10 tohum =90. Aynı yol ağı üzerinde yalnız özgün OSM bina haritasıyla S0 için 30; hibrit haritada kat=1 S0 için 30. Her koşuda 60 sn ısınma +300 sn ölçüm, on sabit ve koşullar arasında eşleştirilmiş tohum kullanılsın. Mevcut 202601…202610 dizisi korunabilir; güncel öneri belirli numaraları zorunlu tutmuyor. Seçilen dizi protokolde kaydedilsin. Bekleyen/ulaşılamayan/tamamlanmayan araçlar ayrıca yazılsın.

Tohum rastgele etkili karma modelin senaryo×yoğunluk etkileşimini analiz et. Alternatif Wilcoxon/Page ve Bonferroni yolu öneride var; mevcut kodda bu analizlerin uygulaması bulunmadı. Tekrar üretilebilir bir analiz betiği ve çıktılarını ekle. Hangi analiz yolunun kullanılacağını sonuca bakıp değiştirme.

**Hafta sonu kabulü:** Tam 150 etiketli koşu, eksik hücre yok; aynı yapılandırma hash'i, sabit müdahale geometrileri ve girdiler var. Bir tohum ikinci kez çalıştırıldığında aynı sonuç üretiliyor. H2 etki, belirsizlik ve tamamlanma yanlılığıyla birlikte yorumlanıyor.

**Dikkat:** Bu denetimdeki tek tohumlu Balat denemesi bilimsel T2 deneyi değildir. S2 bazı yoğunluklarda daha yavaş çıktı; bunu otomatik olarak hata saymak veya sonucu iyileştirmek için müdahaleyi sonradan değiştirmek doğru olmaz.

## Hafta 5 · 21–27 Aralık · Performans, gerçek tarayıcı kabulü ve çıktı paketi

**Yapılacaklar:** 100/300/500 aktif araçta gerçek harita çizimiyle ölçüm yap. Önce tüm araçları çiz; performans yetersizse rapordaki B planına göre yalnız çizimi örnekle. Fizik hesabındaki 500 araç korunmalı; aktif ve çizilen araç sayısını ve örnekleme oranını ayrı kaydet. Fizik adımı, çizilen araç sayısı, rAF/render kare süreleri, p95, donanım, tarayıcı sürümü ve ekran çözünürlüğünü kaydet. Minimum anlamlı bir sürekli ölçüm süresi belirleyip her yükte birkaç tekrar uygula; hedefe ulaşılmamışsa “ulaşılan aktif araç” sayısını yaz.

T1–T3 için analiz uçtan uca sürelerini soğuk/önbellekli koşulları ayırarak ölç. Aynı arşiv kimliğinin döndüğü hızlı yanıtı yeni model çıkarımı diye sayma. Yerel kayıt açma ve arşiv değerlendirmesini ağ kapalıyken dene.

Chrome ve Edge masaüstünde tüm kritik akışları, 1366×768 ve 1920×1080 yerleşimini; 390×844 dar ekranı kapsam hedefi doğrultusunda kontrol et. Klavye odağı, kaydetme çakışması, bozuk giriş, servis hatası ve yeniden yükleme senaryolarını işlet.

Rapor haritası, güven aralıkları, manifest, GeoJSON, tüm kolların CSV'si ve görüntü/kaynak atıflarını doğrula. İndirilen HTML/PDF'nin görsel kontrolünü yap.

**Kapanacak kayıtlar:** QA-17/18/22/23/25 ve kalan P2'ler.

**Hafta sonu kabulü:** 500 aktif aracın fizik yükünde, kullanılan çizim modu açıkça belirtilerek ≥30 FPS hedefi gerçek kayıtla doğrulanmış veya ölçülen başarısızlık açıkça raporlanmış; T1–T3 süreleri mevcut. Kritik tarayıcı senaryoları geçti. Rapor çıktısı ile ekrandaki sonuçlar aynı deney kimliklerine bağlı.

## Hafta 6 · 28 Aralık–3 Ocak · Sürüm dondurma, teslim ve prova

**Yapılacaklar:** Yeni özellik alımını durdur; yalnız teslimi etkileyen hataları düzelt. Temiz kurulumda README adımlarını uygula, bağımlılık sürümlerini kaydet. Veri yedeğinden geri dönüş dene. Açık depoya konacak dosyalarla özel veri/arşiv paketini raporda belirtilen paylaşım kapsamına göre ayır; anahtarları açık depoya koyma.

Sonuç raporunu gerçek ölçümlerle tamamla. Rapordaki yöntem ile uygulanan yöntemin farklarını açık yaz. 5–7 dakikalık demo ve danışmanla soru-cevap provası yap: veri kaynağı, referans bağımsızlığı, model kararı, F1 güven aralıkları, trafik varsayımları ve performans kanıtları.

**Teslim ölçütü:** Açık P1=0 veya teslim kapsamından açıkça çıkarılmış ve danışmanla karara bağlanmış. Son build/test kayıtları, 150 koşu, değerlendirme sonuçları, donmuş protokol, kurulum rehberi, demo ve yedek mevcut. Son iki çalışma günü tampon olarak korunmuş.

## Kapsam kararları

- Mevcut gelişmiş simülasyonu silmek gerekmiyor. Rapordaki ana deney için ayrı, dondurulmuş bir araştırma profili kur; dinamik rota/çok şerit/sinyal denemelerini ayrı profil ve açık yöntem farkıyla sakla.
- Yeni motor entegrasyonu, yeni büyük arayüz tasarımı, çok kullanıcılı hesap sistemi, 3B şehir, canlı trafik kalibrasyonu ve sürekli yeni model denemeleri bu altı haftanın önceliği değil.
- Öncelik bir başka “model bulmak”tan önce bağımsız referans oluşturmaktır; şu an kayıtlı referans olmadığı için model başarısı F1 ile karşılaştırılamıyor.
- Haftalık danışman görüşmesi için üç şey getir: o haftanın kabul kanıtı, kapanmayan P1 listesi ve sonraki haftanın tek kritik kararı.
- Gecikmede önce ek özellikleri çıkar. Veri bağımsızlığı, 14 günlük bekleme, eksik sonucu dürüst raporlama ve tekrar üretilebilirlikten ödün verme.

