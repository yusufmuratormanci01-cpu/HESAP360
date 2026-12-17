#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

fail() { printf 'HATA: %s\n' "$1" >&2; exit 1; }
PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
command -v node >/dev/null 2>&1 || fail "Node.js bulunamadı. Termux'ta nodejs-lts kur."
command -v npm >/dev/null 2>&1 || fail "npm bulunamadı."
command -v java >/dev/null 2>&1 || fail "Java bulunamadı. JDK 17 kur."
node -e "const major=Number(process.versions.node.split('.')[0]); if(major<20) process.exit(1)" || fail "Node.js 20 veya üstü gerekli."
java -version 2>&1 | head -n 1
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] || fail "ANDROID_HOME veya ANDROID_SDK_ROOT tanımlı değil."
[ -f "$SDK/platforms/android-36/android.jar" ] || fail "Android SDK Platform 36 bulunamadı: $SDK/platforms/android-36/android.jar"
[ -d "$SDK/build-tools/36.0.0" ] || fail "Android SDK Build Tools 36.0.0 bulunamadı."
AAPT2="$PREFIX/bin/aapt2"
[ -x "$AAPT2" ] || fail "Termux ARM64 aapt2 bulunamadı. pkg install aapt2 komutunu çalıştır."
"$AAPT2" version >/dev/null 2>&1 || fail "Termux ARM64 aapt2 çalıştırılamıyor. Termux paketlerini güncelle."
for tool in aidl zipalign apksigner; do
  [ -x "$PREFIX/bin/$tool" ] || fail "Termux $tool aracı bulunamadı. Gerekli Termux paketlerini kur."
done
[ -d "$HOME/storage/downloads" ] || fail "Ortak depolama bağlı değil. Önce termux-setup-storage çalıştır."
printf '\nATÖLYE360 yerel derleme ön kontrolü geçti.\n'
printf 'SDK: %s\n' "$SDK"
printf 'APK hedefi: %s/storage/downloads/ATOLYE360\n' "$HOME"
printf 'Termux ARM64 araçları: aapt2, aidl, zipalign, apksigner\n'
