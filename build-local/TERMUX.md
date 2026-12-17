# ATÖLYE360 — Telefonda yerel APK derleme

Bu akışta GitHub yalnızca ATÖLYE360 kaynak kodunu güncellemek ve kontrol etmek için kullanılır. Proje kaynakları APK derlemesi sırasında GitHub'a veya uzak derleme sunucusuna gönderilmez. Derleme aynı telefondaki Termux ortamında çalışır.

## Gerekenler

- Termux (resmî F-Droid veya Termux GitHub sürümü)
- Termux içinde Node.js 20+ ve JDK 17
- Android SDK Platform 36 ve Build Tools 36.0.0
- Termux deposundan gelen ARM64 `aapt2`, `aidl`, `zipalign` ve `apksigner` araçları
- Gradle bağımlılıklarını indirmek için internet ve yeterli boş depolama

## Bir defalık Termux hazırlığı

Termux'u açıp şu komutları çalıştır:

```sh
termux-setup-storage
pkg update && pkg upgrade
pkg install nodejs-lts openjdk-17 aapt aapt2 aidl apksigner
mkdir -p ~/.termux
printf 'allow-external-apps=true\n' >> ~/.termux/termux.properties
termux-reload-settings
```

Ardından Android Ayarları > Uygulamalar > ATÖLYE360 > İzinler > Ek izinler bölümünden **Termux ortamında komut çalıştırma** iznini ver. ATÖLYE360 bu izni ve Termux kurulumunu denetler.

Android SDK Platform 36 ve Build Tools 36.0.0'ı `$HOME/android-sdk` altında kur. SDK paketindeki x86 yardımcı programları doğrudan kullanılmaz; derleme motoru Termux'un ARM64 `aapt2`, `aidl`, `zipalign` ve `apksigner` araçlarını ilgili SDK yollarına bağlar. `zipalign`, Termux `aapt` paketinden gelir. SDK yolunu Termux'ta tanımla:

```sh
export ANDROID_HOME="$HOME/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
```

Kalıcı olması için bu iki satırı `~/.bashrc` dosyasına ekle.

## ATÖLYE360 içinden APK üretimi

1. ATÖLYE360 > Derleme Merkezi'nde projeyi seç.
2. **ATÖLYE360 içinden APK derle** düğmesine bas.
3. ATÖLYE360 derleme paketini `Download/ATOLYE360` klasörüne yazar ve Termux RunCommand servisini başlatır.
4. Kaynaklar ve npm/Gradle çalışma dosyaları Termux'un özel alanında hazırlanır; böylece ortak depolamanın symlink kısıtları derlemeyi bozmaz.
5. Derleme durumu ATÖLYE360 ekranında izlenir. Başarılı olursa APK uygulamanın özel alanına otomatik kopyalanır.

## Cihaz mimarisi hakkında önemli sınır

Google'ın SDK içindeki Linux `aapt2` dosyası ARM64 Android'de çalışmayabilir. Bu nedenle motor Termux'un yerel `aapt2` aracını doğrular, Gradle `android.aapt2FromMavenOverride` ayarını bu araca yönlendirir ve mevcut Termux `aidl`/`zipalign`/`split-select` araçlarını SDK Build Tools klasörüne bağlar. Yerel araçlar eksikse derleme hata verir. Gerçek telefonda başarılı APK alınana kadar özellik tamamlanmış sayılmaz.

## Güvenlik ve çıktı

- Termux'un `allow-external-apps=true` ayarı, izin verdiğin uygulamaların Termux'ta komut çalıştırabilmesini sağlar. Bu izni yalnızca güvendiğin uygulamalara ver.
- Bu ilk yerel akış debug/test APK üretir; Play Store için imzalı release APK/AAB ve güvenli anahtar yönetimi ayrıca gerekir.
- APK, `Download/ATOLYE360/ATOLYE360-latest.apk` konumunda hazırlanır ve başarılı derleme sonrası ATÖLYE360'ın özel alanına kopyalanır.
