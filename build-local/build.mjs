#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const input = process.argv[2];
if (!input) {
  console.error('Kullanım: npm run build:android -- <ATOLYE360_BUILD_REQUEST.json>');
  process.exit(2);
}
const fail = (message) => { console.error('HATA: ' + message); process.exit(1); };
const run = (command, args, cwd, env = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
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
  console.log('\\nATÖLYE360 yerel derleme başladı: ' + (request.project?.name || 'Proje'));
  console.log('Kaynaklar bu cihazda işlenir; GitHub Actions veya uzak derleme sunucusu kullanılmaz.\\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await run('npx', ['expo', 'prebuild', '--platform', 'android', '--non-interactive'], root);
  const android = path.join(root, 'android');
  const gradle = path.join(android, 'gradlew');
  await fs.access(gradle);
  await fs.chmod(gradle, 0o755);
  const task = request.profile === 'apk' ? ':app:assembleDebug' : ':app:bundleRelease';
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
  const output = path.join(outputDir, safeProject + '-' + Date.now() + '.' + ext);
  await fs.copyFile(artifact, output);
  console.log('\\nBAŞARILI: ' + output);
  console.log('ATÖLYE360 > Derleme Merkezi > APK dosyası seç ve içe aktar adımıyla APK uygulamaya geri alınabilir.');
} catch (error) {
  fail(error?.message || String(error));
}
