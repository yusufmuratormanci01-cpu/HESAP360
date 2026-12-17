# ATÖLYE360 v0.9.0

ATÖLYE360'ın tek amacı: AI ile üretilen kaynak kodunu denetlemek ve Android APK/AAB çıktısı oluşturmak.

## v0.9.0
- Doğrudan OpenAI kod üretimi: seçili projenin gizli olmayan kaynakları bağlama eklenir; API anahtarı SecureStore'da tutulur.
- AI değişiklikleri `ATOLYE360_AI_PATCH_V1` biçiminde üretilir; onayla uygulanır ve öncesinde otomatik sürüm noktası alınır.
- TypeScript statik denetimi: `npm run typecheck`.
- Expo yapılandırma ve bağımlılık denetimi: `npx expo-doctor`.
- Android release APK üretimi.
- Android App Bundle (AAB) üretimi.
- GitHub Actions çıktılarında APK ve AAB ayrı artefaktlar olarak saklanır.
- Yerel Termux derleme motoru da aynı doğrulama adımlarını çalıştırır.

## GitHub Actions
`.github/workflows/atolye360-android.yml` workflow'u TypeScript/Expo kontrollerini çalıştırır, Android native projeyi üretir ve APK ile AAB dosyalarını yükler.

## Yerel derleme
Build Center'dan `ATOLYE360_BUILD_REQUEST_V1` paketi dışa aktarılır. Termux ortamında Node.js 20+, JDK 17 ve Android SDK kurulu olmalıdır.

```sh
node build-local/build.mjs /path/to/ATOLYE360_BUILD_REQUEST.json
```

Başarılı çıktı `atolye360-output/` klasörüne yazılır. APK test kurulumu içindir. AAB çıktısı Play Store'a gönderimden önce gerçek release anahtarıyla imzalanmalıdır.

## Sürüm güvenliği
- v0.8.0 kaynakları bu geliştirme dalında korunur.
- Bu çalışma HESAP360 uygulama kaynaklarına veya varsayılan dala uygulanmaz.
- Gerçek cihazda yerel Termux derlemesi ayrıca test edilmeden yerel APK/AAB üretimi başarılı sayılmaz.
