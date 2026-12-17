import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string };
type BuildProfile = 'apk' | 'aab';
type BuildJob = { id: string; projectName: string; profile: BuildProfile; createdAt: string; status: 'prepared'; files: number; bytes: number };
type SourceFile = { path: string; content: string };

const BUILD_ROOT = (FileSystem.documentDirectory || '') + 'atolye360/builds/';
const SKIP = new Set(['node_modules','.git','.expo','.gradle','build','dist','coverage','android','ios']);
const MAX_FILES = 400;
const MAX_BYTES = 15 * 1024 * 1024;

function includePath(path: string) {
  const parts = path.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || SKIP.has(p) || p.startsWith('.env'))) return false;
  const lower = path.toLowerCase();
  return !['.apk','.aab','.zip','.png','.jpg','.jpeg','.webp','.gif','.pdf','.db','.sqlite','.keystore','.jks','.mp4','.mov','.mp3','.jar','.class','.so','.dex','.bin'].some(ext => lower.endsWith(ext));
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
      out.push({ path, content: await FileSystem.readAsStringAsync(uri) });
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
  if (packageData && !packageData.dependencies?.expo) errors.push('package.json içinde Expo bağımlılığı tanımlı değil; bu proje için Expo tabanlı derleme profili henüz desteklenmiyor.');
  if (appData && !appData.expo?.android?.package) errors.push('app.json içinde Android paket kimliği (expo.android.package) eksik.');
  if (appData && !appData.expo?.version) errors.push('app.json içinde uygulama sürümü eksik.');
  return { errors, packageData, appData };
}

export default function BuildCenter({ projects, root }: Props) {
  const [projectId, setProjectId] = useState('');
  const [profile, setProfile] = useState<BuildProfile>('apk');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<SourceFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [jobs, setJobs] = useState<BuildJob[]>([]);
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
      setFiles(collected);
      setErrors(result.errors);
      if (!result.errors.length) Alert.alert('Ön kontrol tamamlandı', collected.length + ' kaynak dosyası derleme paketi için uygun. Henüz APK üretilmedi.');
    } catch (error: any) {
      setErrors([error?.message || 'Proje taranamadı.']);
      setFiles([]);
    } finally { setBusy(false); }
  };

  useEffect(() => { if (selected) inspect(); else { setFiles([]); setErrors([]); } }, [projectId]);

  const prepareBuild = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const result = validate(collected);
      setFiles(collected);
      setErrors(result.errors);
      if (result.errors.length) throw new Error(result.errors.join('\n'));
      const bytes = collected.reduce((sum, f) => sum + unescape(encodeURIComponent(f.content)).length, 0);
      if (bytes > MAX_BYTES) throw new Error('Derleme paketi 15 MB sınırını aşıyor.');
      const app = result.appData.expo;
      const createdAt = new Date().toISOString();
      const id = Date.now().toString(36);
      const manifest = {
        format: 'ATOLYE360_BUILD_REQUEST_V1',
        id, createdAt,
        project: { id: selected.id, name: selected.name },
        target: 'android', profile,
        app: { name: app.name, slug: app.slug, version: app.version, package: app.android.package, versionCode: app.android.versionCode || null },
        runtime: { node: '20', packageManager: 'npm', framework: 'expo', note: 'Build request schema; requires a compatible remote or local build worker.' },
        files: collected
      };
      await FileSystem.makeDirectoryAsync(BUILD_ROOT, { intermediates: true });
      const path = BUILD_ROOT + 'atolye360-build-' + id + '.json';
      await FileSystem.writeAsStringAsync(path, JSON.stringify(manifest));
      const job: BuildJob = { id, projectName: selected.name, profile, createdAt, status: 'prepared', files: collected.length, bytes };
      const historyPath = BUILD_ROOT + 'history.json';
      const old = await FileSystem.readAsStringAsync(historyPath).catch(() => '[]');
      const history = JSON.parse(old);
      history.unshift(job);
      await FileSystem.writeAsStringAsync(historyPath, JSON.stringify(history.slice(0, 30), null, 2));
      setJobs(history.slice(0, 30));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path, { mimeType: 'application/json', dialogTitle: 'ATÖLYE360 derleme isteğini paylaş' });
      Alert.alert('Derleme paketi hazır', 'Proje kontrol edildi ve derleme isteği oluşturuldu. Bu işlem henüz APK/AAB üretmez; paketi çalıştıracak bağımsız derleme sunucusu sonraki aşamadır.');
    } catch (error: any) {
      Alert.alert('Derleme hazırlanamadi', error?.message || 'Bilinmeyen hata.');
    } finally { setBusy(false); }
  };

  useEffect(() => {
    (async () => {
      try { const raw = await FileSystem.readAsStringAsync(BUILD_ROOT + 'history.json'); setJobs(JSON.parse(raw)); } catch {}
    })();
  }, []);

  return (
    <View style={s.wrap}>
      <View style={s.hero}>
        <Text style={s.eyebrow}>ATÖLYE360 · BUILD CENTER</Text>
        <Text style={s.title}>Derleme merkezi</Text>
        <Text style={s.body}>Projeyi kontrol et, Android APK veya AAB için standart bir derleme isteği hazırla. Bu sürüm derleme altyapısının hazırlık katmanıdır; henüz cihazda ya da sunucuda derleme çalıştırmaz.</Text>
      </View>
      <View style={s.card}>
        <Text style={s.label}>Proje</Text>
        {projects.map(p => <Pressable key={p.id} onPress={() => setProjectId(p.id)} style={[s.option, p.id === projectId && s.selected]}><Text style={s.optionText}>{p.id === projectId ? '●  ' : '○  '}{p.name}</Text></Pressable>)}
        <Text style={s.label}>Android paket türü</Text>
        <View style={s.row}>
          <Pressable onPress={() => setProfile('apk')} style={[s.profile, profile === 'apk' && s.profileActive]}><Text style={s.optionText}>APK · Telefona kur</Text></Pressable>
          <Pressable onPress={() => setProfile('aab')} style={[s.profile, profile === 'aab' && s.profileActive]}><Text style={s.optionText}>AAB · Play Store</Text></Pressable>
        </View>
        <Pressable style={[s.primary, (busy || !selected) && s.disabled]} onPress={inspect} disabled={busy || !selected}>{busy ? <ActivityIndicator color="#FFF"/> : <Text style={s.primaryText}>Projeyi kontrol et</Text>}</Pressable>
        <View style={s.report}>
          <Text style={s.reportTitle}>Ön kontrol sonucu</Text>
          {errors.length ? errors.map((e,i)=><Text key={i} style={s.error}>• {e}</Text>) : <Text style={s.ok}>{files.length ? '✓ Temel yapı uygun görünüyor.' : 'Kontrol bekleniyor.'}</Text>}
          <Text style={s.body}>{files.length} kaynak dosyası tarandı.</Text>
        </View>
        <Pressable style={[s.primary, (busy || !selected || errors.length > 0) && s.disabled]} onPress={prepareBuild} disabled={busy || !selected || errors.length > 0}><Text style={s.primaryText}>Derleme isteği paketi oluştur</Text></Pressable>
      </View>
      <View style={s.card}>
        <Text style={s.reportTitle}>Derleme geçmişi · {jobs.length}</Text>
        {jobs.map(job => <View key={job.id} style={s.job}><View style={{flex:1}}><Text style={s.optionText}>{job.projectName} · {job.profile.toUpperCase()}</Text><Text style={s.body}>{new Date(job.createdAt).toLocaleString('tr-TR')} · {job.files} dosya</Text></View><Text style={s.status}>HAZIRLANDI</Text></View>)}
        {!jobs.length ? <Text style={s.body}>Henüz derleme isteği yok.</Text> : null}
      </View>
      <Text style={s.foot}>Gizli anahtarlar, .env dosyaları, bağımlılık klasörleri ve derleme çıktıları pakete alınmaz. Sonraki aşama: bu paketi alıp gerçek APK/AAB üreten, Expo ve GitHub Actions'tan bağımsız bir derleme işçisi.</Text>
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
  row:{flexDirection:'row',gap:8},
  profile:{flex:1,borderWidth:1,borderColor:'#34536D',borderRadius:9,padding:11,alignItems:'center'},
  profileActive:{borderColor:'#69C5FF',backgroundColor:'#153B58'},
  primary:{backgroundColor:'#176A99',borderRadius:10,padding:13,alignItems:'center',minHeight:44,justifyContent:'center'},
  primaryText:{color:'#FFF',fontSize:12,fontWeight:'900'},
  disabled:{opacity:0.45},
  report:{backgroundColor:'#0B2239',borderRadius:10,padding:12,gap:6},
  reportTitle:{color:'#FFF',fontSize:13,fontWeight:'900'},
  error:{color:'#FFB6A8',fontSize:11,lineHeight:16},
  ok:{color:'#8DE2BD',fontSize:11,fontWeight:'800'},
  job:{flexDirection:'row',alignItems:'center',gap:8,paddingVertical:8,borderBottomWidth:1,borderBottomColor:'#24445E'},
  status:{color:'#8DD2FF',fontSize:9,fontWeight:'900'},
  foot:{color:'#728CA3',fontSize:10,lineHeight:16}
});
