# ATÖLYE360

Yerel öncelikli Android geliştirme atölyesi.

## Sürüm 1.3.1 — Telefonda APK derleme köprüsü
- Derleme Merkezi, Android yerel modülü üzerinden Termux'un RUN_COMMAND servisini çağırabilir.
- Proje paketi ve derleme motoru telefondaki ortak Downloads alanına yazılır; npm/Gradle çalışma alanı Termux'un özel depolamasında tutulur.
- Derleme durumu ATÖLYE360 içinde izlenir; başarılı APK uygulamanın özel alanına kopyalanır.
- GitHub Actions yalnızca ATÖLYE360 uygulamasının telefona kurulacak güncelleme APK'sını hazırlar. Kullanıcının ATÖLYE360 içinde geliştirdiği projelerin APK'sı Termux üzerinden telefonda üretilir; GitHub bu derlemeye katılmaz.
- Gradle, Termux'un ARM64 aapt2 aracına yönlendirilir; aidl/zipalign/apksigner gibi mevcut yerel araçlar SDK Build Tools klasörüne bağlanır. Gerçek telefonda doğrulanmadan APK motoru çalışıyor kabul edilmez.



## Sürüm 0.9.0
- Çok dosyalı AI yaması yazılırken hata oluşursa proje otomatik olarak önceki dosya içeriklerine döndürülür.
- Sürüm geçmişinden geri yükleme, seçilen noktadan sonra eklenen kaynak dosyaları da temizleyerek proje durumunu eşitler.
- Geri yükleme sırasında hata oluşursa işlem öncesindeki kaynak dosyaları geri yüklenir.

## Önceki sürüm 0.8.0

- Projeler ve kaynak dosyaları cihazda SQLite + uygulama dosya alanında kalıcı saklanır.
- AI çalışma paketi dışa aktarılır; ChatGPT tarafından hazırlanan değişiklik paketi projeye içe aktarılır.
- Her AI değişiklik uygulamasından önce otomatik yerel sürüm noktası oluşturulur.
- Sürüm geçmişinden önceki kaynak dosyalar geri yüklenebilir.
- Gizli dosyalar, bağımlılık klasörleri ve derleme çıktıları AI paketine alınmaz.
- Android yerel derleme merkezi önceki sürümdeki gibi korunur.

## AI kodlama akışı
1. Projeyi AI Köprü ekranından çalışma paketi olarak dışa aktar.
2. Paketi ChatGPT'ye vererek istenen kod değişikliklerini hazırla.
3. Dönen ATOLYE360_AI_PATCH_V1 JSON dosyasını içe aktar.
4. ATÖLYE360 önce otomatik geri dönüş noktası oluşturur; ardından onay verdiğinde dosyaları yazar.

## Sınırlar
Bu sürüm ChatGPT hesabına doğrudan API bağlantısı kurmaz; çalışma paketi içe/dışa aktarma akışını güvenli hale getirir. APK/AAB üretimi için yerel Termux + Android SDK araç zinciri gereklidir ve gerçek cihaz derlemesi ayrıca doğrulanmalıdır.


Yerel Termux köprüsü Android Gradle modülü için namespace ve defaultConfig sürüm bilgileri tanımlanmıştır.
