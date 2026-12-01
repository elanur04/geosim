# Karar kaydı · 30 Kasım 2026

> **Danışman onayı yok.** 27 Kasım görüşmesinde bu konular karara bağlanmadı. Çalışma durmasın diye aşağıdaki
> kararlar öğrencinin isteğiyle, sonuçlara bakılmadan önce yazılan kurallarla verildi. Danışman değiştirmek isterse
> yalnız `frontend/src/simulation/engine.js` içindeki `DENSITIES` ve T2 arşiv kimliği değişir; 150 koşu
> birkaç saniyede yeniden üretilir.

## 1. T2 (trafik deneyi alanı): Ataköy

- Pencere merkezi 40.97995, 28.8624; yakınlaştırma 17 (yaklaşık 577 × 577 m).
- Arşiv: `backend/data/analysis_runs/20261130T180310_110190100ad2`. Durum `complete`, katman `original_osm`, OSM zaman damgası 2026-11-30T17:54:06Z, model `buildings-instance-segmentation-qbvjo/1`, eşik 0,40.
- Bina sayısı: 100 özgün OSM, 22 Mapbox eki, 7 yapay zekâ ile eklenen. Yol ağı 74 düğümden oluşuyor; en büyük bağlı parçanın yol uzunluğu payı 0,92.
- Gerekçe: Ana arter dışında güvenli bir kapatma (S1) ve anlamlı bir yeni bağlantı (S2) adayı var. Kapatma ağı bölmüyor.

## 2. Yoğunluk düzeyleri: 0,25 / 0,825 / 1,4 araç/sn

Kural, ön koşudan önce yazıldı:

- **Düşük:** gecikme oranı ≤ 1,15 olan en yüksek varış hızı.
- **Yüksek:** hiç kilitlenme olmayan ve ortalama tamamlanma oranı ≥ %60 olan en yüksek varış hızı.
- **Orta:** iki değerin aritmetik ortası.

Ön koşu yalnız S0 (mevcut durum), ana kol, 10 tohum, 60 sn ısınma ve 300 sn ölçümle yapıldı. Senaryo farklarına bakılmadı.

| Hız (araç/sn) | Gecikme oranı | Tamamlanma | Kilitlenme |
|---|---|---|---|
| 0,25 | 1,148 | %86,9 | 0 |
| 0,30 | 1,154 | %85,5 | 0 |
| 1,30 | 1,966 | %64,3 | 0 |
| 1,40 | 2,083 | %60,2 | 0 |
| 1,50 | 2,212 | %56,4 | 0 |

Eski değerler (0,6 / 1,2 / 2,0) Ataköy'de yüksek düzeyde tamamlanmayı %37'ye düşürüyordu. Bu durumda ortalama süre yalnız yolculuğunu bitirebilen araçlardan hesaplandığı için yanıltıcı olurdu.

## 3. S1 ve S2: otomatik sıralamanın birinci adayı

- **S1:** `osm_way_85226772` sokağının iki kavşak arasındaki 86 m'lik bloğu kapatılır; mahalle sokağı (residential), iki yön. Bu blok yolculukların %21'inin rotasında. Kapatma ağı bölmüyor.
- **S2:** 21 ve 29 numaralı düğümler arasına 61 m'lik yeni bağlantı eklenir. Şu an aradaki yol 411 m; 6,8 kat dolanma ortadan kalkıyor. Bağlantı bina ya da yol kesmiyor.
- Aday sıralaması kuralla yapılır. Sonuca bakarak başka aday seçilmez.

## 4. D1 (model ve eşik geliştirme penceresi): yaklaşık 50 bina

Referans çizimi elle yapılır ve doğruluk ölçümünün temelidir. Tam pencere yerine yaklaşık 50 binalık bir alt alanın çizilmesi kabul edildi. Eşik karşılaştırması (0,25 / 0,40 / 0,60) bu çizimle yapılacak.

## 5. Sıralama: "asıl" deney eşik kararından sonra

T2'nin hibrit haritasındaki yapay zekâ binaları eşiğe bağlıdır. Bu yüzden T2'nin 150 koşusu şimdilik **deneme** olarak çalıştırıldı (`output/deney-t2-deneme`). D1'de eşik dondurulunca aynı komut `--final` ile tekrarlanır. Eşik 0,40 kalırsa girdiler aynıdır.

Deneme koşusunun kontrolleri:

- Plan `397de2081c79`: 150 / 150 koşu, kilitlenme 0, çakışma 0.
- `--verify` ile 10 koşu yeniden çalıştırıldı, sonuçlar birebir aynı.

## Bu tarihte yapılan düzeltme

`backend/osm_source.py`: Mapbox'tan eklenen binalar artık `geometry_source: "mapbox_vector"` ile işaretleniyor. Daha önce işaretsiz eklendikleri için "yalnız OSM" kolu ve arayüz bu binaları özgün OSM sayıyordu (QA-13 kuralı arka uçta uygulanmıyordu). 30 Kasım'dan önceki arşivlerde bu işaret yok.
