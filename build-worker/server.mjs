import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.PORT || 8787);
const TOKEN = process.env.ATOLYE360_WORKER_TOKEN || '';
const ROOT = process.env.JOBS_DIR || '/srv/worker/jobs';
const MAX_BODY = 24 * 1024 * 1024;
const MAX_FILES = 400;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 15 * 1024 * 1024;
const JOB_TIMEOUT_MS = 30 * 60 * 1000;
const jobs = new Map();
let queue = Promise.resolve();

if (TOKEN.length < 32) {
  console.error('ATOLYE360_WORKER_TOKEN must be a random secret of at least 32 characters.');
  process.exit(1);
}

function safeEqual(a, b) {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function auth(req) {
  const value = req.headers.authorization || '';
  return value.startsWith('Bearer ') && safeEqual(value.slice(7), TOKEN);
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Request body too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function safeFilePath(value) {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false;
  const parts = value.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.startsWith('.env') || ['node_modules','.git','.expo','.gradle','build','dist','android','ios','.npmrc','.pypirc','id_rsa','id_ed25519','credentials','secrets'].includes(p.toLowerCase()))) return false;
  const lower = value.toLowerCase();
  return !['.apk','.aab','.zip','.db','.sqlite','.keystore','.jks','.jar','.class','.so','.dex','.bin'].some(ext => lower.endsWith(ext));
}
function run(command, args, cwd, env, logFile, timeout = JOB_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, shell: false, stdio: ['ignore','pipe','pipe'] });
    let tail = '';
    const append = data => {
      const text = data.toString();
      tail = (tail + text).slice(-24000);
      void fs.appendFile(logFile, text).catch(() => {});
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(tail);
      else reject(new Error(command + ' exited with code ' + code + '\n' + tail.slice(-6000)));
    });
  });
}
async function executeJob(job) {
  const work = path.join(ROOT, job.id);
  const log = path.join(work, 'build.log');
  try {
    job.status = 'running'; job.startedAt = new Date().toISOString();
    await fs.mkdir(work, { recursive: true });
    for (const file of job.request.files) {
      const destination = path.resolve(work, file.path);
      if (!destination.startsWith(work + path.sep)) throw new Error('Unsafe file path rejected.');
      await fs.mkdir(path.dirname(destination), { recursive: true });
      if (file.encoding === 'base64') await fs.writeFile(destination, Buffer.from(file.content, 'base64'), { flag: 'wx' });
      else await fs.writeFile(destination, file.content, { encoding: 'utf8', flag: 'wx' });
    }
    // Never pass the worker's bearer token or host environment into untrusted project build scripts.
    const env = {
      PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      HOME: '/tmp', TMPDIR: '/tmp', LANG: 'C.UTF-8',
      ANDROID_HOME: '/opt/android-sdk', ANDROID_SDK_ROOT: '/opt/android-sdk',
      JAVA_HOME: '/usr/lib/jvm/java-17-openjdk-amd64',
      CI: '1', EXPO_NO_TELEMETRY: '1', npm_config_audit: 'false', npm_config_fund: 'false'
    };
    await run('npm', ['install','--no-audit','--no-fund'], work, env, log, 12 * 60 * 1000);
    await run('npx', ['expo','prebuild','--platform','android','--non-interactive'], work, env, log, 8 * 60 * 1000);
    const gradle = path.join(work, 'android', 'gradlew');
    if (!existsSync(gradle)) throw new Error('Expo prebuild did not create the Android Gradle wrapper.');
    await fs.chmod(gradle, 0o755);
    const task = job.request.profile === 'apk' ? ':app:assembleDebug' : ':app:bundleRelease';
    await run(gradle, [task,'--no-daemon','--stacktrace'], path.join(work,'android'), env, log, 20 * 60 * 1000);
    const artifact = job.request.profile === 'apk'
      ? path.join(work,'android','app','build','outputs','apk','debug','app-debug.apk')
      : path.join(work,'android','app','build','outputs','bundle','release','app-release.aab');
    if (!existsSync(artifact)) throw new Error('Build finished but the expected artifact was not found.');
    const stat = await fs.stat(artifact);
    job.status = 'succeeded'; job.artifactPath = artifact; job.artifactBytes = stat.size;
    job.completedAt = new Date().toISOString();
  } catch (error) {
    job.status = 'failed'; job.error = String(error?.message || error).slice(0, 8000);
    job.completedAt = new Date().toISOString();
  }
  delete job.request;
}
function publicJob(job) {
  const { request, artifactPath, ...safe } = job;
  return safe;
}
async function handle(req, res) {
  if (!auth(req)) return send(res, 401, { error: 'Unauthorized' });
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, service: 'ATOLYE360 Build Worker' });
  if (req.method === 'POST' && url.pathname === '/v1/builds') {
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, 400, { error: e.message }); }
    if (body?.format !== 'ATOLYE360_BUILD_REQUEST_V1' || body?.target !== 'android' || !['apk','aab'].includes(body.profile) || !Array.isArray(body.files)) return send(res, 400, { error: 'Invalid ATOLYE360 build request.' });
    if (body.files.length < 1 || body.files.length > MAX_FILES) return send(res, 400, { error: 'Invalid file count.' });
    let total = 0; const seen = new Set();
    for (const file of body.files) {
      if (!safeFilePath(file?.path) || typeof file.content !== 'string' || seen.has(file.path)) return send(res, 400, { error: 'Unsafe, duplicate, or invalid file entry.' });
      if (file.encoding !== undefined && file.encoding !== 'base64') return send(res, 400, { error: 'Unsupported file encoding.' });
      if (file.encoding === 'base64' && (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content) || !['.png','.jpg','.jpeg','.webp','.gif','.ttf','.otf','.woff','.woff2','.mp4','.mov','.mp3','.wav','.pdf'].some(ext => file.path.toLowerCase().endsWith(ext)))) return send(res, 400, { error: 'Invalid binary asset.' });
      const bytes = file.encoding === 'base64' ? Buffer.from(file.content, 'base64').length : Buffer.byteLength(file.content, 'utf8');
      if (bytes > MAX_FILE_BYTES) return send(res, 413, { error: 'A source file exceeds the size limit.' });
      total += bytes; seen.add(file.path);
      if (total > MAX_TOTAL_BYTES) return send(res, 413, { error: 'Build source exceeds the size limit.' });
    }
    if (!seen.has('package.json') || !seen.has('app.json')) return send(res, 400, { error: 'package.json and app.json are required.' });
    if ([...jobs.values()].filter(job => ['queued','running'].includes(job.status)).length >= 2) return send(res, 429, { error: 'Build queue is full. Try again later.' });
    const id = randomUUID();
    const job = { id, status: 'queued', profile: body.profile, projectName: String(body.project?.name || 'Project').slice(0,100), createdAt: new Date().toISOString(), files: body.files.length, request: body };
    jobs.set(id, job);
    queue = queue.then(() => executeJob(job)).catch(error => { job.status='failed'; job.error=String(error); });
    return send(res, 202, publicJob(job));
  }
  const match = url.pathname.match(/^\/v1\/builds\/([a-f0-9-]+)(\/artifact)?$/);
  if (req.method === 'GET' && match) {
    const job = jobs.get(match[1]);
    if (!job) return send(res, 404, { error: 'Build job not found.' });
    if (match[2] === '/artifact') {
      if (job.status !== 'succeeded' || !job.artifactPath) return send(res, 409, { error: 'Artifact is not ready.' });
      const data = await fs.readFile(job.artifactPath);
      res.writeHead(200, { 'content-type': job.profile === 'apk' ? 'application/vnd.android.package-archive' : 'application/octet-stream', 'content-length': data.length, 'content-disposition': 'attachment; filename="atolye360-' + job.profile + '"', 'cache-control': 'no-store' });
      return res.end(data);
    }
    return send(res, 200, publicJob(job));
  }
  return send(res, 404, { error: 'Not found.' });
}
await fs.mkdir(ROOT, { recursive: true });
http.createServer((req,res) => { handle(req,res).catch(error => send(res,500,{error:'Internal worker error',detail:String(error?.message || error)})); }).listen(PORT,'0.0.0.0',() => console.log('ATOLYE360 Build Worker listening on ' + PORT));
