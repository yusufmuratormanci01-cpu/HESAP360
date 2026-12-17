# ATÖLYE360

Yerel öncelikli Android geliştirme atölyesi.

## Sürüm 0.7.0
- Projeler, kaynak dosyaları, yedekleme ve sürüm geçmişi cihazda.
- ChatGPT çalışma alanı JSON aktarımı; GitHub PAT gerektirmez.
- Build Center artık uzak sunucu ayarı istemez; yerel derleme paketi üretir.
- `build-local/build.mjs`, Termux üzerinde aynı Android telefonda derleme motorunun ilk CLI sürümüdür.
- Sunucusuz mimari ve geçiş aşamaları: `LOCAL_BUILD_ARCHITECTURE.md`.

## Yerel derleme durumu
Derleme paketi ATÖLYE360 içinden dışa aktarılır. Termux üzerinde Node.js, JDK 17 ve Android SDK kurulduktan sonra `build-local/build.mjs` çalıştırılır. APK/AAB çıktısı yerel klasöre alınır.

**Önemli:** ATÖLYE360 uygulaması ile Termux arasındaki otomatik aktarım henüz tamamlanmadı. İlk gerçek cihaz derlemesi henüz doğrulanmadı. Debug APK test içindir; Play Store AAB için güvenli release imzalama ayrıca yapılandırılmalıdır.

## Geçiş notu
`build-worker/` içindeki eski uzak worker kodu geçiş boyunca korunur; yeni varsayılan mimari değildir. Yerel derleme cihazda doğrulandıktan sonra eski uzak worker temizlenecektir.
