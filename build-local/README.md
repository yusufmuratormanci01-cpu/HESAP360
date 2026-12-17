# ATÖLYE360 yerel APK motoru

Asıl kullanım ATÖLYE360 uygulamasındaki **Derleme Merkezi > ATÖLYE360 içinden APK derle** düğmesidir. Uygulama Termux RUN_COMMAND servisini başlatır, durum dosyasını izler ve başarılı APK'yı kendi özel alanına alır.

Gereksinimler, Termux izinleri, SDK kurulumu ve ARM64 uyumluluk notları için [TERMUX.md](./TERMUX.md) dosyasına bakın.

Elle kurtarma için:

```sh
node build-local/build.mjs /path/to/ATOLYE360_BUILD_REQUEST.json
```

Motor, Android SDK Platform 36 ve Build Tools 36.0.0 içindeki `aapt2` dosyasının cihazda çalışmasını derlemeden önce kontrol eder. Bu kontrol geçmezse Gradle derlemesine başlamaz.
