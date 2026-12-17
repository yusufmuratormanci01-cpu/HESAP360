import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string };
type SourceFile = { path: string; uri: string; size: number };

const MAX_FILES = 200;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const BLOCKED_DIRS = new Set(['node_modules', '.git', '.expo', '.gradle', 'build', 'dist', 'coverage']);
const BLOCKED_EXT = new Set(['.apk', '.aab', '.zip', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf', '.db', '.sqlite', '.keystore', '.jks', '.mp4', '.mov', '.mp3', '.jar', '.class', '.so', '.dex', '.bin']);

function safePath(value: string) {
  if (!value || value.startsWith('/') || value.includes('\\')) return false;
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || BLOCKED_DIRS.has(part))) return false;
  const lower = value.toLowerCase();
  if (parts.some(part => part.startsWith('.env')) || lower.endsWith('.apk') || lower.endsWith('.aab')) return false;
  const dot = lower.lastIndexOf('.');
  return dot < 0 || !BLOCKED_EXT.has(lower.slice(dot));
}

async function collectFiles(folder: string, prefix = ''): Promise<SourceFile[]> {
  const result: SourceFile[] = [];
  const names = await FileSystem.readDirectoryAsync(folder).catch(() => []);
  for (const name of names) {
    const relative = prefix ? prefix + '/' + name : name;
    if (!safePath(relative)) continue;
    const uri = folder + name;
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) continue;
    if (info.isDirectory) result.push(...await collectFiles(uri + '/', relative));
    else if (typeof info.size === 'number' && info.size <= MAX_FILE_BYTES) result.push({ path: relative, uri, size: info.size });
    if (result.length > MAX_FILES) throw new Error('Proje 200 dosya sınırını aşıyor. Oluşturulmuş klasörleri hariç tut.');
  }
  return result;
}

export default function LocalAIBridge({ projects, root }: Props) {
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Bir proje seçerek Kalıcı proje dosyalarınla AI kodlama akışını birlikte kullanabilirsin.');

  useEffect(() => {
    if (!selectedId && projects.length) setSelectedId(projects[0].id);
    if (selectedId && !projects.some(project => project.id === selectedId)) setSelectedId(projects[0]?.id || '');
  }, [projects, selectedId]);

  const selected = projects.find(project => project.id === selectedId);

  const exportWorkspace = async () => {
    if (!selected) {
      Alert.alert('Proje seç', 'Önce çalışma paketi oluşturacağın projeyi seç.');
      return;
    }
    setBusy(true);
    try {
      const files = await collectFiles(root + selected.id + '/');
      if (!files.length) throw new Error('Bu projede dışa aktarılabilecek kaynak dosyası bulunamadı.');
      let total = 0;
      const payloadFiles = [];
      for (const file of files) {
        total += file.size;
        if (total > MAX_TOTAL_BYTES) throw new Error('Çalışma paketi 4 MB sınırını aşıyor.');
        payloadFiles.push({ path: file.path, content: await FileSystem.readAsStringAsync(file.uri) });
      }
      const bundle = {
        format: 'ATOLYE360_AI_WORKSPACE_V1',
        createdAt: new Date().toISOString(),
        project: { id: selected.id, name: selected.name, description: selected.description },
        instructions: 'Bu projede kıdemli mobil yazılım mühendisi gibi çalış. Önce tüm dosyaları analiz et; gerçek hataları, eksik bağımlılıkları, yanlış import yollarını, güvenlik risklerini ve derlemeyi engelleyen sorunları önem sırasına göre bul. Ardından yalnızca kanıtlanabilir sorunları düzelt; mevcut mimariyi ve kullanıcı arayüzünü gereksiz yere değiştirme. Düzeltilen her dosyanın TAM içeriğini ATOLYE360_AI_PATCH_V1 biçiminde döndür: {format:"ATOLYE360_AI_PATCH_V1",files:[{path:"göreli/yol",content:"dosyanın tam içeriği"}]}. Değişiklik gerekmeyen dosyaları pakete koyma. Silme işlemi desteklenmez. Yanıtta ayrıca bulguları, yapılan düzeltmeleri ve cihazda çalıştırılması gereken testleri kısa raporla.',
        files: payloadFiles
      };
      const directory = (FileSystem.cacheDirectory || root) + 'atolye360-ai/';
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
      const target = directory + 'atolye360-' + selected.name.replace(/[^a-zA-Z0-9_-]/g, '-') + '-workspace.json';
      await FileSystem.writeAsStringAsync(target, JSON.stringify(bundle, null, 2));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(target, { mimeType: 'application/json', dialogTitle: 'ATÖLYE360 çalışma paketini paylaş' });
      } else {
        throw new Error('Bu cihazda paylaşım özelliği kullanılamıyor.');
      }
      setStatus(selected.name + ' için ' + payloadFiles.length + ' dosyalı çalışma paketi hazırlandı.');
    } catch (error: any) {
      setStatus(error?.message || 'Çalışma paketi oluşturulamadı.');
      Alert.alert('Dışa aktarma başarısız', error?.message || 'Bilinmeyen hata.');
    } finally {
      setBusy(false);
    }
  };

  const importPatch = async () => {
    if (!selected) {
      Alert.alert('Proje seç', 'Önce değişiklikleri uygulayacağın projeyi seç.');
      return;
    }
    setBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/*'], copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.[0]) return;
      const raw = await FileSystem.readAsStringAsync(picked.assets[0].uri);
      const patch = JSON.parse(raw);
      if (patch.format !== 'ATOLYE360_AI_PATCH_V1' || !Array.isArray(patch.files)) {
        throw new Error('Dosya ATOLYE360_AI_PATCH_V1 biçiminde değil.');
      }
      if (patch.files.length > MAX_FILES) throw new Error('Tek pakette en fazla 200 dosya uygulanabilir.');
      let total = 0;
      const operations: { path: string; content: string }[] = [];
      const seen = new Set<string>();
      for (const item of patch.files) {
        const path = String(item?.path || '');
        if (!safePath(path)) throw new Error('Güvenli olmayan dosya yolu reddedildi: ' + path);
        if (seen.has(path)) throw new Error('Pakette yinelenen dosya yolu var: ' + path);
        if (typeof item.content !== 'string') throw new Error(path + ' dosyasının content alanı metin olmalı.');
        const bytes = unescape(encodeURIComponent(item.content)).length;
        if (bytes > MAX_FILE_BYTES) throw new Error(path + ' dosyası 512 KB sınırını aşıyor.');
        total += bytes;
        if (total > MAX_TOTAL_BYTES) throw new Error('Değişiklik paketi 4 MB sınırını aşıyor.');
        seen.add(path);
        operations.push({ path, content: item.content });
      }
      if (!operations.length) throw new Error('Uygulanacak dosya değişikliği bulunamadı.');
      Alert.alert(
        'Değişiklikleri uygula',
        selected.name + ' projesinde ' + operations.length + ' dosya oluşturulacak veya güncellenecek. Mevcut dosyalar aynı yoldaysa üzerine yazılır.',
        [
          { text: 'Vazgeç', style: 'cancel', onPress: () => setBusy(false) },
          { text: 'Uygula', onPress: async () => {
            try {
              // Automatic rollback point: preserve the complete current text source before AI edits.
              const currentFiles = await collectFiles(root + selected.id + '/');
              const snapshotFiles = [];
              let snapshotBytes = 0;
              for (const file of currentFiles) {
                const content = await FileSystem.readAsStringAsync(file.uri);
                snapshotBytes += unescape(encodeURIComponent(content)).length;
                if (snapshotBytes > 10 * 1024 * 1024) throw new Error('Otomatik geri dönüş noktası 10 MB sınırını aşıyor; değişiklik uygulanmadı.');
                snapshotFiles.push({ path: file.path, content });
              }
              const createdAt = new Date().toISOString();
              const snapshotId = Date.now().toString(36);
              const snapshotDir = root + 'versions/' + selected.id + '/';
              await FileSystem.makeDirectoryAsync(snapshotDir, { intermediates: true });
              await FileSystem.writeAsStringAsync(snapshotDir + snapshotId + '.json', JSON.stringify({
                format: 'ATOLYE360_VERSION_V1', id: snapshotId, name: selected.name,
                createdAt, projectId: selected.id, files: snapshotFiles
              }));
              const base = root + selected.id + '/';
              const previousPaths = new Set(currentFiles.map(file => file.path));
              try {
                for (const operation of operations) {
                  const parts = operation.path.split('/');
                  const name = parts.pop()!;
                  const directory = base + (parts.length ? parts.join('/') + '/' : '');
                  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
                  await FileSystem.writeAsStringAsync(directory + name, operation.content);
                }
              } catch (writeError) {
                // A failed multi-file patch must not leave a half-updated project.
                for (const operation of operations) {
                  if (previousPaths.has(operation.path)) continue;
                  const parts = operation.path.split('/');
                  const name = parts.pop()!;
                  const uri = base + (parts.length ? parts.join('/') + '/' : '') + name;
                  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
                }
                for (const file of snapshotFiles) {
                  const parts = file.path.split('/');
                  const name = parts.pop()!;
                  const directory = base + (parts.length ? parts.join('/') + '/' : '');
                  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
                  await FileSystem.writeAsStringAsync(directory + name, file.content);
                }
                throw new Error('Değişiklik yarıda kaldı; proje otomatik olarak önceki haline döndürüldü. ' + (writeError as any)?.message);
              }
              setStatus(selected.name + ' projesine ' + operations.length + ' dosya değişikliği uygulandı.');
              Alert.alert('Tamamlandı', operations.length + ' dosya yerel projeye yazıldı. Geri dönüş noktası da saklandı.');
            } catch (error: any) {
              setStatus(error?.message || 'Dosyalar yazılamadı.');
              Alert.alert('Uygulama başarısız', error?.message || 'Bilinmeyen hata.');
            } finally {
              setBusy(false);
            }
          }}
        ]
      );
    } catch (error: any) {
      setStatus(error?.message || 'Değişiklik paketi okunamadı.');
      Alert.alert('İçe aktarma başarısız', error?.message || 'Bilinmeyen hata.');
      setBusy(false);
    }
  };

  return (
    <View style={s.wrap}>
      <View style={s.hero}>
        <Text style={s.eyebrow}>ATÖLYE360 · 0.8.0</Text>
        <Text style={s.title}>Yerel yapay zekâ çalışma köprüsü</Text>
        <Text style={s.body}>GitHub bağlantısı olmadan proje kaynaklarını ChatGPT ile paylaşmak ve hazırlanan dosya değişikliklerini doğrudan telefondaki projeye uygulamak için güvenli çalışma paketi.</Text>
      </View>

      <View style={s.card}>
        <Text style={s.label}>Çalışılacak proje</Text>
        {projects.length ? projects.map(project => (
          <Pressable key={project.id} onPress={() => setSelectedId(project.id)} style={[s.projectOption, selectedId === project.id && s.projectSelected]}>
            <Text style={s.projectText}>{selectedId === project.id ? '●  ' : '○  '}{project.name}</Text>
          </Pressable>
        )) : <Text style={s.note}>Henüz proje yok. Önce Projeler sekmesinden bir proje oluştur.</Text>}
        <Pressable style={[s.primary, (busy || !selected) && s.disabled]} onPress={exportWorkspace} disabled={busy || !selected}>
          {busy ? <ActivityIndicator color="#FFFFFF"/> : <Text style={s.primaryText}>Proje paketini oluştur ve paylaş</Text>}
        </Pressable>
        <Pressable style={[s.secondary, (busy || !selected) && s.disabled]} onPress={importPatch} disabled={busy || !selected}>
          <Text style={s.secondaryText}>AI hata düzeltme paketini uygula</Text>
        </Pressable>
        <Text style={s.status}>{status}</Text>
      </View>

      <View style={s.info}>
        <Text style={s.infoTitle}>Nasıl çalışır?</Text>
        <Text style={s.infoBody}>1. Proje kaynakları JSON çalışma paketi olarak paylaşılır.</Text>
        <Text style={s.infoBody}>2. Yapay zekâ hataları analiz eder, düzeltmeleri ve tam dosya içeriklerini ATOLYE360_AI_PATCH_V1 biçiminde hazırlar.</Text>
        <Text style={s.infoBody}>3. Uygulamadan önce otomatik geri dönüş noktası oluşturulur; onayından sonra dosyalar yerel projeye yazılır.</Text>
      </View>
      <View style={s.info}>
        <Text style={s.infoTitle}>Güvenlik ve sınırlar</Text>
        <Text style={s.infoBody}>• .env, gizli anahtarlar, node_modules ve derleme çıktıları pakete alınmaz.</Text>
        <Text style={s.infoBody}>• En fazla 200 metin dosyası ve toplam 4 MB işlenir.</Text>
        <Text style={s.infoBody}>• Dosya yolları doğrulanır; proje klasörü dışına yazma engellenir.</Text>
        <Text style={s.infoBody}>• Her AI güncellemesinden önce otomatik sürüm noktası alınır. Silme işlemi desteklenmez.</Text>
      </View>
      <Text style={s.note}>Not: Bu sürüm doğrudan ChatGPT hesabına bağlanmaz. API anahtarı veya GitHub erişimi istemez. Tam otomatik AI bağlantısı ve bağımsız APK/AAB derleme sistemi sonraki aşamalardır.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 32, gap: 13, backgroundColor: '#071B30', flexGrow: 1 },
  hero: { backgroundColor: '#123451', borderRadius: 18, padding: 18, borderWidth: 1, borderColor: '#244C6C', gap: 8 },
  eyebrow: { color: '#69C5FF', fontSize: 10, fontWeight: '900', letterSpacing: 1.4 },
  title: { color: '#FFFFFF', fontSize: 23, fontWeight: '900' },
  body: { color: '#B6C9D9', fontSize: 12, lineHeight: 19 },
  card: { backgroundColor: '#102B46', borderRadius: 16, padding: 15, borderWidth: 1, borderColor: '#1D3D58', gap: 10 },
  label: { color: '#D8E7F3', fontSize: 12, fontWeight: '800' },
  projectOption: { borderWidth: 1, borderColor: '#34536D', borderRadius: 10, padding: 11 },
  projectSelected: { borderColor: '#69C5FF', backgroundColor: '#153B58' },
  projectText: { color: '#D8E7F3', fontSize: 12, fontWeight: '800' },
  primary: { backgroundColor: '#176A99', borderRadius: 11, padding: 14, alignItems: 'center', minHeight: 46, justifyContent: 'center', marginTop: 4 },
  primaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  secondary: { borderColor: '#34536D', borderWidth: 1, borderRadius: 11, padding: 13, alignItems: 'center' },
  secondaryText: { color: '#C5D9E9', fontSize: 12, fontWeight: '800', textAlign: 'center' },
  status: { color: '#B6C9D9', fontSize: 11, lineHeight: 17 },
  note: { color: '#8FA9BE', fontSize: 10, lineHeight: 16 },
  disabled: { opacity: 0.5 },
  info: { backgroundColor: '#0D263E', borderRadius: 14, padding: 14, gap: 7, borderWidth: 1, borderColor: '#1B3B56' },
  infoTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  infoBody: { color: '#A9C1D5', fontSize: 10, lineHeight: 16 }
});
