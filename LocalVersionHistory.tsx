import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string };
type Snapshot = { id: string; name: string; createdAt: string; files: { path: string; content: string }[] };

const SNAPSHOT_ROOT = (FileSystem.documentDirectory || '') + 'atolye360/versions/';
const SKIP_DIRS = new Set(['node_modules', '.git', '.expo', '.gradle', 'build', 'dist', 'coverage']);
const MAX_FILES = 300;
const MAX_BYTES = 10 * 1024 * 1024;

function allowed(path: string) {
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || SKIP_DIRS.has(part) || part.startsWith('.env'))) return false;
  const ext = path.toLowerCase().split('.').pop() || '';
  return !['apk','aab','zip','png','jpg','jpeg','webp','gif','pdf','db','sqlite','keystore','jks','mp4','mov','mp3','jar','class','so','dex','bin'].includes(ext);
}

async function walk(folder: string, prefix = ''): Promise<{ path: string; content: string }[]> {
  const result: { path: string; content: string }[] = [];
  const names = await FileSystem.readDirectoryAsync(folder).catch(() => []);
  for (const name of names) {
    const path = prefix ? prefix + '/' + name : name;
    if (!allowed(path)) continue;
    const uri = folder + name;
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) continue;
    if (info.isDirectory) result.push(...await walk(uri + '/', path));
    else if (typeof info.size === 'number' && info.size <= 1024 * 1024) {
      result.push({ path, content: await FileSystem.readAsStringAsync(uri) });
      if (result.length > MAX_FILES) throw new Error('Bir sürüm noktasında en fazla 300 dosya saklanabilir.');
    }
  }
  return result;
}

export default function LocalVersionHistory({ projects, root }: Props) {
  const [projectId, setProjectId] = useState('');
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id);
    if (projectId && !projects.some(p => p.id === projectId)) setProjectId(projects[0]?.id || '');
  }, [projects, projectId]);

  const selected = projects.find(p => p.id === projectId);

  const refresh = async () => {
    if (!selected) { setSnapshots([]); return; }
    const folder = SNAPSHOT_ROOT + selected.id + '/';
    await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
    const names = await FileSystem.readDirectoryAsync(folder).catch(() => []);
    const rows: Snapshot[] = [];
    for (const name of names.filter(n => n.endsWith('.json'))) {
      try {
        const raw = await FileSystem.readAsStringAsync(folder + name);
        const value = JSON.parse(raw);
        if (value.format === 'ATOLYE360_VERSION_V1' && Array.isArray(value.files)) rows.push(value);
      } catch {}
    }
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    setSnapshots(rows);
  };

  useEffect(() => { refresh().catch(() => setSnapshots([])); }, [projectId]);

  const createSnapshot = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const files = await walk(root + selected.id + '/');
      if (!files.length) throw new Error('Kaydedilecek kaynak dosyası bulunamadı.');
      const bytes = files.reduce((sum, file) => sum + unescape(encodeURIComponent(file.content)).length, 0);
      if (bytes > MAX_BYTES) throw new Error('Sürüm noktası 10 MB sınırını aşıyor.');
      const createdAt = new Date().toISOString();
      const snapshot: Snapshot & { format: string; projectId: string } = {
        format: 'ATOLYE360_VERSION_V1', id: Date.now().toString(36), name: selected.name,
        createdAt, projectId: selected.id, files
      };
      const folder = SNAPSHOT_ROOT + selected.id + '/';
      await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
      await FileSystem.writeAsStringAsync(folder + snapshot.id + '.json', JSON.stringify(snapshot));
      await refresh();
      Alert.alert('Sürüm noktası oluşturuldu', files.length + ' dosya cihazda saklandı.');
    } catch (error: any) {
      Alert.alert('Oluşturulamadı', error?.message || 'Sürüm noktası kaydedilemedi.');
    } finally { setBusy(false); }
  };

  const restore = (snapshot: Snapshot) => {
    Alert.alert('Sürümü geri yükle', snapshot.name + ' projesi seçilen sürüm noktasına döndürülecek. Sonradan eklenen kaynak dosyalar da silinecek.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Geri yükle', onPress: async () => {
        setBusy(true);
        try {
          const base = root + projectId + '/';
          const seen = new Set<string>();
          let snapshotBytes = 0;
          for (const file of snapshot.files) {
            if (!allowed(file.path) || typeof file.content !== 'string') throw new Error('Geçersiz sürüm dosyası: ' + file.path);
            if (seen.has(file.path)) throw new Error('Sürüm noktasında yinelenen dosya yolu var: ' + file.path);
            seen.add(file.path);
            snapshotBytes += unescape(encodeURIComponent(file.content)).length;
            if (snapshotBytes > MAX_BYTES || seen.size > MAX_FILES) throw new Error('Sürüm noktası güvenlik sınırlarını aşıyor.');
          }
          // Keep a recovery copy so even an interrupted restore can be reversed.
          const currentFiles = await walk(base);
          const currentPaths = new Set(currentFiles.map(file => file.path));
          try {
            // Remove source files created after the selected snapshot.
            for (const file of currentFiles) {
              if (!seen.has(file.path)) await FileSystem.deleteAsync(base + file.path, { idempotent: true });
            }
            for (const file of snapshot.files) {
              const parts = file.path.split('/');
              const name = parts.pop()!;
              const directory = base + (parts.length ? parts.join('/') + '/' : '');
              await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
              await FileSystem.writeAsStringAsync(directory + name, file.content);
            }
          } catch (restoreError) {
            // Restore the exact pre-operation source set if applying the snapshot fails.
            for (const file of snapshot.files) {
              if (!currentPaths.has(file.path)) await FileSystem.deleteAsync(base + file.path, { idempotent: true }).catch(() => {});
            }
            for (const file of currentFiles) {
              const parts = file.path.split('/');
              const name = parts.pop()!;
              const directory = base + (parts.length ? parts.join('/') + '/' : '');
              await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
              await FileSystem.writeAsStringAsync(directory + name, file.content);
            }
            throw restoreError;
          }
          Alert.alert('Geri yükleme tamamlandı', 'Proje seçilen sürüm noktasına döndürüldü; sonradan eklenen kaynak dosyalar da temizlendi.');
        } catch (error: any) {
          Alert.alert('Geri yükleme başarısız', error?.message || 'Dosyalar yazılamadı.');
        } finally { setBusy(false); }
      }}
    ]);
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>Yerel sürüm geçmişi</Text>
      <Text style={s.body}>GitHub olmadan projene geri dönüş noktaları oluştur. Sürümler yalnızca bu telefonda saklanır.</Text>
      <Text style={s.label}>Proje seç</Text>
      {projects.map(project => (
        <Pressable key={project.id} onPress={() => setProjectId(project.id)} style={[s.option, projectId === project.id && s.selected]}>
          <Text style={s.optionText}>{projectId === project.id ? '●  ' : '○  '}{project.name}</Text>
        </Pressable>
      ))}
      <Pressable style={[s.primary, (busy || !selected) && s.disabled]} onPress={createSnapshot} disabled={busy || !selected}>
        {busy ? <ActivityIndicator color="#FFFFFF"/> : <Text style={s.primaryText}>＋ Şu anki sürümü kaydet</Text>}
      </Pressable>
      <Text style={s.label}>Kayıtlı sürümler · {snapshots.length}</Text>
      {snapshots.map(snapshot => (
        <View key={snapshot.id} style={s.snapshot}>
          <View style={{ flex: 1 }}>
            <Text style={s.snapshotName}>{new Date(snapshot.createdAt).toLocaleString('tr-TR')}</Text>
            <Text style={s.body}>{snapshot.files.length} dosya</Text>
          </View>
          <Pressable style={s.restore} onPress={() => restore(snapshot)} disabled={busy}><Text style={s.restoreText}>Geri yükle</Text></Pressable>
        </View>
      ))}
      {!snapshots.length ? <Text style={s.body}>Henüz sürüm noktası yok.</Text> : null}
      <Text style={s.foot}>Gizli anahtarlar, .env dosyaları, bağımlılıklar ve derleme çıktıları kaydedilmez. Her sürüm en fazla 300 dosya ve 10 MB olabilir. Geri yükleme seçilen sürümde olmayan sonradan eklenmiş kaynak dosyaları da siler.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#102B46', borderRadius: 16, padding: 15, borderWidth: 1, borderColor: '#1D3D58', gap: 10 },
  title: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  body: { color: '#91A9BD', fontSize: 11, lineHeight: 17 },
  label: { color: '#D8E7F3', fontSize: 11, fontWeight: '800', marginTop: 4 },
  option: { borderWidth: 1, borderColor: '#34536D', borderRadius: 9, padding: 10 },
  selected: { borderColor: '#69C5FF', backgroundColor: '#153B58' },
  optionText: { color: '#D8E7F3', fontSize: 12, fontWeight: '700' },
  primary: { backgroundColor: '#176A99', borderRadius: 10, padding: 13, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  primaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  disabled: { opacity: 0.5 },
  snapshot: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 11, borderRadius: 10, backgroundColor: '#0B2239' },
  snapshotName: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  restore: { backgroundColor: '#1A3B57', borderRadius: 8, paddingHorizontal: 11, paddingVertical: 9 },
  restoreText: { color: '#C5D9E9', fontSize: 10, fontWeight: '800' },
  foot: { color: '#728CA3', fontSize: 10, lineHeight: 16, marginTop: 3 }
});
