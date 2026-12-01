"""Preserve the initial report and clarify it against the current proposal."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json
import shutil

here = Path(__file__).resolve().parent
root = here.parents[1]
backup = here / 'initial-report'
backup.mkdir(exist_ok=True)
names = ['README.md', 'hata-kaydi.md', 'test-matrisi.md', '6-haftalik-yol-haritasi.md', 'export_pdf.py']
for name in names:
    if not (backup / name).exists():
        shutil.copy2(here / name, backup / name)

def edit(name, old, new):
    path = here / name
    value = path.read_text(encoding='utf-8')
    if new in value:
        return
    if old not in value:
        raise ValueError(f'Missing replacement in {name}: {old[:90]}')
    path.write_text(value.replace(old, new), encoding='utf-8')

edit('README.md', '**İnceleme tarihi:** 23 Kasım 2026  ', '**İnceleme tarihi:** 23 Kasım 2026; güncel öneriyle doğrulama: 23 Kasım 2026, revizyon 2  ')
edit('README.md', '## 1. Yönetici değerlendirmesi', '''## Güncel öneri doğrulaması ve durum düzeltmesi

Kullanıcının güncel olarak belirttiği `tübitak_rapor.pdf` dosyasının 12 sayfası önceki kaynakla karşılaştırıldı. İki dosya aynı değil. Temel yöntem ve kabul hedefleri korunuyor; özet/kaynakça düzenlemelerine ek olarak kesin tohum numaraları metinden çıkarılmış ve 5 F1 puanının pratik anlamlılık eşiği olduğu daha açık yazılmış. Ayrıntılı karşılaştırma [güncel kaynak doğrulama notunda](guncel-rapor-dogrulamasi.md), dosya kimlikleri [sürüm karşılaştırmasında](tubitak-version-comparison.json) bulunur.

**Kaynak yorumunda düzeltmeler:** Trafikte `202601…202610` ve bootstrap'ta `2026` artık güncel raporun zorunlu sayıları olarak sunulamaz; bunlar seçilip kaydedilebilecek uygulama ayarlarıdır. Trafikte on sabit/eşleştirilmiş tohum ve bootstrap'ta 2.000 tekrar gerekliliği sürer. 5 F1 puanı garantilenecek başarı değil, ayrıca raporlanacak pratik anlamlılık eşiğidir. Performans B planı, 500 aracın fizik hesabını korurken çizilen araçları örneklemeye izin verir; önceki denetimde bütün araçların çizilmesini koşulsuz zorunluluk gibi yazmak fazla katıydı.

**Kodun güncel durumu ayrı kontrol edildi:** İlk denetimden sonra değişen kodda 11 eski bulguya yönelik kontroller tekrarlandı. QA-01/02/03/04/06/07/08/09/22 artık bu kontrollerde tekrar üretilmiyor (9 bulgu); QA-10 ve QA-11 tekrar üretiliyor (2 bulgu). Kalan 15 bulgu bu turda yeniden çalıştırılmadı. Bu nedenle aşağıdaki 26 bulgu ve 19 P1/7 P2 sayıları ilk denetim envanteridir; güncel açık hata sayısı değildir. Gerçek tarayıcı kabulü yapılmadığından dokuz bulgu için de tam kullanıcı akışı kapanışı henüz verilmez.

QA-03 denetim betiği eski yalnız-halka kontrolünü kopyalıyordu. Yeni kodun `transferStale` çıktısını kontrol edecek biçimde güncellendi; kat değişiminde bu değer true oldu. İlk eski-kod bulgusu ile güncel davranış ayrılmıştır. Mevcut 61 frontend/51 backend test sonucu ilk denetim tarihine aittir; bu turda tam test paketi, API envanteri ve performans ölçümü yenilenmedi.

## 1. Yönetici değerlendirmesi''')
edit('README.md', '**26 açık bulgu kaydedildi: 19 P1 ve 7 P2.**', '**İlk denetimde 26 bulgu kaydedildi: 19 P1 ve 7 P2.**')
edit('README.md', 'En önemli teslim riski yeni özellik eksikliği değil, yanlış veya eksik veriye doğruymuş gibi bakılabilmesi. Örneğin eski bölgenin deney sonucu yeni bölgeye taşınabiliyor; ölçülmemiş örnek F1 değeri model seçimini kazanabiliyor; dondurulan model gerçek analiz isteğinde kullanılmıyor. Bu sorunlar kapatılmadan nihai deneyleri çalıştırmak yeniden ölçüm gerektirebilir.', 'İlk denetimde en önemli teslim riski, yanlış veya eksik veriye doğruymuş gibi bakılabilmesiydi. Eski bölgenin sonucunun taşınması, örnek F1 ile model seçimi ve donmuş modelin isteğe uygulanmaması o sürümde gözlendi; ilgili tekrar kontrolleri artık bu davranışları üretmiyor. Güncel sürüm için ayrıca gerçek kullanıcı akışı kapanışı ve yeniden denenmeyen bulguların kontrolü gerekir.')
edit('README.md', 'TÜBİTAK kaynağı, daha önce paylaşılan 12 sayfalık `1919B012605626_ELANUR BEYCAN_arastirma_onerisi (8).pdf` dosyasıdır. Dosya Downloads klasöründe bulundu, metni [tubitak-source.txt](tubitak-source.txt) içine çıkarıldı.', 'İlk denetimde 12 sayfalık `1919B012605626_ELANUR BEYCAN_arastirma_onerisi (8).pdf` kullanıldı; metni [tubitak-source.txt](tubitak-source.txt) içinde korunur. Güncel kaynak, kullanıcının bu kontrol için belirttiği 12 sayfalık `tübitak_rapor.pdf` dosyasıdır; tam metni [tubitak-current-source.txt](tubitak-current-source.txt) içindedir. İki kaynak karşılaştırılarak yöntem yorumları bu revizyonda düzeltildi.')
edit('README.md', '| [Hata kaydı](hata-kaydi.md) | 26 bulgunun önceliği, kaynağı, tekrar adımları, gözlenen sonuç, önerilen düzeltme ve kapanış ölçütü |', '| [Hata kaydı](hata-kaydi.md) | İlk denetimin 26 bulgusu, tekrar kontrol durumu, kaynaklar ve kapanış ölçütleri |')
edit('README.md', '| 2.000 eşleştirilmiş bootstrap; seed=2026; H1 ve hedeflenen 5 F1 puanı artış |', '| 2.000 eşleştirilmiş bootstrap; H1 ve 5 F1 puanı pratik anlamlılık eşiği; tohum uygulamada kaydedilir |')
edit('README.md', 'Bugünkü sürüm için **bilimsel sonuçların kesinleştirilmesini önermiyorum**.', 'Bu kısmi tekrar kontrolü bilimsel teslim onayı sağlamaz; **nihai sonuçlar, kalan bulgular ve kabul testleri tamamlanınca kesinleştirilmelidir**.')
edit('README.md', '500 araç performansı, üç pencerenin analiz süresi, temiz kurulum, indirilen rapor ve yedekten dönüş denenmiş olmalı.', '500 eşzamanlı aracın fizik yükünde performans, üç pencerenin analiz süresi, temiz kurulum, indirilen rapor ve yedekten dönüş denenmiş olmalı. Çizim örneklemesi B planı kullanılırsa aktif ve çizilen araç sayıları ayrı yazılmalı.')

edit('hata-kaydi.md', '23 Kasım 2026 · Mevcut çalışma kopyası · Açık bulgular: 26. P1: 19, P2: 7.', '''23 Kasım 2026 · İlk denetim envanteri: 26 bulgu (19 P1, 7 P2). Revizyon 2: güncel kaynak ve kısmi tekrar kontrolü.

**Güncel durum:** QA-01/02/03/04/06/07/08/09/22 tekrar kontrollerinde artık üretilmiyor; QA-10/11 tekrar üretiliyor. Diğer 15 bulgu bu turda yeniden denetlenmedi. Aşağıdaki adımlar ve gözlemler ilk sürüme aittir; 26 sayısı güncel açık hata sayısı değildir. Gerçek tarayıcı kapanışı tümü için bekliyor. Güncel kanıtlar `verification-current/` klasöründedir.''')
for bug in ['QA-01','QA-02','QA-03','QA-04','QA-06','QA-07','QA-08','QA-09','QA-22']:
    file = here/'hata-kaydi.md'
    lines = file.read_text(encoding='utf-8').splitlines()
    for i, line in enumerate(lines):
        if line.startswith(f'| {bug} |'):
            cells = line.split('|')
            cells[-2] = ' İlk sürümde doğrulandı; güncel tekrar kontrolünde üretilmedi '
            lines[i] = '|'.join(cells)
    file.write_text('\n'.join(lines)+'\n', encoding='utf-8')
edit('hata-kaydi.md', 'Gerçek trafik haritasında aynı anda en az 500 araç çizilirken FPS/p95 kare süresini ölç', 'Gerçek trafik haritasında fizik hesabında en az 500 eşzamanlı araç varken FPS/p95 kare süresini ölç')
edit('hata-kaydi.md', 'Gerçek trafik haritasında aynı anda en az 500 araç çizilirken', 'Gerçek trafik haritasında fizik hesabında en az 500 eşzamanlı araç varken') if 'Gerçek trafik haritasında aynı anda en az 500 araç çizilirken' in (here/'hata-kaydi.md').read_text(encoding='utf-8') else None
edit('hata-kaydi.md', 'Donanım, çözünürlük, çizim sayısı, aktif araç sayısı ve zaman serisiyle 500 araçta ≥30 FPS gösterilsin.', 'Donanım, çözünürlük, çizilen/aktif araç sayısı ve zaman serisiyle 500 eşzamanlı araç fizik yükünde ≥30 FPS ölçülsün. Önce tam çizim denenir; önerideki B planı kullanılırsa çizim örnekleme oranı açık kaydedilir ve fizik yükü azaltılmaz.')

edit('test-matrisi.md', '23 Kasım 2026. “Geçti” yalnız belirtilen test katmanını kapsar;', '23 Kasım 2026, revizyon 2. İlk denetim sonuçları aşağıda tarihsel olarak korunmuştur. Kısmi tekrar kontrolünde 11 bulgunun 9’u üretilmedi, QA-10/11 sürdü; QA-05 koruması yine geçti. Tam paket/API/performance yeniden çalıştırılmadı. “Geçti” yalnız belirtilen test katmanını kapsar;')
edit('test-matrisi.md', '| Hook ve saf işlev denetimi | 8 hata tekrarlandı, 1 şüphe elendi | workspace-checks.json; HTTP/Worker taklitli |', '| Hook ve saf işlev denetimi | İlk tur: 8 hata; son tekrar: bu 8 hata üretilmedi; QA-05 koruması geçti | verification-current/workspace-checks.json; HTTP/Worker taklitli |')
edit('test-matrisi.md', '| Ekran bileşeni denetimi | 3 hata tekrarlandı | component-checks.json; jsdom, görsel düzen ölçülmedi |', '| Ekran bileşeni denetimi | İlk tur: 3 hata; son tekrar: QA-09 üretilmedi, QA-10/11 sürüyor | verification-current/component-checks.json; jsdom, görsel düzen ölçülmedi |')

edit('6-haftalik-yol-haritasi.md', 'Amaç, yeni ekran sayısını artırmak değil,', '**Revizyon 2:** Plan güncel `tübitak_rapor.pdf` ile karşılaştırıldı. İlk hata envanterindeki dokuz bulgu kısmi tekrar kontrolünde artık üretilmiyor; ilgili görevlerde kalan iş gerçek kullanıcı akışı/regresyon kapanışıdır. Aşağıdaki 150–225 saat ilk denetim tahminidir, güncel kalan iş tahmini değildir. Kalan 15 bulgu tekrar denetlenmediği için süre henüz yeniden hesaplanmadı.\n\nAmaç, yeni ekran sayısını artırmak değil,')
edit('6-haftalik-yol-haritasi.md', '2.000 eşleştirilmiş bootstrap, seed=2026 ile iki F1 farkını raporla.', '2.000 eşleştirilmiş bootstrap ile iki F1 farkını raporla. Bootstrap tohumu önceden seçilip manifestte kaydedilsin; 2026 kullanılabilir, ancak güncel öneri bu sayıyı zorunlu tutmuyor. 5 F1 puanı pratik anlamlılık eşiği olarak ayrıca yorumlansın.')
edit('6-haftalik-yol-haritasi.md', 'rapordaki 202601…202610 tohumları kullanılsın.', 'on sabit ve koşullar arasında eşleştirilmiş tohum kullanılsın. Mevcut 202601…202610 dizisi korunabilir; güncel öneri belirli numaraları zorunlu tutmuyor. Seçilen dizi protokolde kaydedilsin.')
edit('6-haftalik-yol-haritasi.md', '**Yapılacaklar:** 100/300/500 aktif araçta gerçek harita çizimiyle ölçüm yap.', '**Yapılacaklar:** 100/300/500 aktif araçta gerçek harita çizimiyle ölçüm yap. Önce tüm araçları çiz; performans yetersizse rapordaki B planına göre yalnız çizimi örnekle. Fizik hesabındaki 500 araç korunmalı; aktif ve çizilen araç sayısını ve örnekleme oranını ayrı kaydet.')
edit('6-haftalik-yol-haritasi.md', '500 aktif/çizilen araçta ≥30 FPS hedefi', '500 aktif aracın fizik yükünde, kullanılan çizim modu açıkça belirtilerek ≥30 FPS hedefi')

# Independent, timestamped copies of the limited recheck, without relabelling
# the original 112-test run as a current full-suite result.
verification = here/'verification-current'
verification.mkdir(exist_ok=True)
for name in ['workspace-checks.json','component-checks.json']:
    shutil.copy2(here/name, verification/name)
checks = []
for name in ['workspace-checks.json','component-checks.json']:
    checks += json.loads((verification/name).read_text(encoding='utf-8'))
app_files = ['frontend/src/app/useGeoWorkspace.js','frontend/src/app/geometry.js',
             'frontend/src/app/batchStats.js','frontend/src/screens/Screen05Transfer.jsx',
             'frontend/src/screens/Screen11Model.jsx','frontend/src/screens/Screen12Accuracy.jsx']
summary = {
    'checked_at_utc': datetime.now(timezone.utc).isoformat(),
    'not_reproduced': sorted(c['id'] for c in checks if not c['reproduced'] and c['id'] != 'QA-05'),
    'still_reproduced': sorted(c['id'] for c in checks if c['reproduced']),
    'not_rechecked_finding_count': 15,
    'full_suite_rerun': False, 'real_browser_acceptance': 'not completed',
    'source_hashes': {name: hashlib.sha256((root/name).read_bytes()).hexdigest() for name in app_files},
}
(verification/'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(summary, ensure_ascii=False, indent=2))
