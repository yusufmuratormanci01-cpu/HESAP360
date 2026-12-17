import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, AppState, Pressable, StyleSheet, Text, View, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { requireNativeModule } from 'expo-modules-core';
import buildEngine from './build-local/build-engine.json';

type TermuxBridgeNative = {
  startBuild(requestJson: string, buildScript: string): Promise<{ status: string; workspacePath: string }>;
  getBuildStatus(): Promise<{ status: string; message: string; log: string; startedAt: number; updatedAt: number }>;
  collectApk(): Promise<string>;
};
const TermuxBridge = requireNativeModule<TermuxBridgeNative>('TermuxBridge');

function waitUntilAppIsActive(): Promise<void> {
  return new Promise(resolve => {
    const waitForResume = () => {
      if (AppState.currentState !== 'active') {
        const subscription = AppState.addEventListener('change', state => {
          if (state === 'active') {
            subscription.remove();
            setTimeout(waitForResume, 900);
          }
        });
        return;
      }
      setTimeout(() => {
        if (AppState.currentState === 'active') resolve();
        else waitForResume();
      }, 900);
    };
    waitForResume();
  });
}

async function startTermuxBuildInForeground(requestJson: string, script: string) {
  let lastError: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    await waitUntilAppIsActive();
    try {
      return await TermuxBridge.startBuild(requestJson, script);
    } catch (error: any) {
      lastError = error;
      const message = String(error?.message || error);
      const backgroundBlocked = /BackgroundServiceStartNotAllowedException|app is in background|background uid/i.test(message);
      if (!backgroundBlocked || attempt === 2) throw error;
    }
  }
  throw lastError || new Error('Termux servisi başlatılamadı.');
}

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string };
type BuildProfile = 'apk' | 'aab';
type SourceFile = { path: string; content: string; encoding?: 'base64' };
const SKIP = new Set(['node_modules','.git','.expo','.gradle','build','dist','coverage','android','ios']);
const MAX_FILES = 400;
const MAX_BYTES = 15 * 1024 * 1024;
const BINARY_EXTENSIONS = ['.png','.jpg','.jpeg','.webp','.gif','.ttf','.otf','.woff','.woff2','.mp4','.mov','.mp3','.wav','.pdf'];

function includePath(path: string) {
  const parts = path.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || SKIP.has(p) || p.startsWith('.env') || ['.npmrc','.pypirc','id_rsa','id_ed25519','credentials','secrets'].includes(p.toLowerCase()))) return false;
  const lower = path.toLowerCase();
  return !['.apk','.aab','.zip','.db','.sqlite','.keystore','.jks','.jar','.class','.so','.dex','.bin'].some(ext => lower.endsWith(ext));
}
async function collect(folder: string, prefix = ''): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  const names = await FileSystem.readDirectoryAsync(folder).catch(() => []);
  for (const name of names) {
    const path = prefix ? prefix + '/' + name : name;
    if (!includePath(path)) continue;
    const uri = folder + name;
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) continue;
    if (info.isDirectory) out.push(...await collect(uri + '/', path));
    else if (typeof info.size === 'number' && info.size <= 2 * 1024 * 1024) {
      const binary = BINARY_EXTENSIONS.some(ext => path.toLowerCase().endsWith(ext));
      const content = binary
        ? await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 })
        : await FileSystem.readAsStringAsync(uri);
      out.push({ path, content, ...(binary ? { encoding: 'base64' as const } : {}) });
      if (out.length > MAX_FILES) throw new Error('Proje 400 dosya sınırını aşıyor.');
    }
  }
  return out;
}
function validate(files: SourceFile[]) {
  const errors: string[] = [];
  const pkg = files.find(f => f.path === 'package.json');
  const app = files.find(f => f.path === 'app.json');
  if (!pkg) errors.push('package.json bulunamadı.');
  if (!app) errors.push('app.json bulunamadı.');
  let packageData: any = null, appData: any = null;
  try { if (pkg) packageData = JSON.parse(pkg.content); } catch { errors.push('package.json geçerli JSON değil.'); }
  try { if (app) appData = JSON.parse(app.content); } catch { errors.push('app.json geçerli JSON değil.'); }
  if (packageData && !packageData.dependencies?.expo) errors.push('package.json içinde Expo bağımlılığı tanımlı değil.');
  if (appData && !appData.expo?.android?.package) errors.push('app.json içinde Android paket kimliği eksik.');
  if (appData && !appData.expo?.version) errors.push('app.json içinde uygulama sürümü eksik.');
  return { errors, packageData, appData };
}
function inspectSources(files: SourceFile[]) {
  const errors: string[] = [], warnings: string[] = [];
  const paths = new Set(files.map(file => file.path));
  const extensions = ['.ts','.tsx','.js','.jsx','.json'];
  for (const file of files) {
    if (file.path.toLowerCase().endsWith('.json')) {
      try { JSON.parse(file.content); } catch { errors.push(file.path + ': JSON sözdizimi hatalı.'); }
    }
    if (!/\.(tsx?|jsx?)$/i.test(file.path)) continue;
    if (!file.content.trim()) { warnings.push(file.path + ': Dosya boş.'); continue; }
    if (/^(<<<<<<< |=======|>>>>>>> )/m.test(file.content)) errors.push(file.path + ': Çözülmemiş birleştirme işaretleri bulundu.');
    const importPattern = /(?:from\s*|import\s*)['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = importPattern.exec(file.content))) {
      const specifier = match[1] || match[2];
      if (!specifier?.startsWith('.') || specifier.startsWith('../')) continue;
      const base = file.path.includes('/') ? file.path.slice(0,file.path.lastIndexOf('/') + 1) + specifier : specifier;
      const candidates = [base,...extensions.map(ext => base + ext),...extensions.map(ext => base.replace(/\/$/,'') + '/index' + ext)];
      if (!candidates.some(candidate => paths.has(candidate))) warnings.push(file.path + ': Yerel import yolu doğrulanamadı: ' + specifier);
    }
  }
  return { errors, warnings };
}
function utf8Bytes(value: string) {
  return encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, 'U').length;
}
function safeArtifactName(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/^-+|-+$/g,'') || 'atolye360-output.apk';
}

const RAIN_COLUMNS = ['010101101001','101001011010','001101010110','110010101001','010110010101','101101001010','001011010110','110101001011','011010110100','100101101001'];

function MatrixRain() {
  const drops = useRef(RAIN_COLUMNS.map((_,i)=>new Animated.Value(-220 - (i%4)*90))).current;
  useEffect(() => {
    const loops = drops.map((drop,i) => Animated.loop(Animated.sequence([
      Animated.timing(drop,{toValue:520 + (i%3)*100,duration:5200 + (i%5)*1100,useNativeDriver:true}),
      Animated.timing(drop,{toValue:-220,duration:0,useNativeDriver:true})
    ])));
    loops.forEach(loop=>loop.start());
    return ()=>loops.forEach(loop=>loop.stop());
  },[drops]);
  return <View pointerEvents="none" style={s.rainLayer}>{drops.map((drop,i)=><Animated.Text key={i} style={[s.rainColumn,{left:`${i*10+1}%`,transform:[{translateY:drop}]}]}>{(RAIN_COLUMNS[i]+'\\n').repeat(9)}</Animated.Text>)}</View>;
}

export default function BuildCenter({ projects, root }: Props) {
  const [projectId, setProjectId] = useState('');
  const [profile, setProfile] = useState<BuildProfile>('apk');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<SourceFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [savedApk, setSavedApk] = useState<string | null>(null);
  const [termuxBuilding, setTermuxBuilding] = useState(false);
  const [termuxBuildStatus, setTermuxBuildStatus] = useState('');
  const [termuxBuildStartedAt, setTermuxBuildStartedAt] = useState(0);
  const [termuxBuildLog, setTermuxBuildLog] = useState('');
  const [clockNow, setClockNow] = useState(Date.now());
  const [buildHistory, setBuildHistory] = useState<number[]>([]);
  const historyUri = (FileSystem.documentDirectory || '') + 'atolye360/build-duration-history.json';
  const elapsedSeconds = termuxBuildStartedAt ? Math.max(0, Math.floor((clockNow - termuxBuildStartedAt) / 1000)) : 0;
  const averageSeconds = buildHistory.length ? Math.round(buildHistory.reduce((sum,n)=>sum+n,0) / buildHistory.length) : 0;
  const remainingSeconds = averageSeconds ? Math.max(0, averageSeconds - elapsedSeconds) : null;
  const formatDuration = (seconds:number) => { const m=Math.floor(seconds/60), s=seconds%60; return m ? `${m} dk ${s} sn` : `${s} sn`; };
  const selected = projects.find(p => p.id === projectId);

  useEffect(() => {
    TermuxBridge.getBuildStatus().then(result => {
      if (['running','installing','prebuild','building'].includes(result.status)) {
        setTermuxBuildStatus(result.status);
        setTermuxBuildLog(result.log || '');
        setTermuxBuildStartedAt(result.startedAt || Date.now());
        setTermuxBuilding(true);
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    FileSystem.readAsStringAsync(historyUri).then(raw => { const parsed=JSON.parse(raw); if(Array.isArray(parsed)) setBuildHistory(parsed.filter(n=>Number.isFinite(n)&&n>0).slice(-10)); }).catch(()=>{});
  }, []);

  useEffect(() => {
    if (!termuxBuilding) return;
    const timer=setInterval(()=>setClockNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  }, [termuxBuilding]);

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id);
    if (projectId && !projects.some(p => p.id === projectId)) setProjectId(projects[0]?.id || '');
  }, [projects, projectId]);

  const inspect = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const config = validate(collected), source = inspectSources(collected);
      const allErrors = [...config.errors,...source.errors];
      setFiles(collected); setErrors(allErrors); setWarnings(source.warnings);
      if (!allErrors.length) Alert.alert('Kaynak kontrolü tamamlandı', collected.length + ' dosya tarandı. ' + source.warnings.length + ' uyarı var. Bu işlem gerçek Android derlemesi değildir.');
    } catch (error: any) { setErrors([error?.message || 'Proje taranamadı.']); setWarnings([]); setFiles([]); }
    finally { setBusy(false); }
  };

  useEffect(() => { if (selected) inspect(); else { setFiles([]); setErrors([]); setWarnings([]); } }, [projectId]);

  const exportLocalPackage = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const config = validate(collected), source = inspectSources(collected);
      const allErrors = [...config.errors,...source.errors];
      setFiles(collected); setErrors(allErrors); setWarnings(source.warnings);
      if (allErrors.length) throw new Error(allErrors.join('\n'));
      const bytes = collected.reduce((sum,f) => sum + (f.encoding === 'base64' ? Math.floor(f.content.length * 3 / 4) : utf8Bytes(f.content)),0);
      if (bytes > MAX_BYTES) throw new Error('Derleme paketi 15 MB sınırını aşıyor.');
      const app = config.appData.expo;
      const body = {
        format:'ATOLYE360_BUILD_REQUEST_V1', id:Date.now().toString(36),
        createdAt:new Date().toISOString(), project:{id:selected.id,name:selected.name},
        target:'android', profile,
        app:{name:app.name,slug:app.slug,version:app.version,package:app.android.package,versionCode:app.android.versionCode || null},
        runtime:{node:'20',packageManager:'npm',framework:'expo'}, files:collected
      };
      const dir = (FileSystem.documentDirectory || '') + 'atolye360/build-requests/';
      await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
      const target = dir + safeArtifactName(selected.name) + '-' + Date.now() + '-BUILD_REQUEST.json';
      await FileSystem.writeAsStringAsync(target,JSON.stringify(body));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(target,{mimeType:'application/json',dialogTitle:'Yerel derleme paketini Termux ile paylaş'});
      else Alert.alert('Paket hazır',target);
      Alert.alert('Derleme paketi hazır','Kaynaklar telefonda paketlendi. Android derlemesi için aynı telefondaki Termux ortamında build-local/build.mjs çalıştırılır. GitHub hesabı veya bulut derlemesi gerekmez.');
    } catch (error: any) { Alert.alert('Paket oluşturulamadı',error?.message || 'Bilinmeyen hata.'); }
    finally { setBusy(false); }
  };


  const startTermuxBuild = async () => {
    if (!selected) return;
    if (Platform.OS !== 'android') {
      Alert.alert('Android gerekli', 'Yerel APK derlemesi yalnızca Android cihazda çalışır.');
      return;
    }
    setBusy(true);
    setErrors([]);
    setTermuxBuildLog('');
    setTermuxBuildStatus('starting');
    try {
      const collected = await collect(root + selected.id + '/');
      const config = validate(collected), source = inspectSources(collected);
      const allErrors = [...config.errors,...source.errors];
      setFiles(collected); setErrors(allErrors); setWarnings(source.warnings);
      if (allErrors.length) throw new Error(allErrors.join('\\n'));
      const bytes = collected.reduce((sum,f) => sum + (f.encoding === 'base64' ? Math.floor(f.content.length * 3 / 4) : utf8Bytes(f.content)),0);
      if (bytes > MAX_BYTES) throw new Error('Derleme paketi 15 MB sınırını aşıyor.');
      const app = config.appData.expo;
      const body = {
        format:'ATOLYE360_BUILD_REQUEST_V1', id:Date.now().toString(36),
        createdAt:new Date().toISOString(), project:{id:selected.id,name:selected.name},
        target:'android', profile:'apk',
        app:{name:app.name,slug:app.slug,version:app.version,package:app.android.package,versionCode:app.android.versionCode || null},
        runtime:{node:'20',packageManager:'npm',framework:'expo'}, files:collected
      };
      // Queue the Termux launch until Android confirms ATÖLYE360 is resumed.
      // Retry only the Android background-start rejection; never retry real build errors.
      setTermuxBuildStatus('waiting_for_foreground');
      const started = await startTermuxBuildInForeground(JSON.stringify(body), buildEngine.source);
      setTermuxBuildStatus(started.status);
      setTermuxBuildStartedAt(Date.now());
      setTermuxBuilding(true);
      Alert.alert('Yerel derleme başlatıldı', 'ATÖLYE360, derleme talebini aynı telefondaki Termux motoruna gönderdi. İşlem bitince APK otomatik olarak ATÖLYE360 içine alınacak.');
    } catch (error: any) {
      setTermuxBuildStatus('failed');
      Alert.alert('Yerel derleme başlatılamadı', error?.message || 'Termux bağlantısı kurulamadı.');
    } finally { setBusy(false); }
  };

  useEffect(() => {
    if (!termuxBuilding) return;
    let active = true;
    const poll = async () => {
      try {
        const result = await TermuxBridge.getBuildStatus();
        if (!active) return;
        setTermuxBuildStatus(result.status);
        setTermuxBuildLog(result.log || '');
        if (result.status === 'missing' && termuxBuildStartedAt > 0 && Date.now() - termuxBuildStartedAt > 60000 && !(result.log || '').trim()) {
          setTermuxBuilding(false);
          setTermuxBuildStartedAt(0);
          setTermuxBuildStatus('failed');
          Alert.alert('Termux başlatılamadı', 'Termux RUN_COMMAND servisi başlamadı. allow-external-apps=true ayarını, depolama iznini ve ATÖLYE360 komut iznini kontrol et.');
          return;
        }
        if (result.status === 'success') {
          const duration=Math.max(1,Math.floor((Date.now()-termuxBuildStartedAt)/1000));
          const next=[...buildHistory,duration].slice(-10);
          setBuildHistory(next);
          await FileSystem.makeDirectoryAsync((FileSystem.documentDirectory || '')+'atolye360/',{intermediates:true}).catch(()=>{});
          await FileSystem.writeAsStringAsync(historyUri,JSON.stringify(next)).catch(()=>{});
          const uri = await TermuxBridge.collectApk();
          if (!active) return;
          setSavedApk(uri);
          setTermuxBuilding(false);
          setTermuxBuildStartedAt(0);
          Alert.alert('APK hazır', 'APK dosyası otomatik olarak ATÖLYE360 içine alındı.');
        } else if (result.status === 'failed') {
          setTermuxBuilding(false);
          setTermuxBuildStartedAt(0);
          Alert.alert('Derleme başarısız', (result.message || 'Termux derleme hatası.') + (result.log ? '\\n\\n' + result.log.slice(-1800) : ''));
        }
      } catch (error: any) {
        if (!active) return;
        setTermuxBuildLog(error?.message || 'Derleme durumu okunamadı.');
      }
    };
    const timer = setInterval(poll, 3000);
    poll();
    return () => { active = false; clearInterval(timer); };
  }, [termuxBuilding, termuxBuildStartedAt, buildHistory]);

  const importApk = async () => {
    setBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type:['application/vnd.android.package-archive','application/octet-stream'],
        copyToCacheDirectory:true,
        multiple:false
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      if (!asset.name.toLowerCase().endsWith('.apk')) throw new Error('Seçilen dosya APK değil.');
      const info = await FileSystem.getInfoAsync(asset.uri);
      if (!info.exists || (typeof info.size === 'number' && info.size <= 0)) throw new Error('APK dosyası boş veya okunamıyor.');
      const dir = (FileSystem.documentDirectory || '') + 'atolye360/apk/';
      await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
      const target = dir + Date.now() + '-' + safeArtifactName(asset.name);
      await FileSystem.copyAsync({from:asset.uri,to:target});
      setSavedApk(target);
      Alert.alert('APK ATÖLYE360 içine alındı','Dosya uygulamanın kalıcı alanına kopyalandı. Şimdi Paylaş/Yükle ile Android paket yükleyicisine aktarabilirsin.');
    } catch (error: any) { Alert.alert('APK içe aktarılamadı',error?.message || 'Dosya okunamadı.'); }
    finally { setBusy(false); }
  };

  const shareApk = async () => {
    if (!savedApk) return;
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Bu cihazda dosya paylaşımı kullanılamıyor.');
      await Sharing.shareAsync(savedApk,{mimeType:'application/vnd.android.package-archive',dialogTitle:'APK dosyasını yükle veya paylaş'});
    } catch (error: any) { Alert.alert('APK açılamadı',error?.message || 'Dosya paylaşılamadı.'); }
  };

  const exportDiagnosticReport = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const config = validate(collected), source = inspectSources(collected);
      const report = {
        format:'ATOLYE360_DIAGNOSTIC_REPORT_V1',generatedAt:new Date().toISOString(),
        project:{id:selected.id,name:selected.name},
        summary:{scannedFiles:collected.length,errors:config.errors.length + source.errors.length,warnings:source.warnings.length},
        errors:[...config.errors,...source.errors],warnings:source.warnings,
        scannedPaths:collected.map(file=>file.path),
        note:'Bu statik kaynak taramasıdır; Android gerçek derleme sonucu değildir.'
      };
      const dir = (FileSystem.documentDirectory || '') + 'atolye360/reports/';
      await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
      const target = dir + 'ATOLYE360-RAPOR-' + Date.now() + '.json';
      await FileSystem.writeAsStringAsync(target,JSON.stringify(report,null,2));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(target,{mimeType:'application/json',dialogTitle:'Hata raporunu paylaş'});
      setFiles(collected); setErrors(report.errors); setWarnings(report.warnings);
    } catch (error: any) { Alert.alert('Rapor oluşturulamadı',error?.message || 'Bilinmeyen hata.'); }
    finally { setBusy(false); }
  };

  return (
    <View style={s.wrap}>
      <View style={s.hero}>
        <Text style={s.eyebrow}>◈ ATÖLYE360 · MATRIX BUILD SYSTEM</Text>\n        <Text style={s.heroCode}>01001000 01000001 01000011 01001011</Text>
        <Text style={s.title}>Android derleme merkezi</Text>
        <Text style={s.body}>Projeni telefonda kontrol et, derleme paketini Termux yerel motoruna gönder ve oluşan APK dosyasını yeniden ATÖLYE360 içine al.</Text>
      </View>
      <View style={s.card}>
        <Text style={s.reportTitle}>Yerel APK akışı</Text>
        <Text style={s.body}>Kaynak paketi cihazda hazırlanır. Termux içindeki yerel derleme motoru Android SDK ve JDK ile APK üretir. Proje kaynakları GitHub'a veya uzak derleme sunucusuna gönderilmez.</Text>
        <Text style={s.status}>Çıktı: APK · AAB (release imzalama ayarı gerekir)</Text>
      </View>
      <View style={s.card}>
        <Text style={s.label}>Proje</Text>
        {projects.map(p => <Pressable key={p.id} onPress={() => setProjectId(p.id)} style={[s.option,p.id === projectId && s.selected]}><Text style={s.optionText}>{p.id === projectId ? '●  ' : '○  '}{p.name}</Text></Pressable>)}
        <Text style={s.label}>Android paket türü</Text>
        <View style={s.row}>
          <Pressable onPress={() => setProfile('apk')} style={[s.profile,profile === 'apk' && s.profileActive]}><Text style={s.optionText}>APK · Telefona kur</Text></Pressable>
          <Pressable onPress={() => setProfile('aab')} style={[s.profile,profile === 'aab' && s.profileActive]}><Text style={s.optionText}>AAB · Play Store</Text></Pressable>
        </View>
        <Pressable style={[s.secondary,busy && s.disabled]} onPress={inspect} disabled={busy || !selected}><Text style={s.primaryText}>Projeyi kontrol et</Text></Pressable>
        <Pressable style={[s.secondary,busy && s.disabled]} onPress={exportDiagnosticReport} disabled={busy || !selected}><Text style={s.primaryText}>Hata raporunu dışa aktar</Text></Pressable>
        <View style={s.report}>
          <Text style={s.reportTitle}>Ön kontrol sonucu</Text>
          {errors.length ? errors.map((e,i)=><Text key={'e'+i} style={s.error}>• {e}</Text>) : <Text style={s.ok}>{files.length ? '✓ Kritik yerel kontrol hatası bulunmadı.' : 'Kontrol bekleniyor.'}</Text>}
          {warnings.map((w,i)=><Text key={'w'+i} style={s.body}>⚠ {w}</Text>)}
          <Text style={s.body}>{files.length} kaynak dosyası tarandı. JSON, proje ayarları, yerel import yolları ve birleştirme işaretleri kontrol edilir. Bu tarama tam TypeScript derlemesi değildir.</Text>
        </View>
        <Pressable style={[s.primary,(busy || termuxBuilding || !selected || errors.length > 0) && s.disabled]} onPress={startTermuxBuild} disabled={busy || termuxBuilding || !selected || errors.length > 0}>{busy ? <ActivityIndicator color="#FFF"/> : <Text style={s.primaryText}>ATÖLYE360 içinden APK derle</Text>}</Pressable>
        <Text style={s.body}>Derleme aynı telefondaki Termux ortamında çalışır. İlk kurulumda termux-setup-storage, allow-external-apps=true, ATÖLYE360 için RUN_COMMAND izni, Node.js 20+, JDK 17 ve ARM64 uyumlu Android SDK gerekir.</Text>
        <View style={s.consoleCard}>
          <Text style={s.consoleTitle}>DERLEME SÜRESİ TAHMİNİ</Text>
          <Text style={s.consoleMeta}>Geçen süre: {termuxBuildStartedAt ? formatDuration(elapsedSeconds) : 'Henüz başlamadı'}</Text>
          <Text style={s.consoleMeta}>Önceki başarılı derlemelerin ortalaması: {averageSeconds ? formatDuration(averageSeconds) : 'İlk başarılı derleme sonrası hesaplanacak'}</Text>
          <Text style={s.consoleStatus}>{termuxBuilding ? (remainingSeconds === null ? 'Kalan süre: İlk derleme olduğu için henüz hesaplanamıyor.' : `Tahmini kalan süre: ${formatDuration(remainingSeconds)} (geçmiş ortalamaya göre)`) : 'Tahmin, başarılı derlemelerden öğrenilir.'}</Text>
        </View>
        <View style={s.consoleCard}>
          <Text style={s.consoleTitle}>TERMUX CANLI KONSOL</Text>
          <Text style={s.consoleMeta}>Gerçek komut çıktısı · Son 12.000 karakter</Text>
          <Text selectable style={s.consoleText}>{termuxBuildLog || 'Termux çıktısı henüz alınmadı. Derleme başlatıldığında komutlar ve hata kayıtları burada görünecek.'}</Text>
          {termuxBuildStatus ? <Text style={s.consoleStatus}>Durum: {termuxBuildStatus}</Text> : null}
        </View>
        <Pressable style={[s.secondary,(busy || !selected || errors.length > 0) && s.disabled]} onPress={exportLocalPackage} disabled={busy || !selected || errors.length > 0}><Text style={s.primaryText}>Derleme paketini elle dışa aktar (yedek)</Text></Pressable>
      </View>
      <View style={s.card}>
        <Text style={s.reportTitle}>APK'yı ATÖLYE360'a al</Text>
        <Text style={s.body}>Termux derleme çıktısını veya başka bir APK dosyasını seç. ATÖLYE360 dosyayı kendi kalıcı alanına kopyalar. Yerel derleme tamamlandığında APK otomatik alınır.</Text>
        <Pressable style={[s.secondary,busy && s.disabled]} onPress={importApk} disabled={busy}><Text style={s.primaryText}>APK dosyası seç ve içe aktar</Text></Pressable>
        {savedApk ? <><Text style={s.ok}>✓ APK hazır: {savedApk.split('/').pop()}</Text><Pressable style={s.primary} onPress={shareApk}><Text style={s.primaryText}>APK'yı paylaş / yüklemeye aktar</Text></Pressable></> : null}
      </View>
      <Text style={s.foot}>Önemli: Android uygulama güvenlik sınırları nedeniyle derleme motoru ayrı bir Termux sürecinde çalışır. ATÖLYE360 kaynak paketini hazırlar ve APK çıktısını geri alır. İlk cihaz içi derleme, Termux üzerinde Android SDK/JDK kurulumundan sonra gerçek telefonda doğrulanmalıdır. Bu sürüm doğrudan tek dokunuşla derleme yaptığını iddia etmez.</Text>
    </View>
  );
}
const s = StyleSheet.create({
  wrap:{padding:16,paddingBottom:32,gap:13,backgroundColor:'#010603',flexGrow:1,overflow:'hidden'},
  rainLayer:{...StyleSheet.absoluteFillObject,overflow:'hidden',opacity:0.20},
  rainColumn:{position:'absolute',top:0,color:'#00FF66',fontSize:12,lineHeight:18,fontFamily:Platform.OS === 'android' ? 'monospace' : 'Courier',fontWeight:'700'},
  hudTop:{flexDirection:'row',justifyContent:'space-between',borderBottomWidth:1,borderColor:'#00A83B',paddingBottom:7,marginBottom:5},
  hudText:{color:'#00FF66',fontSize:8,fontWeight:'900',letterSpacing:1},
  heroCode:{color:'#00FF66',fontSize:8,fontFamily:Platform.OS === 'android' ? 'monospace' : 'Courier',opacity:0.75,letterSpacing:1},
  hero:{backgroundColor:'rgba(2,20,8,0.94)',borderRadius:4,padding:18,borderWidth:1,borderColor:'#00FF66',borderLeftWidth:3,borderRightWidth:3,gap:8,shadowColor:'#00FF66',shadowOpacity:0.3,shadowRadius:14,elevation:7},
  eyebrow:{color:'#00FF66',fontSize:10,fontWeight:'900',letterSpacing:1.4},
  title:{color:'#E8FFED',fontSize:23,fontWeight:'900',letterSpacing:0.5},
  body:{color:'#8ABF96',fontSize:11,lineHeight:17},
  card:{backgroundColor:'rgba(2,15,7,0.97)',borderRadius:5,padding:15,borderWidth:1,borderColor:'#087A2A',borderLeftWidth:2,gap:10,shadowColor:'#00FF66',shadowOpacity:0.12,shadowRadius:8,elevation:3},
  label:{color:'#D8E7F3',fontSize:12,fontWeight:'800'},
  option:{borderWidth:1,borderColor:'#34536D',borderRadius:9,padding:10},
  selected:{borderColor:'#00FF66',backgroundColor:'#153B58'},
  optionText:{color:'#D8E7F3',fontSize:11,fontWeight:'800'},
  row:{flexDirection:'row',gap:8,flexWrap:'wrap'},
  profile:{flex:1,borderWidth:1,borderColor:'#34536D',borderRadius:9,padding:11,alignItems:'center'},
  profileActive:{borderColor:'#00FF66',backgroundColor:'#153B58'},
  primary:{backgroundColor:'#008F32',borderRadius:10,padding:13,alignItems:'center',minHeight:44,justifyContent:'center'},
  secondary:{backgroundColor:'#24435E',borderRadius:10,padding:12,alignItems:'center',minHeight:42,justifyContent:'center'},
  primaryText:{color:'#FFF',fontSize:12,fontWeight:'900'},
  disabled:{opacity:0.45},
  report:{backgroundColor:'#020B06',borderRadius:10,padding:12,gap:6},
  reportTitle:{color:'#FFF',fontSize:13,fontWeight:'900'},
  consoleCard:{backgroundColor:'rgba(0,8,3,0.98)',borderRadius:3,padding:13,borderWidth:1,borderColor:'#00FF66',borderLeftWidth:3,gap:8,shadowColor:'#00FF66',shadowOpacity:0.28,shadowRadius:12,elevation:5},
  consoleTitle:{color:'#66FF99',fontSize:13,fontWeight:'900',letterSpacing:1},
  consoleMeta:{color:'#7F9BB1',fontSize:10},
  consoleText:{color:'#B8F7C4',fontSize:10,lineHeight:17,fontFamily:Platform.OS === 'android' ? 'monospace' : 'Courier'},
  consoleStatus:{color:'#8DD2FF',fontSize:11,fontWeight:'800'},
  error:{color:'#FFB6A8',fontSize:11,lineHeight:16},
  ok:{color:'#66FF99',fontSize:11,fontWeight:'800'},
  status:{color:'#8DD2FF',fontSize:10,fontWeight:'800'},
  foot:{color:'#728CA3',fontSize:10,lineHeight:16}
});
