#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const input = process.argv[2];
if (!input) {
  console.error('Kullanım: npm run build:android -- <ATOLYE360_BUILD_REQUEST.json>');
  process.exit(2);
}
const fail = (message) => { throw new Error(message); };
const statusPath = process.env.ATOLYE360_STATUS_FILE || path.resolve('build-status.json');
const setStatus = async (status, message = '', extra = {}) => {
  let previous = {};
  try { previous = JSON.parse(await fs.readFile(statusPath, 'utf8')); } catch {}
  const startedAt = previous.startedAt || Date.now();
  await fs.writeFile(statusPath, JSON.stringify({ ...previous, status, message, ...extra, startedAt, updatedAt: Date.now() }));
};

// Refresh this heartbeat during long npm, Expo and Gradle phases.
const heartbeat = setInterval(() => {
  fs.readFile(statusPath, 'utf8')
    .then(raw => {
      const current = JSON.parse(raw);
      if (['running', 'installing', 'prebuild', 'building'].includes(current.status)) {
        current.updatedAt = Date.now();
        return fs.writeFile(statusPath, JSON.stringify(current));
      }
    })
    .catch(() => {});
}, 15_000);
heartbeat.unref?.();
const run = (command, args, cwd, env = {}) => new Promise((resolve, reject) => {
  // Termux injects LD_PRELOAD for its shell environment; native NDK host tools
  // must not inherit it or the ARM64 clang linker can fail at startup.
  const childEnv = { ...process.env, ...env };
  delete childEnv.LD_PRELOAD;
  const child = spawn(command, args, { cwd, env: childEnv, stdio: 'inherit' });
  child.on('error', reject);
  child.on('close', code => code === 0 ? resolve() : reject(new Error(command + ' işlemi ' + code + ' koduyla bitti.')));
});
const safePath = (value) => {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes(String.fromCharCode(92)) ||
      value.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.env') ||
      ['.git','node_modules','.expo','.gradle'].includes(part))) return false;
  return true;
};
try {
  await setStatus('running', 'Derleme paketi okunuyor.');
  const raw = await fs.readFile(path.resolve(input), 'utf8');
  const request = JSON.parse(raw);
  if (request.format !== 'ATOLYE360_BUILD_REQUEST_V1' || request.target !== 'android') fail('Geçersiz ATÖLYE360 derleme paketi.');
  if (!['apk','aab'].includes(request.profile)) fail('Derleme profili apk veya aab olmalı.');
  if (!Array.isArray(request.files) || request.files.length < 2 || request.files.length > 400) fail('Dosya sayısı sınır dışında.');
  const root = path.resolve('atolye360-local-build', String(request.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, ''));
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  let total = 0;
  const seen = new Set();
  for (const file of request.files) {
    if (!safePath(file.path) || seen.has(file.path)) fail('Güvensiz veya yinelenen dosya yolu: ' + file.path);
    if (typeof file.content !== 'string') fail('Dosya içeriği geçersiz: ' + file.path);
    if (file.encoding !== undefined && file.encoding !== 'base64') fail('Desteklenmeyen dosya kodlaması: ' + file.path);
    const data = file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : Buffer.from(file.content, 'utf8');
    if (file.encoding === 'base64' && !['.png','.jpg','.jpeg','.webp','.gif','.ttf','.otf','.woff','.woff2','.mp4','.mov','.mp3','.wav','.pdf'].some(ext => file.path.toLowerCase().endsWith(ext))) fail('Bu ikili dosya türüne izin verilmiyor: ' + file.path);
    total += data.length;
    if (data.length > 2 * 1024 * 1024 || total > 15 * 1024 * 1024) fail('Paket boyutu sınırı aşıldı.');
    const target = path.resolve(root, file.path);
    if (!target.startsWith(root + path.sep)) fail('Dosya yolu çalışma klasörü dışına çıkıyor.');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data, { flag: 'wx' });
    seen.add(file.path);
  }
  if (!seen.has('package.json') || !seen.has('app.json')) fail('package.json ve app.json zorunludur.');
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const app = JSON.parse(await fs.readFile(path.join(root, 'app.json'), 'utf8'));
  if (!pkg.dependencies?.expo || !app.expo?.android?.package) fail('Expo bağımlılığı veya Android paket kimliği eksik.');
  if (!process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT) fail('ANDROID_HOME / ANDROID_SDK_ROOT tanımlı değil. Android SDK kurulumunu kontrol et.');
  if (!process.env.JAVA_HOME) console.warn('UYARI: JAVA_HOME tanımlı değil; sistem Java kurulumu kullanılacak.');
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const termuxPrefix = process.env.PREFIX;
  if (!termuxPrefix) throw new Error('Termux PREFIX ortam değişkeni bulunamadı.');
  await fs.access(path.join(sdkRoot, 'platforms', 'android-36', 'android.jar')).catch(() => {
    throw new Error('Android SDK Platform 36 bulunamadı.');
  });
  await fs.access(path.join(sdkRoot, 'build-tools', '36.0.0')).catch(() => {
    throw new Error('Android SDK Build Tools 36.0.0 bulunamadı.');
  });
  const aapt2 = path.join(termuxPrefix, 'bin', 'aapt2');
  try {
    await fs.access(aapt2);
    await run(aapt2, ['version'], root);
  } catch {
    throw new Error('Termux ARM64 aapt2 bulunamadı veya çalışmıyor. Termux içinde pkg install aapt2 komutunu çalıştır.');
  }
  for (const tool of ['aidl', 'zipalign']) {
    await fs.access(path.join(termuxPrefix, 'bin', tool)).catch(() => {
      throw new Error('Termux ' + tool + ' aracı bulunamadı. Gerekli Termux paketlerini kur.');
    });
  }
  console.log('\\nATÖLYE360 yerel derleme başladı: ' + (request.project?.name || 'Proje'));
  console.log('Kaynaklar bu cihazda işlenir; GitHub Actions veya uzak derleme sunucusu kullanılmaz.\\n');
  await setStatus('installing', 'Proje bağımlılıkları kuruluyor.');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await setStatus('prebuild', 'Android proje dosyaları hazırlanıyor.');
  const expoCli = path.join(root, 'node_modules', 'expo', 'bin', 'cli');
  await fs.access(expoCli).catch(() => {
    throw new Error('Expo CLI kurulamadı: node_modules/expo/bin/cli bulunamadı. npm install çıktısını build.log içinde kontrol et.');
  });
  await run(process.execPath, [expoCli, 'prebuild', '--platform', 'android', '--non-interactive'], root);
  const android = path.join(root, 'android');
  const buildToolsDir = path.join(sdkRoot, 'build-tools', '36.0.0');
  await fs.mkdir(buildToolsDir, { recursive: true });
  for (const tool of ['aapt2', 'aidl', 'zipalign', 'split-select']) {
    const nativeTool = path.join(termuxPrefix, 'bin', tool);
    const sdkTool = path.join(buildToolsDir, tool);
    try {
      await fs.access(nativeTool);
      await fs.rm(sdkTool, { force: true });
      await fs.symlink(nativeTool, sdkTool);
    } catch {}
  }
  // Samsung/Termux runs on ARM64. NDK r27 ships Linux x86_64 host tools only,
  // which cannot execute on this device. NDK r31 beta1 is the first official
  // Linux ARM64 host package; use its native host toolchain instead of spoofing
  // NDK clang with Termux's standalone Android-target clang.
  const ndkVersion = '31.0.16996043';
  const ndkDir = path.join(sdkRoot, 'ndk', ndkVersion);
  const ndkProperties = path.join(ndkDir, 'source.properties');
  const ndkHostBin = path.join(ndkDir, 'toolchains', 'llvm', 'prebuilt', 'linux-arm64', 'bin');
  const ndkClang = path.join(ndkHostBin, 'clang');
  const ndkCmakeToolchain = path.join(ndkDir, 'build', 'cmake', 'android.toolchain.cmake');
  let ndkReady = false;
  try {
    const metadata = await fs.readFile(ndkProperties, 'utf8');
    await fs.access(ndkClang);
    await fs.access(ndkCmakeToolchain);
    ndkReady = metadata.includes('31.0.16996043');
  } catch {}
  if (!ndkReady) {
    const archive = path.join(process.env.TMPDIR || '/data/data/com.termux/files/usr/tmp', 'android-ndk-r31-beta1-linux-arm64.zip');
    await fs.mkdir(path.dirname(archive), { recursive: true });
    console.log('Linux ARM64 host destekli Android NDK r31 beta1 indiriliyor (yaklaşık 687 MB).');
    await run('curl', ['-L', '--fail', '--retry', '3', '--output', archive,
      'https://dl.google.com/android/repository/android-ndk-r31-beta1-linux-arm64.zip'], root);
    await run('bash', ['-lc',
      'echo "be1d2d5505fcee614bb81e43b77abf06b8751be3  ' + archive + '" | sha1sum -c -'], root);
    const extractDir = path.join(path.dirname(archive), 'ndk-r31-extract');
    await fs.rm(extractDir, { recursive: true, force: true });
    await fs.mkdir(extractDir, { recursive: true });
    await run('unzip', ['-q', archive, '-d', extractDir], root);
    const extracted = path.join(extractDir, 'android-ndk-r31-beta1');
    await fs.access(path.join(extracted, 'toolchains', 'llvm', 'prebuilt', 'linux-arm64', 'bin', 'clang'));
    await fs.rm(ndkDir, { recursive: true, force: true });
    await fs.mkdir(path.dirname(ndkDir), { recursive: true });
    await fs.rename(extracted, ndkDir);
    await fs.rm(extractDir, { recursive: true, force: true });
    await fs.rm(archive, { force: true });
  }
  // Pin the same ARM64-host NDK version in every Gradle location.
  const appGradlePath = path.join(android, 'app', 'build.gradle');
  const rootGradlePath = path.join(android, 'build.gradle');
  let appGradleText = await fs.readFile(appGradlePath, 'utf8');
  let rootGradleText = await fs.readFile(rootGradlePath, 'utf8');

  // React Native's version catalog can trigger SDK Manager to reinstall its
  // default NDK (27.x), even when local.properties points at the ARM64 NDK.
  // Pin the catalog and app module before Gradle is allowed to start.
  const versionCatalogPath = path.join(root, 'node_modules', 'react-native', 'gradle', 'libs.versions.toml');
  let versionCatalogText = await fs.readFile(versionCatalogPath, 'utf8');
  if (/^ndkVersion\\s*=.*$/m.test(versionCatalogText)) {
    versionCatalogText = versionCatalogText.replace(/^ndkVersion\\s*=.*$/m, 'ndkVersion = "' + ndkVersion + '"');
  } else {
    throw new Error('React Native sürüm kataloğunda ndkVersion bulunamadı.');
  }
  await fs.writeFile(versionCatalogPath, versionCatalogText);

  // App module may contain a literal NDK version rather than using the root
  // extra property. Normalize either form to the verified ARM64 NDK.
  if (/ndkVersion\\s+rootProject\\.ext\\.ndkVersion/.test(appGradleText)) {
    appGradleText = appGradleText.replace(/ndkVersion\\s+rootProject\\.ext\\.ndkVersion/g, 'ndkVersion "' + ndkVersion + '"');
  } else if (/ndkVersion\\s+['"][^'"]+['"]/.test(appGradleText)) {
    appGradleText = appGradleText.replace(/ndkVersion\\s+['"][^'"]+['"]/g, 'ndkVersion "' + ndkVersion + '"');
  }
  await fs.writeFile(appGradlePath, appGradleText);

  // Expo's generated root build.gradle owns rootProject.ext.ndkVersion.
  const ndkAssignment = /\bndkVersion\s*=\s*['"][^'"]+['"]/;
  if (ndkAssignment.test(rootGradleText)) {
    rootGradleText = rootGradleText.replace(ndkAssignment, "ndkVersion = '" + ndkVersion + "'");
  } else {
    const extBlock = /ext\s*\{/;
    if (!extBlock.test(rootGradleText)) throw new Error('Gradle kök dosyasında ext bloğu bulunamadı; NDK sürümü güvenle sabitlenemedi.');
    rootGradleText = rootGradleText.replace(extBlock, "ext {\n        ndkVersion = '" + ndkVersion + "'");
  }
  // Expo modules core reads rootProject.ext.ndkPath directly. Point it
  // at the ARM64-host NDK instead of relying on legacy ndk.dir discovery.
  if (/ndkPath\\s*=/.test(rootGradleText)) {
    rootGradleText = rootGradleText.replace(/ndkPath\\s*=\\s*[^\\n]+/, "ndkPath = '" + ndkDir + "'");
  } else {
    rootGradleText = rootGradleText.replace(/ext\\s*\\{/, "ext {\\n        ndkPath = '" + ndkDir + "'");
  }
  await fs.writeFile(rootGradlePath, rootGradleText);

  // Android Gradle requires sdk.dir; ndk.dir alone is not sufficient.
  const localPropertiesPath = path.join(android, 'local.properties');
  const localProperties = await fs.readFile(localPropertiesPath, 'utf8').catch(() => '');
  const properties = new Map();
  for (const line of localProperties.split(/\r?\n/)) {
    const index = line.indexOf('=');
    if (index > 0 && !line.trimStart().startsWith('#')) properties.set(line.slice(0, index), line.slice(index + 1));
  }
  properties.set('sdk.dir', sdkRoot);
  properties.set('ndk.dir', ndkDir);
  await fs.writeFile(localPropertiesPath, [...properties].map(([key, value]) => key + '=' + value).join('\n') + '\n');

  // Fail before Gradle if Expo's settings plugin/autolinking was not generated.
  const settingsGradlePath = path.join(android, 'settings.gradle');
  const settingsGradleText = await fs.readFile(settingsGradlePath, 'utf8');
  if (!settingsGradleText.includes('expo-autolinking-settings') || !settingsGradleText.includes('useExpoModules')) {
    throw new Error('Expo autolinking yapılandırması settings.gradle içinde eksik. Prebuild çıktısı geçersiz; Gradle başlatılmadı.');
  }
  if (!rootGradleText.includes("ndkVersion = '" + ndkVersion + "'")) {
    throw new Error('Kök Gradle dosyasında NDK sürümü güncellenemedi.');
  }
  const gradleProperties = path.join(android, 'gradle.properties');
  let gradleConfig = await fs.readFile(gradleProperties, 'utf8').catch(() => '');
  const aaptOverride = 'android.aapt2FromMavenOverride=' + aapt2;
  if (/^android\.aapt2FromMavenOverride=.*$/m.test(gradleConfig)) {
    gradleConfig = gradleConfig.replace(/^android\.aapt2FromMavenOverride=.*$/m, aaptOverride);
  } else {
    gradleConfig += (gradleConfig.endsWith('\n') || !gradleConfig ? '' : '\n') + aaptOverride + '\n';
  }
  await fs.writeFile(gradleProperties, gradleConfig);
  const gradle = path.join(android, 'gradlew');
  await fs.access(gradle);
  await fs.chmod(gradle, 0o755);
  const task = request.profile === 'apk' ? ':app:assembleDebug' : ':app:bundleRelease';
  await setStatus('building', 'Gradle APK derlemesi çalışıyor.');
  await run('bash', [gradle, task, '--no-daemon'], android);
  const artifact = request.profile === 'apk'
    ? path.join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
    : path.join(android, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
  const stat = await fs.stat(artifact);
  if (!stat.isFile() || stat.size < 1024) fail('Derleme çıktısı geçersiz veya boş.');
  const ext = request.profile === 'apk' ? 'apk' : 'aab';
  const safeProject = String(request.project?.name || 'atolye360').replace(/[^a-zA-Z0-9_-]/g, '-');
  let outputDir = process.env.ATOLYE360_OUTPUT_DIR || path.join(process.env.HOME || process.cwd(), 'storage', 'downloads', 'ATOLYE360');
  try { await fs.mkdir(outputDir, { recursive: true }); }
  catch { outputDir = path.resolve('atolye360-output'); await fs.mkdir(outputDir, { recursive: true }); }
  const output = path.join(outputDir, request.profile === 'apk' ? 'ATOLYE360-latest.apk' : safeProject + '-' + Date.now() + '.' + ext);
  await fs.copyFile(artifact, output);
  await setStatus('success', 'APK başarıyla oluşturuldu.', { outputPath: output, sizeBytes: stat.size });
  console.log('\\nBAŞARILI: ' + output);
  console.log('ATÖLYE360 > Derleme Merkezi > APK dosyası seç ve içe aktar adımıyla APK uygulamaya geri alınabilir.');
  clearInterval(heartbeat);
} catch (error) {
  clearInterval(heartbeat);
  await setStatus('failed', error?.message || String(error)).catch(() => {});
  fail(error?.message || String(error));
}
