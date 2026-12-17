# ATÖLYE360 v1.3.0 — GitHub uyarlama kaydı

Hedef dal: `atolye360-v1.0.1-local-apk-output` tabanlı uyarlama.

## Neden JSON doğrudan uygulanmadı?

Önceki `ATOLYE360_GUNCELLEME_v1.3.0.json` paketi şu kimliği kullanıyordu:
- Proje kimliği: `mxrmffnunf3e8`
- Proje adı: `ATOLYE360-DEV`
- Android applicationId: `com.atolye360.dev`

Mevcut GitHub ATÖLYE360 uygulaması ise SQLite proje kataloğu, uygulama dosya alanı, AI Köprü, yerel sürüm geçmişi ve Termux tabanlı BuildCenter kullanır. Android applicationId `com.atolye360.workshop` şeklindedir.

JSON içindeki `App.tsx` mevcut giriş dosyasının tamamını farklı AsyncStorage prototipiyle değiştirecekti. Bu, çalışan özellikleri kaybettireceği için dosya olduğu gibi aktarılmadı.

## Uyarlananlar

- Paket ve uygulama sürümü 1.3.0 olarak eşitlendi.
- Android versionCode 14'ten 15'e yükseltildi.
- Uygulama ekranındaki sürüm metni 1.3.0 olarak güncellendi.
- Mevcut AI patch, otomatik yedek, sürüm geçmişi, kaynak kontrolü, yerel derleme paketi dışa aktarma ve APK içe aktarma akışları korundu.
- GitHub Actions iş akışı bu uyarlama dalında push ve pull request olaylarında çalışacak şekilde ayarlanır.

## Bilinçli olarak taşınmayanlar

`NativeModules.AtolyeBuildEngine` kontrolü yalnızca tanılama köprüsünü arar. JSON'da tarif edildiği gibi bu köprü JDK, Android SDK, Gradle dağıtımı veya APK imzalama motoru değildir. Mevcut ürünün yerel derleme yolu Termux CLI olduğundan, doğrulanmamış native modül eklenmedi.

## Doğrulama

GitHub Actions TypeScript kontrolü ve Android release APK derlemesini çalıştırmalıdır. İş akışı başarılı olmadan yeni APK hazır kabul edilmez. Termux cihaz içi derlemesi ayrıca gerçek telefonda test edilmelidir.
