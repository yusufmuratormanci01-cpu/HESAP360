# ATÖLYE360 — Telefonda yerel Android derleme

Bu yol, GitHub Actions veya uzak derleme sunucusuna proje kaynağı göndermeden çalışacak şekilde hazırlanmıştır. ATÖLYE360 derleme paketi oluşturur; Node.js/JDK/Android SDK/Gradle araçları ayrı Termux sürecinde çalışır.

## Ön koşullar

- Android için Termux (tercihen F-Droid veya resmi Termux GitHub sürümü)
- Node.js 20 veya uyumlu LTS
- JDK 17
- Android SDK Platform 36
- Android SDK Build Tools 36.0.0
- Gradle'ın indirebildiği ağ bağlantısı ve yeterli boş depolama
- Android SDK'nın Termux/cihaz mimarisiyle uyumlu olması

**Önemli cihaz uyumluluğu notu:** Google'ın standart Android command-line tools Linux dağıtımı x86_64 içindir. ARM64 Android/Termux üzerinde bu araç zincirinin doğrudan çalışacağı garanti edilmez. Bu nedenle SDK kurulumu ve gerçek APK derlemesi hedef telefonda denenmeden "telefon içi derleme çalışıyor" kabul edilmemelidir. Bu sürüm ön kontrol yapar; eksik/uyumsuz SDK'yı kendiliğinden kurmaz.

## İlk kurulum

1. Termux'u aç.
2. Android ortak depolama iznini ver: `termux-setup-storage`
3. Node.js ve Java kur: `pkg update && pkg upgrade`, ardından `pkg install nodejs-lts openjdk-17`
4. Android SDK Platform 36 ve Build Tools 36.0.0'ı cihazın mimarisiyle uyumlu bir SDK dağıtımından kur.
5. SDK yolunu ayarla. Örnek: `export ANDROID_HOME="$HOME/android-sdk"` ve `export ANDROID_SDK_ROOT="$ANDROID_HOME"`
6. Aşağıdaki kontrolleri çalıştır: `bash build-local/termux-preflight.sh`

## APK üretimi

1. ATÖLYE360 > Derleme Merkezi > projeyi seç.
2. APK profilini seçip **Yerel APK derleme paketi oluştur** düğmesine bas.
3. Oluşan `ATOLYE360_BUILD_REQUEST.json` dosyasını Termux'a aktar.
4. Proje kaynak klasöründe şu komutu çalıştır: `npm run build:android -- /dosyanin/tam/yolu/ATOLYE360_BUILD_REQUEST.json`
5. Başarılı APK, varsayılan olarak `~/storage/downloads/ATOLYE360` klasörüne kopyalanır.
6. ATÖLYE360 > Derleme Merkezi > **APK dosyası seç ve içe aktar** ile APK'yı uygulamanın özel alanına al.
7. **APK'yı paylaş / yüklemeye aktar** ile Android paket yükleyicisine ilet. Android, bilinmeyen kaynaklardan yükleme izni isteyebilir.

## Çıktı ve güvenlik

- APK profili test/debug APK üretir; Play Store dağıtımına uygun imzalı release APK değildir.
- AAB profili release bundle üretir; Play Store için güvenli release keystore ve imzalama yapılandırması ayrıca gerekir.
- Proje kaynakları bu akışta GitHub'a veya uzak build worker'a gönderilmez.
- İlk gerçek cihaz derlemesi tamamlanana kadar ARM64/Termux uyumluluğu doğrulanmış sayılmaz.
