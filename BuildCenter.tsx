import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string };
type BuildProfile = 'apk' | 'aab';
type SourceFile = { path: string; content: string; encoding?: 'base64' };
type RemoteJob = { id: string; projectName: string; profile: BuildProfile; createdAt: string; status: string; files: number; artifactBytes?: number; error?: string };
const BUILD_ROOT = (FileSystem.documentDirectory || '') + 'atolye360/builds/';
const CONFIG_KEY = 'atolye360.buildWorker.config.v1';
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
function normalizeUrl(value: string) { return value.trim().replace(/\/+$/, ''); }

export default function BuildCenter({ projects, root }: Props) {
  const [projectId, setProjectId] = useState('');
  const [profile, setProfile] = useState<BuildProfile>('apk');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<SourceFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [jobs, setJobs] = useState<RemoteJob[]>([]);
  const [serverUrl, setServerUrl] = useState('');
  const [token, setToken] = useState('');
  const [connection, setConnection] = useState('Sunucu ayarlanmadı');
  const selected = projects.find(p => p.id === projectId);

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id);
    if (projectId && !projects.some(p => p.id === projectId)) setProjectId(projects[0]?.id || '');
  }, [projects, projectId]);

  useEffect(() => {
    (async () => {
      try {
        const saved = await SecureStore.getItemAsync(CONFIG_KEY);
        if (saved) {
          const config = JSON.parse(saved);
          setServerUrl(config.url || '');
          setToken(config.token || '');
          setConnection('Sunucu bilgileri güvenli depodan yüklendi');
        }
        const raw = await FileSystem.readAsStringAsync(BUILD_ROOT + 'history.json');
        setJobs(JSON.parse(raw));
      } catch {}
    })();
  }, []);

  const inspect = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const result = validate(collected);
      setFiles(collected); setErrors(result.errors);
      if (!result.errors.length) Alert.alert('Ön kontrol tamamlandı', collected.length + ' kaynak dosyası uygun görünüyor.');
    } catch (error: any) { setErrors([error?.message || 'Proje taranamadı.']); setFiles([]); }
    finally { setBusy(false); }
  };

  useEffect(() => { if (selected) inspect(); else { setFiles([]); setErrors([]); } }, [projectId]);

  const saveConfig = async () => {
    const url = normalizeUrl(serverUrl);
    if (!/^https:\/\//i.test(url)) { Alert.alert('Adres hatalı', 'Güvenlik için derleme sunucusu HTTPS kullanmalı.'); return; }
    if (token.trim().length < 32) { Alert.alert('Anahtar eksik', 'Sunucu anahtarı en az 32 karakter olmalı.'); return; }
    try {
      await SecureStore.setItemAsync(CONFIG_KEY, JSON.stringify({ url, token: token.trim() }));
      setServerUrl(url); setConnection('Bağlantı bilgileri güvenli kaydedildi');
      Alert.alert('Kaydedildi', 'Sunucu adresi ve erişim anahtarı cihazın güvenli depolamasına kaydedildi.');
    } catch { Alert.alert('Kaydedilemedi', 'Güvenli depolama kullanılamadı.'); }
  };

  const request = async (path: string, init: RequestInit = {}) => {
    const url = normalizeUrl(serverUrl);
    if (!url || token.trim().length < 32) throw new Error('Önce derleme sunucusu adresini ve erişim anahtarını kaydet.');
    const response = await fetch(url + path, { ...init, headers: { Authorization: 'Bearer ' + token.trim(), ...(init.headers || {}) } });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Sunucu isteği başarısız: HTTP ' + response.status);
    }
    return response;
  };

  const testConnection = async () => {
    setBusy(true);
    try {
      const response = await request('/health');
      const data = await response.json();
      setConnection(data.ok ? 'Sunucu bağlantısı başarılı' : 'Sunucu yanıtı beklenmiyor');
      Alert.alert('Bağlantı başarılı', 'ATÖLYE360 derleme sunucusuna erişiliyor.');
    } catch (error: any) { setConnection('Bağlantı kurulamadı'); Alert.alert('Bağlantı hatası', error.message); }
    finally { setBusy(false); }
  };

  const prepareAndSubmit = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const collected = await collect(root + selected.id + '/');
      const result = validate(collected);
      setFiles(collected); setErrors(result.errors);
      if (result.errors.length) throw new Error(result.errors.join('\n'));
      const bytes = collected.reduce((sum, f) => sum + (f.encoding === 'base64' ? Math.floor(f.content.length * 3 / 4) : unescape(encodeURIComponent(f.content)).length), 0);
      if (bytes > MAX_BYTES) throw new Error('Derleme paketi 15 MB sınırını aşıyor.');
      const app = result.appData.expo;
      const id = Date.now().toString(36);
      const body = {
        format: 'ATOLYE360_BUILD_REQUEST_V1', id, createdAt: new Date().toISOString(),
        project: { id: selected.id, name: selected.name }, target: 'android', profile,
        app: { name: app.name, slug: app.slug, version: app.version, package: app.android.package, versionCode: app.android.versionCode || null },
        runtime: { node: '20', packageManager: 'npm', framework: 'expo' }, files: collected
      };
      const response = await request('/v1/builds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const remote = await response.json();
      const job: RemoteJob = { id: remote.id, projectName: selected.name, profile, createdAt: new Date().toISOString(), status: remote.status || 'queued', files: collected.length };
      const next = [job, ...jobs].slice(0,30);
      setJobs(next);
      await FileSystem.makeDirectoryAsync(BUILD_ROOT, { intermediates: true });
      await FileSystem.writeAsStringAsync(BUILD_ROOT + 'history.json', JSON.stringify(next, null, 2));
      Alert.alert('Derleme sunucuya gönderildi', 'İş numarası: ' + remote.id + '\nDurum: ' + job.status);
    } catch (error: any) { Alert.alert('Derleme başlatılamadı', error?.message || 'Bilinmeyen hata.'); }
    finally { setBusy(false); }
  };

  const refreshJob = async (job: RemoteJob) => {
    setBusy(true);
    try {
      const response = await request('/v1/builds/' + job.id);
      const remote = await response.json();
      const updated = { ...job, status: remote.status, error: remote.error, artifactBytes: remote.artifactBytes };
      const next = jobs.map(item => item.id === job.id ? updated : item);
      setJobs(next);
      await FileSystem.writeAsStringAsync(BUILD_ROOT + 'history.json', JSON.stringify(next, null, 2));
      Alert.alert('Derleme durumu', remote.status === 'failed' ? (remote.error || 'Derleme başarısız.') : 'Durum: ' + remote.status);
    } catch (error: any) { Alert.alert('Durum alınamadı', error.message); }
    finally { setBusy(false); }
  };

  const downloadArtifact = async (job: RemoteJob) => {
    setBusy(true);
    try {
      const url = normalizeUrl(serverUrl) + '/v1/builds/' + job.id + '/artifact';
      const target = BUILD_ROOT + 'atolye360-' + job.id + (job.profile === 'apk' ? '.apk' : '.aab');
      await FileSystem.makeDirectoryAsync(BUILD_ROOT, { intermediates: true });
      const result = await FileSystem.downloadAsync(url, target, { headers: { Authorization: 'Bearer ' + token.trim() } });
      if (result.status < 200 || result.status >= 300) throw new Error('Dosya indirilemedi: HTTP ' + result.status);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(result.uri, { mimeType: job.profile === 'apk' ? 'application/vnd.android.package-archive' : 'application/octet-stream', dialogTitle: 'Derleme çıktısı' });
      else Alert.alert('İndirildi', result.uri);
    } catch (error: any) { Alert.alert('İndirme başarısız', error?.message || 'Bilinmeyen hata.'); }
    finally { setBusy(false); }
  };

  return (
    <View style={s.wrap}>
      <View style={s.hero}>
        <Text style={s.eyebrow}>ATÖLYE360 · BUILD CENTER</Text>
        <Text style={s.title}>Derleme merkezi</Text>
        <Text style={s.body}>Kendi derleme sunucuna bağlan, projeyi gönder, APK/AAB durumunu takip et ve çıktıyı indir.</Text>
      </View>
      <View style={s.card}>
        <Text style={s.reportTitle}>Derleme sunucusu bağlantısı</Text>
        <Text style={s.body}>HTTPS sunucu adresini ve yönetici tarafından verilen erişim anahtarını gir. Anahtar cihazın güvenli depolamasında tutulur.</Text>
        <TextInput value={serverUrl} onChangeText={setServerUrl} placeholder="https://build.ornek.com" placeholderTextColor="#7890A5" autoCapitalize="none" keyboardType="url" style={s.input}/>
        <TextInput value={token} onChangeText={setToken} placeholder="Sunucu erişim anahtarı" placeholderTextColor="#7890A5" autoCapitalize="none" secureTextEntry style={s.input}/>
        <Pressable style={s.secondary} onPress={saveConfig}><Text style={s.primaryText}>Bağlantı bilgilerini güvenli kaydet</Text></Pressable>
        <Pressable style={[s.primary,busy && s.disabled]} onPress={testConnection} disabled={busy}><Text style={s.primaryText}>Sunucu bağlantısını test et</Text></Pressable>
        <Text style={s.status}>{connection}</Text>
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
        <View style={s.report}>
          <Text style={s.reportTitle}>Ön kontrol sonucu</Text>
          {errors.length ? errors.map((e,i)=><Text key={i} style={s.error}>• {e}</Text>) : <Text style={s.ok}>{files.length ? '✓ Temel yapı uygun görünüyor.' : 'Kontrol bekleniyor.'}</Text>}
          <Text style={s.body}>{files.length} kaynak dosyası tarandı.</Text>
        </View>
        <Pressable style={[s.primary,(busy || !selected || errors.length > 0) && s.disabled]} onPress={prepareAndSubmit} disabled={busy || !selected || errors.length > 0}>{busy ? <ActivityIndicator color="#FFF"/> : <Text style={s.primaryText}>Sunucuya gönder ve derlemeyi başlat</Text>}</Pressable>
      </View>
      <View style={s.card}>
        <Text style={s.reportTitle}>Derleme geçmişi · {jobs.length}</Text>
        {jobs.map(job => <View key={job.id} style={s.job}>
          <View style={{flex:1,gap:4}}>
            <Text style={s.optionText}>{job.projectName} · {job.profile.toUpperCase()}</Text>
            <Text style={s.body}>{new Date(job.createdAt).toLocaleString('tr-TR')} · {job.files} dosya · {job.status}</Text>
            {job.error ? <Text style={s.error} numberOfLines={3}>{job.error}</Text> : null}
            <View style={s.row}>
              <Pressable style={s.smallButton} onPress={() => refreshJob(job)}><Text style={s.smallText}>Durumu yenile</Text></Pressable>
              {job.status === 'succeeded' ? <Pressable style={s.smallButton} onPress={() => downloadArtifact(job)}><Text style={s.smallText}>Çıktıyı indir</Text></Pressable> : null}
            </View>
          </View>
        </View>)}
        {!jobs.length ? <Text style={s.body}>Henüz sunucuya gönderilmiş iş yok.</Text> : null}
      </View>
      <Text style={s.foot}>Not: Bu bağlantı doğrudan kendi sunucuna erişir. Sunucuyu yalnızca HTTPS arkasında ve izole bir ortamda çalıştır. Tek ortak yönetici anahtarını genel kullanıma açık uygulama dağıtımında kullanma; üretim için kullanıcı bazlı kısa ömürlü yetkilendirme gerekir. AAB için ayrıca güvenli imzalama kurulmalıdır.</Text>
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
