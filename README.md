# ATÖLYE360

Yerel öncelikli Android geliştirme atölyesi.

## Sürüm 1.3.0 — GitHub uyarlaması

Bu sürüm, mevcut ATÖLYE360 GitHub kaynak ağacını koruyarak önceki v1.3.0 çalışma paketiyle uyumlu sürüm ve derleme ayarlarını birleştirir.

- Proje ve kaynak dosyaları SQLite + cihazın özel uygulama alanında saklanır.
- AI çalışma paketi dışa aktarılır; ATOLYE360_AI_PATCH_V1 değişiklik paketi güvenli yedekleme ile içe aktarılır.
- Yerel sürüm geçmişi ve geri yükleme korunur.
- Derleme Merkezi kaynakları kontrol eder, Termux için yerel derleme isteği üretir ve oluşan APK'yı uygulamaya geri alır.
- Kaynak kontrolü, gerçek APK derlemesi olarak gösterilmez.
- Android sürüm kodu 15'e yükseltildi.

## AI kodlama akışı

1. Projeyi AI Köprü ekranından çalışma paketi olarak dışa aktar.
2. Paketi ChatGPT'ye vererek istenen kod değişikliklerini hazırla.
3. Dönen ATOLYE360_AI_PATCH_V1 JSON dosyasını içe aktar.
4. ATÖLYE360 önce otomatik geri dönüş noktası oluşturur; ardından dosyaları yazar.

## Yerel APK akışı

1. Derleme Merkezi'nde projeyi kontrol et.
2. Yerel APK derleme paketi oluştur.
3. Aynı telefondaki Termux ortamında `node build-local/build.mjs <paket.json>` komutunu çalıştır.
4. Oluşan APK'yı Derleme Merkezi'nden içe aktar.

Termux, JDK 17 ve Android SDK araç zinciri gerekir. Uygulama içinden tek başına APK üretildiği iddia edilmez; gerçek derleme sonucu GitHub Actions doğrulamasından ve cihaz testinden ayrı değerlendirilir.

## Uyarlama notu

Önceki `ATOLYE360_GUNCELLEME_v1.3.0.json` dosyasındaki `App.tsx`, farklı bir proje kimliği ve AsyncStorage tabanlı farklı bir uygulama mimarisi içindi. Bu nedenle mevcut SQLite, AI Köprü, sürüm geçmişi ve yerel derleme özelliklerinin üzerine yazılmadı. Yalnızca mevcut kaynak yapısıyla uyumlu sürüm ve derleme akışı güncellendi. Native tanılama taslağı APK derleme motoru olmadığı için bu sürümde etkinleştirilmedi.
