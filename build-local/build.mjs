#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const input = process.argv[2];
if (!input) {
  console.error('Kullanım: node build-local/build.mjs <ATOLYE360_BUILD_REQUEST.json>');
  process.exit(2);
}
const fail = (message) => { console.error('HATA: ' + message); process.exit(1); };
const run = (command, args, cwd, env) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
  child.on('error', reject);
  child.on('close', code => code === 0 ? resolve() : reject(new Error(command + ' işlemi ' + code + ' koduyla bitti.')));
});
const safePath = (value) => {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes('\\') ||
      value.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.env') ||
      ['.git','node_modules','.expo','.gradle'].includes(part))) return false;
  return true;
};
try {
  const raw = await fs.readFile(path.resolve(input), 'utf8');
  const request = JSON.parse(raw);
  if (request.format !== 'ATOLYE360_BUILD_REQUEST_V1' || request.target !== 'android') fail('Geçersiz ATÖLYE360 derleme paketi.');
  if (!['apk','aab'].includes(request.profile)) fail('Derleme profili apk veya aab olmalı.');
  if (!Array.isArray(request.files) || request.files.length < 1 || request.files.length > 400) fail('Dosya sayısı sınır dışında.');
  const root = path.resolve('atolye360-local-build', String(request.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, ''));
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  let total = 0;
  for (const file of request.files) {
    if (!safePath(file.path)) fail('Güvensiz dosya yolu: ' + file.path);
    if (typeof file.content !== 'string') fail('Dosya içeriği geçersiz: ' + file.path);
    const data = file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : Buffer.from(file.content, 'utf8');
    total += data.length;
    if (data.length > 2 * 1024 * 1024 || total > 15 * 1024 * 1024) fail('Paket boyutu sınırı aşıldı.');
    const target = path.resolve(root, file.path);
    if (!target.startsWith(root + path.sep)) fail('Dosya yolu çalışma klasörü dışına çıkıyor.');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
  }
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const app = JSON.parse(await fs.readFile(path.join(root, 'app.json'), 'utf8'));
  if (!pkg.dependencies?.expo || !app.expo?.android?.package) fail('Expo veya Android paket kimliği eksik.');
  console.log('\nATÖLYE360 yerel derleme başladı: ' + (request.project?.name || 'Proje'));
  console.log('Bu işlem aynı cihazdaki Termux ortamında çalışır; uzak sunucu kullanılmaz.\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  console.log('1/3 TypeScript ve Expo denetimi...');
  await run('npm', ['run', 'validate'], root);
  console.log('2/3 Android proje dosyaları hazırlanıyor...');
  await run('npx', ['expo', 'prebuild', '--platform', 'android', '--non-interactive'], root);
  const android = path.join(root, 'android');
  if (request.profile === 'apk') {
    await run('./gradlew', [':app:assembleDebug'], android, { ANDROID_HOME: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT });
  } else {
    await run('./gradlew', [':app:bundleRelease'], android, { ANDROID_HOME: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT });
  }
  const ext = request.profile === 'apk' ? 'apk' : 'aab';
  const artifact = path.join(android, 'app', 'build', 'outputs', request.profile === 'apk' ? 'apk/debug/app-debug.apk' : 'bundle/release/app-release.aab');
  await fs.access(artifact);
  const outputDir = path.resolve('atolye360-output');
  await fs.mkdir(outputDir, { recursive: true });
  const output = path.join(outputDir, (request.project?.name || 'atolye360').replace(/[^a-zA-Z0-9_-]/g, '-') + '-' + Date.now() + '.' + ext);
  await fs.copyFile(artifact, output);
  console.log('\nBAŞARILI: ' + output);
} catch (error) {
  fail(error?.message || String(error));
}
