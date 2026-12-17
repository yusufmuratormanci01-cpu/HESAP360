# ATÖLYE360 Yerel Derleme Motoru (Termux)

Bu araç derlemeyi bulut sunucusu olmadan, Android telefonun kendi Termux ortamında çalıştırmak için hazırlanmıştır.

## Gereksinimler
- Android cihazda Termux (tercihen F-Droid/GitHub resmi dağıtımı)
- Node.js 20 veya üstü
- JDK 17
- Android SDK command-line tools ve Android platform/build-tools
- Yeterli boş depolama ve RAM

## Ortam kurulumu
Termux içinde:

```sh
pkg update && pkg upgrade
pkg install nodejs-lts openjdk-17 git unzip wget
mkdir -p ~/atolye360
```

Android SDK command-line tools kurulup `ANDROID_HOME` ayarlanmalıdır. SDK lisansları kabul edilmeli ve Expo/React Native projesinin istediği Android platformu ile build-tools sürümleri kurulmalıdır. Bu adım cihaz ve proje gereksinimine göre değişebilir; otomatik kurulum betiği henüz tamamlanmamıştır.

## Derleme
ATÖLYE360 Build Center'dan dışa aktarılan `ATOLYE360_BUILD_REQUEST_V1` JSON dosyasını Termux'ta erişilebilir bir klasöre alın. Bu depo içindeki `build-local` klasörünü de Termux çalışma alanına kopyalayın.

```sh
node build-local/build.mjs /path/to/ATOLYE360_BUILD_REQUEST.json
```

Çıktı `atolye360-output/` klasörüne yazılır:
- APK: debug/test kurulumu
- AAB: release bundle; Play Store dağıtımı için imzalama yapılandırması ayrıca gerekir.

## Güvenlik ve sınırlar
- Kaynak kod uzak sunucuya gönderilmez.
- npm paket kurulum betikleri ve Gradle betikleri çalıştırılır; yalnızca güvendiğiniz projeleri derleyin.
- Derleme işlemi cihazı ısıtabilir, yavaşlatabilir ve çok miktarda depolama kullanabilir.
- Bu CLI henüz ATÖLYE360 uygulamasına otomatik bağlanmış değildir. Uygulamadaki JSON dışa aktarma/içe aktarma akışıyla elle aktarım gerekir.
- Gerçek cihaz üzerinde ilk derleme doğrulanmadan başarılı APK üretimi iddia edilmez.
