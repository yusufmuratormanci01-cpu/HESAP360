# ATÖLYE360 — Sunucusuz Yerel Derleme Tasarımı

## Karar
ATÖLYE360 için zorunlu bulut derleme sunucusu kullanılmayacak. Proje kaynakları telefonda kalacak; derleme işi kullanıcının kendi Android cihazında, yerel bir Linux/Termux çalışma ortamında yürütülecek. GitHub ve Expo bulut derlemesi zorunlu olmayacak.

## Gerçekçi teknik sınır
React Native uygulamasının kendi Android uygulama sandbox'ı içinde Node.js, JDK, Android SDK ve Gradle araç zincirini doğrudan çalıştırması mevcut Expo managed yapısında mümkün değil. Bu nedenle ilk sunucusuz sürüm, aynı telefondaki Termux ortamını yerel derleme motoru olarak kullanacak. Ağ üzerinden sunucuya kaynak gönderilmeyecek. Termux kurulumu ve Android SDK/Gradle araç zinciri cihazda yer kaplar; cihazın RAM, depolama ve ısıl sınırları derlemeyi etkiler.

## Hedef mimari
1. **ATÖLYE360 mobil uygulaması:** Proje düzenleme, dosya yönetimi, doğrulama ve yerel derleme paketi dışa aktarma.
2. **Yerel köprü:** Android paylaşım/Belgeler alanı üzerinden proje paketi Termux'a aktarılır. İlk aşamada kullanıcı tarafından başlatılır; arka planda gizli servis yoktur.
3. **Yerel derleme motoru:** Termux içinde Node.js 20, JDK 17, Android SDK command-line tools ve Gradle kullanılır. Derleme cihaz üzerinde yapılır.
4. **Çıktı:** APK/AAB dosyası aynı cihazdaki ortak çıktı klasörüne yazılır ve ATÖLYE360'a geri alınır.
5. **Gizlilik:** Kaynak dosyaları uzak derleme sunucusuna gönderilmez. GitHub hesabı, PAT veya bulut derleme hesabı gerekmeyecek.

## Aşamalar
- Aşama 1: Sunucusuz derleme paketi biçimini sabitle ve yerel CLI derleme motorunu oluştur.
- Aşama 2: Termux kurulum/ortam kontrol betiği ve Android SDK yapılandırmasını ekle.
- Aşama 3: ATÖLYE360 Build Center'a sunucu alanları yerine "Yerel derleme paketi oluştur / APK'yı içe al" akışını ekle.
- Aşama 4: Android paylaşım/intent köprüsüyle aktarımı azalt; kullanıcı onayıyla yerel derlemeyi başlat.
- Aşama 5: APK debug, sonra imzalı release APK/AAB ve güvenli anahtar yönetimi.

## Önemli sınırlar
- Bu tasarımda uzak sunucu yoktur; Termux aynı telefonda çalışan yerel araç ortamıdır.
- İlk debug APK derlemesi cihazda test amaçlıdır. Play Store AAB için imzalama anahtarı gerekir; anahtar uygulama kaynaklarına veya pakete gömülmeyecek.
- Termux ve SDK kurulumundan önce cihazda yeterli boş alan kontrol edilmelidir.
- İlk aşama tamamlanmadan "telefon doğrudan APK üretiyor" denmeyecek. Gerçek derleme, cihazda araç zinciri kurulduktan sonra doğrulanacak.
- Mevcut v0.6.0 uzak worker kodu geçiş süresince korunur; yerel yol doğrulanmadan silinmez. Nihai ürün varsayılanı sunucusuz yerel derlemedir.
