# ATÖLYE360 — Telefonda yerel APK üretimi

## Amaç
Kullanıcının ATÖLYE360 içinde geliştirdiği Android projesinin APK dosyasını doğrudan aynı telefonda üretmek ve ATÖLYE360 uygulamasının içine geri almaktır.

## Araçların görev ayrımı
- **GitHub:** ATÖLYE360 kaynak kodunu güncellemek ve ATÖLYE360 uygulamasının güncelleme APK'sını hazırlamak için geçici geliştirme kanalıdır.
- **ATÖLYE360:** Proje kaynaklarını toplar, ön kontrolleri yapar, yerel derlemeyi başlatır, durumunu izler ve APK'yı uygulama alanına alır.
- **Termux:** Aynı Android telefonda Node.js, JDK, Android SDK ve Gradle işlemlerini yürüten yerel çalışma ortamıdır.
- **Uzak derleme sunucusu:** Kullanıcının proje APK'sını üretmek için kullanılmaz.

## Yerel akış
1. ATÖLYE360 proje kaynaklarını Download/ATOLYE360 alanına derleme isteği olarak yazar.
2. Android yerel modülü, Termux'un RUN_COMMAND servisini kullanıcı izniyle başlatır.
3. Termux istek ve motor dosyalarını kendi özel depolamasına kopyalar. npm ve Gradle çalışmaları ortak depolama yerine burada yürür.
4. Derleme motoru SDK/aapt2 uyumluluğunu kontrol eder, Expo prebuild ve Gradle APK görevini çalıştırır.
5. Durum ve günlük dosyaları ATÖLYE360 tarafından izlenir.
6. Başarılı APK, uygulamanın özel alanına kopyalanır ve paylaşma/yükleme akışına sunulur.

## Doğrulama şartları
- Termux RUN_COMMAND izni ve allow-external-apps=true etkin olmalıdır.
- Node.js 20+, JDK 17, Android SDK Platform 36 ve Build Tools 36.0.0 gerekir.
- aapt2 hedef cihaz mimarisinde çalışmalıdır. Android SDK araçlarının ARM64 uyumluluğu doğrulanmadan telefon içi APK üretimi başarılı kabul edilmez.
- İlk gerçek cihaz testi başarılı olana kadar sistem tamamlanmış sayılmaz.

## Güvenlik
Termux RUN_COMMAND güçlü bir yetkidir. Yalnızca ATÖLYE360 gibi güvenilen uygulamaya verilmelidir. Proje kaynakları uzak sunucuya gönderilmez.
