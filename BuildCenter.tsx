import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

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
  const errors: string[] = [];
  const warnings: string[] = [];
  const paths = new Set(files.map(file => file.path));
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.json'];
  const sourceFiles = files.filter(file => /\.(tsx?|jsx?)$/i.test(file.path));
  for (const file of files) {
    if (file.path.toLowerCase().endsWith('.json')) {
      try { JSON.parse(file.content); } catch { errors.push(file.path + ': JSON sözdizimi hatalı.'); }
    }
  }
  for (const file of sourceFiles) {
    if (!file.content.trim()) { warnings.push(file.path + ': Dosya boş.'); continue; }
    if (/^(<<<<<<< |=======|>>>>>>> )/m.test(file.content)) errors.push(file.path + ': Çözülmemiş Git birleştirme işaretleri bulundu.');
    const importPattern = /(?:from\s*|import\s*)['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = importPattern.exec(file.content))) {
      const specifier = match[1] || match[2];
      if (!specifier?.startsWith('.') || specifier.startsWith('../')) continue;
      const base = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/') + 1) + specifier : specifier;
      const candidates = [base, ...extensions.map(ext => base + ext), ...extensions.map(ext => base.replace(/\/$/, '') + '/index' + ext)];
      if (!candidates.some(candidate => paths.has(candidate))) warnings.push(file.path + ': Yerel import dosyası bulunamadı veya yol takma adı kullanılıyor: ' + specifier);
    }
    if (/\b(TODO|FIXME|HACK)\b/.test(file.content)) warnings.push(file.path + ': Tamamlanmamış TODO/FIXME notu var.');
  }
  return { errors, warnings };
}

export default function BuildCenter({ projects, root }: Props) {
  const [projectId, setProjectId] = useState('');
  const [profile, setProfile] = useState<BuildProfile>('apk');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<SourceFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const selected = projects.find(p => p.id === projectId);

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id);
    if (projectId && !projects.some(p => p.id === projectId)) setProjectId(projects[0]?.id || '');
  }, [projects, projectId]);

  const inspect = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const result = validate(collected);
      const sourceResult = inspectSources(collected);
      const allErrors = [...result.errors, ...sourceResult.errors];
      setFiles(collected); setErrors(allErrors); setWarnings(sourceResult.warnings);
      if (!allErrors.length) Alert.alert('Kaynak taraması tamamlandı', collected.length + ' dosya tarandı. ' + sourceResult.warnings.length + ' uyarı bulundu. Bu kontrol tam derleme testi değildir.');
    } catch (error: any) { setErrors([error?.message || 'Proje taranamadı.']); setWarnings([]); setFiles([]); }
    finally { setBusy(false); }
  };

  useEffect(() => { if (selected) inspect(); else { setFiles([]); setErrors([]); } }, [projectId]);

  const createMissingProjectConfig = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const folder = root + selected.id + '/';
      await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
      const pkgUri = folder + 'package.json';
      const appUri = folder + 'app.json';
      const pkgInfo = await FileSystem.getInfoAsync(pkgUri);
      const appInfo = await FileSystem.getInfoAsync(appUri);
      if (!pkgInfo.exists) {
        const packageConfig = {
          name: 'atolye360-project',
          version: '1.0.0',
          private: true,
          main: 'node_modules/expo/AppEntry.js',
          scripts: { start: 'expo start', android: 'expo start --android', typecheck: 'tsc --noEmit' },
          dependencies: {
            expo: '~54.0.0', 'expo-status-bar': '~3.0.2', 'expo-sqlite': '~16.0.9',
            'expo-file-system': '~19.0.17', 'expo-sharing': '~14.0.7',
            'expo-document-picker': '~14.0.7', react: '19.1.0', 'react-native': '0.81.5',
            'react-native-safe-area-context': '~5.6.0', 'expo-secure-store': '~15.0.7',
            'react-native-webview': '13.15.0'
          },
          devDependencies: { '@types/react': '~19.1.10', typescript: '~5.9.2' }
        };
        await FileSystem.writeAsStringAsync(pkgUri, JSON.stringify(packageConfig, null, 2));
      }
      if (!appInfo.exists) {
        const appConfig = {
          expo: {
            name: selected.name, slug: selected.id.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
            version: '1.0.0', orientation: 'portrait', userInterfaceStyle: 'dark',
            android: { package: 'com.atolye360.project', versionCode: 1 }
          }
        };
        await FileSystem.writeAsStringAsync(appUri, JSON.stringify(appConfig, null, 2));
      }
      Alert.alert('Proje yapılandırıldı', 'Eksik proje ayar dosyaları oluşturuldu. Şimdi projeyi yeniden kontrol ediyorum.');
      const collected = await collect(folder);
      const result = validate(collected);
      const sourceResult = inspectSources(collected);
      setFiles(collected);
      setErrors([...result.errors, ...sourceResult.errors]);
      setWarnings(sourceResult.warnings);
    } catch (error: any) {
      Alert.alert('Yapılandırma oluşturulamadı', error?.message || 'Bilinmeyen hata.');
    } finally { setBusy(false); }
  };

  const exportLocalPackage = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const result = validate(collected);
      const sourceResult = inspectSources(collected);
      const allErrors = [...result.errors, ...sourceResult.errors];
      setFiles(collected); setErrors(allErrors); setWarnings(sourceResult.warnings);
      if (allErrors.length) throw new Error(allErrors.join('\\n'));
      const bytes = collected.reduce((sum, f) => sum + (f.encoding === 'base64' ? Math.floor(f.content.length * 3 / 4) : unescape(encodeURIComponent(f.content)).length), 0);
      if (bytes > MAX_BYTES) throw new Error('Derleme paketi 15 MB sınırını aşıyor.');
      const app = result.appData.expo;
      const body = {
        format: 'ATOLYE360_BUILD_REQUEST_V1', id: Date.now().toString(36),
        createdAt: new Date().toISOString(), project: { id: selected.id, name: selected.name },
        target: 'android', profile,
        app: { name: app.name, slug: app.slug, version: app.version, package: app.android.package, versionCode: app.android.versionCode || null },
        runtime: { node: '20', packageManager: 'npm', framework: 'expo' }, files: collected
      };
      const dir = (FileSystem.cacheDirectory || FileSystem.documentDirectory || '') + 'atolye360/';
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      const target = dir + 'ATOLYE360_BUILD_REQUEST.json';
      await FileSystem.writeAsStringAsync(target, JSON.stringify(body));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(target, { mimeType: 'application/json', dialogTitle: 'Kaynak paketini paylaş' });
      } else {
        Alert.alert('Paket hazır', target);
      }
    } catch (error: any) { Alert.alert('Paket oluşturulamadı', error?.message || 'Bilinmeyen hata.'); }
    finally { setBusy(false); }
  };

  const exportDiagnosticReport = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const config = validate(collected);
      const source = inspectSources(collected);
      const report = {
        format: 'ATOLYE360_DIAGNOSTIC_REPORT_V1',
        generatedAt: new Date().toISOString(),
        project: { id: selected.id, name: selected.name },
        summary: { scannedFiles: collected.length, errors: config.errors.length + source.errors.length, warnings: source.warnings.length },
        errors: [...config.errors, ...source.errors],
        warnings: source.warnings,
        scannedPaths: collected.map(file => file.path),
        note: 'Bu statik kaynak taramasıdır; Android gerçek derleme sonucu değildir.'
      };
      const dir = (FileSystem.cacheDirectory || FileSystem.documentDirectory || '') + 'atolye360/reports/';
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      const target = dir + 'ATOLYE360-RAPOR-' + Date.now() + '.json';
      await FileSystem.writeAsStringAsync(target, JSON.stringify(report, null, 2));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(target, { mimeType: 'application/json', dialogTitle: 'Hata raporunu paylaş' });
      else Alert.alert('Rapor hazır', target);
      setFiles(collected); setErrors(report.errors); setWarnings(report.warnings);
    } catch (error: any) { Alert.alert('Rapor oluşturulamadı', error?.message || 'Bilinmeyen hata.'); }
    finally { setBusy(false); }
  };

  return (
    <View style={s.wrap}>
      <View style={s.hero}>
        <Text style={s.eyebrow}>ATÖLYE360 · CLOUD BUILD</Text>
        <Text style={s.title}>Android derleme merkezi</Text>
        <Text style={s.body}>GitHub branch'indeki ATÖLYE360 uygulaması GitHub Actions ile derlenir. Telefonda oluşturduğun ayrı projeler henüz otomatik olarak GitHub'a aktarılmaz.</Text>
      </View>
      <View style={s.card}>
        <Text style={s.reportTitle}>Bulut derleme durumu</Text>
        <Text style={s.body}>Bu sürümde Android derlemesi GitHub Actions üzerinde yapılır. Telefon içi bağımsız derleme motoru henüz uygulamaya dahil edilmemiştir.</Text>
        <Text style={s.status}>GitHub Actions: APK + AAB</Text>
        <Text style={s.body}>APK/AAB çıktıları Actions çalışma kaydında saklanır. Seçili yerel proje için derleme başlatmadan önce kaynaklarının GitHub'a aktarılması gerekir; bu otomatik aktarım henüz bağlı değildir.</Text>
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
        <Pressable style={[s.secondary,busy && s.disabled]} onPress={exportDiagnosticReport} disabled={busy || !selected}><Text style={s.primaryText}>Hata raporunu dışa aktar ve paylaş</Text></Pressable>
        {errors.some(e => e === 'package.json bulunamadı.' || e === 'app.json bulunamadı.') ? (
          <Pressable style={[s.secondary,busy && s.disabled]} onPress={createMissingProjectConfig} disabled={busy || !selected}>
            <Text style={s.primaryText}>Eksik proje dosyalarını oluştur</Text>
          </Pressable>
        ) : null}
        <View style={s.report}>
          <Text style={s.reportTitle}>Ön kontrol sonucu</Text>
          {errors.length ? errors.map((e,i)=><Text key={'e'+i} style={s.error}>• {e}</Text>) : <Text style={s.ok}>{files.length ? '✓ Kritik yerel kontrol hatası bulunmadı.' : 'Kontrol bekleniyor.'}</Text>}
          {warnings.map((w,i)=><Text key={'w'+i} style={s.body}>⚠ {w}</Text>)}
          <Text style={s.body}>{files.length} kaynak dosyası tarandı. JSON, temel proje ayarları, yerel import yolları ve birleştirme işaretleri kontrol edilir. Bu tarama TypeScript derleyicisinin yerini tutmaz.</Text>
        </View>
        <Pressable style={[s.primary,(busy || !selected || errors.length > 0) && s.disabled]} onPress={exportLocalPackage} disabled={busy || !selected || errors.length > 0}>{busy ? <ActivityIndicator color="#FFF"/> : <Text style={s.primaryText}>Yerel derleme paketini dışa aktar</Text>}</Pressable>
      </View>
      <Text style={s.foot}>APK profili test amaçlı debug APK üretir. AAB için release imzalama ayrıca kurulmalıdır. Telefon içi derleme motoru ve yerel projeyi GitHub'a otomatik aktarma bu sürümde henüz mevcut değildir. APK/AAB çıktıları GitHub Actions ile üretilir.</Text>
    </View>
  );
}
const s = StyleSheet.create({
  wrap:{padding:16,paddingBottom:32,gap:13,backgroundColor:'#071B30',flexGrow:1},
  hero:{backgroundColor:'#123451',borderRadius:18,padding:18,borderWidth:1,borderColor:'#244C6C',gap:8},
  eyebrow:{color:'#69C5FF',fontSize:10,fontWeight:'900',letterSpacing:1.4},
  title:{color:'#FFF',fontSize:23,fontWeight:'900'},
  body:{color:'#91A9BD',fontSize:11,lineHeight:17},
  card:{backgroundColor:'#102B46',borderRadius:16,padding:15,borderWidth:1,borderColor:'#1D3D58',gap:10},
  label:{color:'#D8E7F3',fontSize:12,fontWeight:'800'},
  option:{borderWidth:1,borderColor:'#34536D',borderRadius:9,padding:10},
  selected:{borderColor:'#69C5FF',backgroundColor:'#153B58'},
  optionText:{color:'#D8E7F3',fontSize:11,fontWeight:'800'},
  row:{flexDirection:'row',gap:8,flexWrap:'wrap'},
  profile:{flex:1,borderWidth:1,borderColor:'#34536D',borderRadius:9,padding:11,alignItems:'center'},
  profileActive:{borderColor:'#69C5FF',backgroundColor:'#153B58'},
  primary:{backgroundColor:'#176A99',borderRadius:10,padding:13,alignItems:'center',minHeight:44,justifyContent:'center'},
  secondary:{backgroundColor:'#24435E',borderRadius:10,padding:12,alignItems:'center',minHeight:42,justifyContent:'center'},
  primaryText:{color:'#FFF',fontSize:12,fontWeight:'900'},
  disabled:{opacity:0.45},
  input:{backgroundColor:'#091F34',borderColor:'#34536D',borderWidth:1,borderRadius:9,padding:12,color:'#FFF',fontSize:12},
  report:{backgroundColor:'#0B2239',borderRadius:10,padding:12,gap:6},
  reportTitle:{color:'#FFF',fontSize:13,fontWeight:'900'},
  error:{color:'#FFB6A8',fontSize:11,lineHeight:16},
  ok:{color:'#8DE2BD',fontSize:11,fontWeight:'800'},
  job:{paddingVertical:9,borderBottomWidth:1,borderBottomColor:'#24445E'},
  status:{color:'#8DD2FF',fontSize:10,fontWeight:'800'},
  smallButton:{backgroundColor:'#24435E',paddingVertical:8,paddingHorizontal:10,borderRadius:8},
  smallText:{color:'#D8E7F3',fontSize:10,fontWeight:'800'},
  foot:{color:'#728CA3',fontSize:10,lineHeight:16}
});
