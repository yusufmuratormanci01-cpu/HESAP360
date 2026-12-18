import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as SQLite from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import LocalAIBridge from './LocalAIBridge';
import LocalVersionHistory from './LocalVersionHistory';
import BuildCenter from './BuildCenter';
import { WebView } from 'react-native-webview';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type FileEntry = { name: string; uri: string; size?: number };
type Screen = 'projects' | 'files' | 'backup' | 'settings' | 'bridge' | 'build';

const ROOT = (FileSystem.documentDirectory || '') + 'atolye360/';
const STARTER = `// ATÖLYE360 project starter
// Your source files are stored locally on this device.

export default function App() {
  return null;
}
`;

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
function safeName(value: string) {
  return value.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'new-file.txt';
}
function safeRelativePath(value: string) {
  if (!value || value.startsWith('/') || value.includes(String.fromCharCode(92))) return false;
  return value.split('/').every(part => !!part && part !== '.' && part !== '..' && !part.startsWith('.env') && !['.git','node_modules','.expo','.gradle'].includes(part));
}
async function collectProjectFiles(folder: string, prefix = ''): Promise<{ path: string; content: string }[]> {
  const result: { path: string; content: string }[] = [];
  const names = await FileSystem.readDirectoryAsync(folder).catch(() => []);
  for (const name of names) {
    const path = prefix ? prefix + '/' + name : name;
    if (!safeRelativePath(path)) continue;
    const uri = folder + name;
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) continue;
    if (info.isDirectory) result.push(...await collectProjectFiles(uri + '/', path));
    else if (typeof info.size === 'number' && info.size <= 2 * 1024 * 1024) {
      const ext = path.toLowerCase().split('.').pop() || '';
      if (['apk','aab','zip','db','sqlite','keystore','jks','jar','class','so','dex','bin'].includes(ext)) continue;
      result.push({ path, content: await FileSystem.readAsStringAsync(uri) });
      if (result.length > 500) throw new Error('Yedek 500 dosya sınırını aşıyor.');
    }
  }
  return result;
}
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Yeni' : date.toLocaleDateString('tr-TR');
}

export default function App() {
  const [db, setDb] = useState<SQLite.SQLiteDatabase | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [screen, setScreen] = useState<Screen>('projects');
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [editingFile, setEditingFile] = useState<FileEntry | null>(null);
  const [editorText, setEditorText] = useState('');
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState('Önizleme');
  const [modal, setModal] = useState<'project' | 'file' | null>(null);
  const [formName, setFormName] = useState('');
  const [busy, setBusy] = useState(true);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('Projelerin cihazında saklanır.');

  const ensureStorage = useCallback(async () => {
    if (!FileSystem.documentDirectory) throw new Error('Cihazın yerel dosya alanına erişilemiyor.');
    await FileSystem.makeDirectoryAsync(ROOT, { intermediates: true });
  }, []);

  const refreshProjects = useCallback(async (database?: SQLite.SQLiteDatabase) => {
    const source = database || db;
    if (!source) return;
    const rows = await source.getAllAsync<Project>('SELECT * FROM projects ORDER BY updated_at DESC');
    setProjects(rows);
  }, [db]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await ensureStorage();
        const database = await SQLite.openDatabaseAsync('atolye360.db');
        await database.execAsync(`
          CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
        `);
        if (!mounted) { await database.closeAsync(); return; }
        setDb(database);
        const rows = await database.getAllAsync<Project>('SELECT * FROM projects ORDER BY updated_at DESC');
        if (mounted) setProjects(rows);
      } catch (error: any) {
        Alert.alert('Başlatma hatası', error?.message || 'Yerel çalışma alanı açılamadı.');
      } finally {
        if (mounted) setBusy(false);
      }
    })();
    return () => { mounted = false; };
  }, [ensureStorage]);

  const openProject = async (project: Project) => {
    setActiveProject(project);
    setEditingFile(null);
    setScreen('files');
    await loadFiles(project);
  };

  const loadFiles = async (project: Project) => {
    try {
      const folder = ROOT + project.id + '/';
      await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
      const names = await FileSystem.readDirectoryAsync(folder);
      const entries: FileEntry[] = [];
      for (const name of names) {
        const uri = folder + name;
        const info = await FileSystem.getInfoAsync(uri);
        if (info.exists && !info.isDirectory) entries.push({ name, uri, size: info.size });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      setFiles(entries);
    } catch (error: any) {
      Alert.alert('Dosyalar açılamadı', error?.message || 'Proje klasörü okunamadı.');
    }
  };

  const createProject = async () => {
    const name = formName.trim();
    if (!name || !db) return;
    setWorking(true);
    try {
      const id = makeId();
      const now = new Date().toISOString();
      const folder = ROOT + id + '/';
      await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
      await FileSystem.writeAsStringAsync(folder + 'README.md', '# ' + name + '\n\nATÖLYE360 ile oluşturuldu.\n');
      await FileSystem.writeAsStringAsync(folder + 'App.tsx', STARTER);
      await db.runAsync(
        'INSERT INTO projects (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        id, name, 'Yerel Android projesi', now, now
      );
      setFormName('');
      setModal(null);
      await refreshProjects(db);
      setNotice(name + ' projesi oluşturuldu.');
    } catch (error: any) {
      Alert.alert('Proje oluşturulamadı', error?.message || 'Bilinmeyen hata.');
    } finally { setWorking(false); }
  };

  const createFile = async () => {
    if (!activeProject) return;
    const name = safeName(formName);
    setWorking(true);
    try {
      const uri = ROOT + activeProject.id + '/' + name;
      const info = await FileSystem.getInfoAsync(uri);
      if (info.exists) { Alert.alert('Dosya mevcut', 'Bu isimde bir dosya zaten var.'); return; }
      await FileSystem.writeAsStringAsync(uri, '');
      setFormName('');
      setModal(null);
      await loadFiles(activeProject);
      setNotice(name + ' oluşturuldu.');
    } catch (error: any) {
      Alert.alert('Dosya oluşturulamadı', error?.message || 'Bilinmeyen hata.');
    } finally { setWorking(false); }
  };

  const editFile = async (file: FileEntry) => {
    // Open the editor immediately so a slow file read never looks like a dead tap.
    setEditingFile(file);
    setEditorText('');
    setNotice(file.name + ' açılıyor…');
    try {
      const content = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.UTF8 });
      setEditorText(content);
    } catch (error: any) {
      setEditingFile(null);
      Alert.alert('Dosya açılamadı', error?.message || 'Dosya okunamadı.');
    }
  };

  const saveFile = async () => {
    if (!editingFile) return;
    setWorking(true);
    try {
      await FileSystem.writeAsStringAsync(editingFile.uri, editorText);
      setNotice(editingFile.name + ' kaydedildi.');
      setEditingFile(null);
      if (activeProject) await loadFiles(activeProject);
    } catch (error: any) {
      Alert.alert('Kaydedilemedi', error?.message || 'Dosya yazılamadı.');
    } finally { setWorking(false); }
  };

  const exportBackup = async () => {
    setWorking(true);
    try {
      const allProjects = await db?.getAllAsync<Project>('SELECT * FROM projects ORDER BY name');
      const payload = [];
      for (const project of allProjects || []) {
        const projectFiles = await collectProjectFiles(ROOT + project.id + '/');
        payload.push({ project, files: projectFiles });
      }
      const backup = { format: 'ATOLYE360_BACKUP_V2', exportedAt: new Date().toISOString(), projects: payload };
      const backupDir = ROOT + 'backups/';
      await FileSystem.makeDirectoryAsync(backupDir, { intermediates: true });
      const target = backupDir + 'atolye360-backup-' + Date.now() + '.json';
      await FileSystem.writeAsStringAsync(target, JSON.stringify(backup, null, 2));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(target, { mimeType: 'application/json', dialogTitle: 'ATÖLYE360 yedeğini paylaş' });
      else Alert.alert('Yedek hazır', target);
      setNotice('Yedek paketi oluşturuldu.');
    } catch (error: any) {
      Alert.alert('Yedek alınamadı', error?.message || 'Bilinmeyen hata.');
    } finally { setWorking(false); }
  };

  const importBackup = async () => {
    setWorking(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.[0]) return;
      const raw = await FileSystem.readAsStringAsync(picked.assets[0].uri);
      const backup = JSON.parse(raw);
      if (!['ATOLYE360_BACKUP_V1','ATOLYE360_BACKUP_V2'].includes(backup.format) || !Array.isArray(backup.projects)) {
        throw new Error('Bu dosya ATÖLYE360 yedeği değil.');
      }
      if (!db) throw new Error('Veritabanı hazır değil.');
      for (const item of backup.projects) {
        const old = item.project as Project;
        const id = makeId();
        const now = new Date().toISOString();
        const folder = ROOT + id + '/';
        await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
        for (const file of item.files || []) {
          const path = String(file.path || file.name || 'restored.txt');
          if (!safeRelativePath(path) || typeof file.content !== 'string') throw new Error('Yedekte geçersiz dosya yolu veya içerik bulundu: ' + path);
          const parts = path.split('/');
          const name = parts.pop()!;
          const directory = folder + (parts.length ? parts.join('/') + '/' : '');
          await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
          await FileSystem.writeAsStringAsync(directory + name, file.content);
        }
        await db.runAsync(
          'INSERT INTO projects (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          id, old.name + ' (Yedekten)', old.description || '', now, now
        );
      }
      await refreshProjects(db);
      setNotice('Yedek projeleri geri yüklendi.');
      Alert.alert('Geri yükleme tamamlandı', 'Yedekteki projeler yeni kopyalar olarak eklendi.');
    } catch (error: any) {
      Alert.alert('Geri yükleme başarısız', error?.message || 'Yedek okunamadı.');
    } finally { setWorking(false); }
  };

  const deleteProject = (project: Project) => {
    Alert.alert('Projeyi sil', project.name + ' ve içindeki dosyalar silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sil', style: 'destructive', onPress: async () => {
        try {
          await FileSystem.deleteAsync(ROOT + project.id + '/', { idempotent: true });
          await db?.runAsync('DELETE FROM projects WHERE id = ?', project.id);
          await refreshProjects();
          if (activeProject?.id === project.id) { setActiveProject(null); setScreen('projects'); }
        } catch (error: any) { Alert.alert('Silinemedi', error?.message || 'Bilinmeyen hata.'); }
      }}
    ]);
  };

  const title = useMemo(() => previewHtml !== null ? previewTitle : editingFile ? editingFile.name : screen === 'projects' ? 'Projelerim' : screen === 'files' ? activeProject?.name || 'Dosyalar' : screen === 'backup' ? 'Yedekleme' : screen === 'bridge' ? 'Yapay Zekâ Köprüsü' : screen === 'build' ? 'Derleme Merkezi' : 'Ayarlar', [previewHtml, previewTitle, editingFile, screen, activeProject]);

  if (busy) return <SafeAreaView style={s.center}><StatusBar style="light"/><ActivityIndicator size="large" color="#64B5F6"/><Text style={s.muted}>ATÖLYE360 hazırlanıyor…</Text></SafeAreaView>;

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar style="light"/>
      <View style={s.header}>
        <View style={s.brandMark}><Text style={s.brandMarkText}>A</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={s.brand}>ATÖLYE360</Text>
          <Text style={s.headerSub}>{editingFile ? 'Kod ve dosya düzenleyici' : 'Yerel yazılım atölyen'}</Text>
        </View>
        <View style={s.localBadge}><View style={s.dot}/><Text style={s.localText}>YEREL</Text></View>
      </View>

      <View style={s.pageHeading}>
        {previewHtml !== null ? <Pressable onPress={() => setPreviewHtml(null)} style={s.back}><Text style={s.backText}>‹</Text></Pressable> : editingFile ? <Pressable onPress={() => setEditingFile(null)} style={s.back}><Text style={s.backText}>‹</Text></Pressable> : null}
        <View style={{ flex: 1 }}>
          <Text style={s.pageTitle}>{title}</Text>
          <Text style={s.pageSub}>{previewHtml !== null ? 'Yerel HTML önizlemesi' : editingFile ? 'Değişiklikler yalnızca Kaydet dediğinde yazılır.' : notice}</Text>
        </View>
        {screen === 'projects' && !editingFile ? <Pressable style={s.addButton} onPress={() => { setFormName(''); setModal('project'); }}><Text style={s.addButtonText}>＋</Text></Pressable> : null}
        {screen === 'files' && activeProject && !editingFile ? <Pressable style={s.addButton} onPress={() => { setFormName(''); setModal('file'); }}><Text style={s.addButtonText}>＋</Text></Pressable> : null}
      </View>

      {previewHtml !== null ? (
        <View style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
          <WebView source={{ html: previewHtml }} originWhitelist={['*']} javaScriptEnabled domStorageEnabled style={{ flex: 1 }} />
        </View>
      ) : editingFile ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={s.editorBar}><Text style={s.editorFile}>{editingFile.name}</Text><Text style={s.editorHint}>Düz metin editörü</Text></View>
          <TextInput
            style={s.editor}
            value={editorText}
            onChangeText={setEditorText}
            multiline
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            placeholder="Kodunu buraya yaz…"
            placeholderTextColor="#70A77B"
          />
          <View style={s.editorActions}>
            <Pressable style={s.secondaryButton} onPress={() => setEditingFile(null)}><Text style={s.secondaryText}>İptal</Text></Pressable>
            {editingFile.name.toLowerCase().endsWith('.html') ? <Pressable style={s.secondaryButton} onPress={() => { setPreviewTitle(editingFile.name); setPreviewHtml(editorText); }}><Text style={s.secondaryText}>Önizle</Text></Pressable> : null}
            <Pressable style={s.primaryButton} onPress={saveFile} disabled={working}><Text style={s.primaryText}>{working ? 'Kaydediliyor…' : 'Kaydet'}</Text></Pressable>
          </View>
        </KeyboardAvoidingView>
      ) : (
        <ScrollView contentContainerStyle={s.content}>
          {screen === 'projects' && (
            <>
              <View style={s.hero}>
                <Text pointerEvents="none" style={s.matrixRain}>01001011  10100101  01011010{"\n"}10110100  01001001  11010010</Text>
                <Text style={s.heroEyebrow}>◈ SİSTEME HOŞ GELDİN · ÇALIŞMA ALANIN</Text>
                <Text style={s.heroTitle}>Fikirlerini{"\n"}uygulamaya dönüştür.</Text>
                <Text style={s.heroBody}>Projelerini oluştur, kaynak dosyalarını telefonda sakla ve geliştirme sürecini tek yerden yönet.</Text>
                <View style={s.heroStats}><View><Text style={s.statValue}>{projects.length}</Text><Text style={s.statLabel}>PROJE</Text></View><View><Text style={s.statValue}>1.3.6</Text><Text style={s.statLabel}>ATÖLYE SÜRÜMÜ</Text></View><View><Text style={s.statValue}>CİHAZ</Text><Text style={s.statLabel}>DEPOLAMA</Text></View></View>
              </View>
              <View style={s.sectionHeader}><Text style={s.sectionTitle}>Projelerim</Text><Text style={s.sectionMeta}>{projects.length} kayıt</Text></View>
              {projects.length === 0 ? (
                <View style={s.empty}>
                  <Text style={s.emptyIcon}>⌘</Text><Text style={s.emptyTitle}>Henüz proje yok</Text>
                  <Text style={s.emptyBody}>İlk projenizi oluşturun. Dosyalarınız bu cihazda saklanacak.</Text>
                  <Pressable style={s.primaryButton} onPress={() => { setFormName(''); setModal('project'); }}><Text style={s.primaryText}>＋ İlk projeyi oluştur</Text></Pressable>
                </View>
              ) : projects.map(project => (
                <Pressable key={project.id} style={s.projectCard} onPress={() => openProject(project)}>
                  <View style={s.projectIcon}><Text style={s.projectIconText}>{project.name.slice(0, 1).toUpperCase()}</Text></View>
                  <View style={{ flex: 1 }}><Text style={s.projectName}>{project.name}</Text><Text style={s.projectDescription}>{project.description || 'Yerel proje'} · {formatDate(project.updated_at)}</Text></View>
                  <Pressable hitSlop={12} onPress={() => deleteProject(project)}><Text style={s.more}>•••</Text></Pressable>
                </Pressable>
              ))}
              <View style={s.infoCard}><Text style={s.infoTitle}>Yerel AI kodlama</Text><Text style={s.infoBody}>Proje dosyaları cihazında kalır. AI çalışma paketiyle kod değişiklikleri içe aktarılır; her uygulama öncesinde geri dönüş noktası alınır.</Text></View>
            </>
          )}

          {screen === 'files' && activeProject && (
            <>
              <View style={s.projectBanner}><Text style={s.bannerLabel}>AKTİF PROJE</Text><Text style={s.bannerName}>{activeProject.name}</Text><Text style={s.bannerDesc}>Kaynak dosyaları bu cihazın özel uygulama alanında.</Text></View>
              <View style={s.sectionHeader}><Text style={s.sectionTitle}>Dosyalar</Text><Text style={s.sectionMeta}>{files.length} dosya</Text></View>
              {files.length === 0 ? <View style={s.empty}><Text style={s.emptyTitle}>Dosya bulunamadı</Text><Text style={s.emptyBody}>Yeni bir dosya ekleyerek başlayın.</Text></View> : files.map(file => (
                <Pressable key={file.uri} style={s.fileRow} onPress={() => editFile(file)}>
                  <View style={s.fileIcon}><Text style={s.fileIconText}>{file.name.split('.').pop()?.toUpperCase().slice(0, 3) || 'TXT'}</Text></View>
                  <View style={{ flex: 1 }}><Text style={s.fileName}>{file.name}</Text><Text style={s.fileMeta}>{typeof file.size === 'number' ? Math.max(1, Math.round(file.size / 1024)) + ' KB' : 'Dosya'} · Düzenlemek için dokun</Text></View>
                  <Text style={s.chevron}>›</Text>
                </Pressable>
              ))}
              <Pressable style={s.secondaryButton} onPress={() => { setActiveProject(null); setScreen('projects'); }}><Text style={s.secondaryText}>‹ Projelere dön</Text></Pressable>
            </>
          )}

          {screen === 'backup' && (
            <>
              <View style={s.hero}><Text style={s.heroEyebrow}>VERİ GÜVENLİĞİ</Text><Text style={s.heroTitle}>Projelerin güvende kalsın.</Text><Text style={s.heroBody}>Projeleri JSON yedek paketi olarak dışa aktarabilir, başka bir cihazda geri yükleyebilirsin.</Text></View>
              <View style={s.actionCard}><Text style={s.actionTitle}>Yedek oluştur</Text><Text style={s.actionBody}>Projelerin ve alt klasörlerdeki kaynak dosyalarını tek bir yedek dosyasına aktar.</Text><Pressable style={s.primaryButton} onPress={exportBackup} disabled={working}><Text style={s.primaryText}>{working ? 'Hazırlanıyor…' : 'Yedek oluştur ve paylaş'}</Text></Pressable></View>
              <View style={s.actionCard}><Text style={s.actionTitle}>Yedekten geri yükle</Text><Text style={s.actionBody}>Daha önce oluşturduğun ATÖLYE360 JSON yedeğini seç. Mevcut projelerin silinmez; yedekler yeni kopyalar olarak eklenir.</Text><Pressable style={s.secondaryButton} onPress={importBackup} disabled={working}><Text style={s.secondaryText}>Yedek dosyası seç</Text></Pressable></View>
              <Text style={s.footnote}>Yedekler cihazında saklanır. Gizli anahtarlar, veritabanı dosyaları ve derleme paketleri güvenlik nedeniyle yedeğe alınmaz.</Text>
              <LocalVersionHistory projects={projects} root={ROOT} />
            </>
          )}

          {screen === 'bridge' && <LocalAIBridge projects={projects} root={ROOT} />}
          {screen === 'build' && <BuildCenter projects={projects} root={ROOT} />}

          {screen === 'settings' && (
            <>
              <View style={s.hero}><Text style={s.heroEyebrow}>SİSTEM BİLGİSİ</Text><Text style={s.heroTitle}>ATÖLYE360</Text><Text style={s.heroBody}>Yerel öncelikli mobil yazılım atölyesi.</Text></View>
              <View style={s.settingRow}><Text style={s.settingTitle}>Uygulama sürümü</Text><Text style={s.settingValue}>1.3.1</Text></View>
              <View style={s.settingRow}><Text style={s.settingTitle}>Depolama modeli</Text><Text style={s.settingValue}>Cihaz içi özel alan</Text></View>
              <View style={s.settingRow}><Text style={s.settingTitle}>Proje veritabanı</Text><Text style={s.settingValue}>SQLite</Text></View>
              <View style={s.settingRow}><Text style={s.settingTitle}>Derleme yaklaşımı</Text><Text style={s.settingValue}>Hibrit (yerel + bulut)</Text></View>
              <View style={s.infoCard}><Text style={s.infoTitle}>Sıradaki geliştirmeler</Text><Text style={s.infoBody}>Otomatik AI sürüm noktaları ve yerel kod değişiklikleri. Doğrudan ChatGPT API bağlantısı bu sürümde yoktur.</Text></View>
            </>
          )}
        </ScrollView>
      )}

      {!editingFile && (
        <View style={s.tabBar}>
          {([
            ['projects', '⌂', 'Projeler'],
            ['files', '▤', 'Dosyalar'],
            ['backup', '↥', 'Yedekler'],
            ['bridge', '↔', 'AI Köprü'],
            ['build', '▣', 'Derleme'],
            ['settings', '⚙', 'Ayarlar']
          ] as [Screen, string, string][]).map(([key, icon, label]) => (
            <Pressable key={key} style={s.tab} onPress={() => { setScreen(key); if (key !== 'files') setActiveProject(null); }}>
              <Text style={[s.tabIcon, screen === key && s.tabActive]}>{icon}</Text>
              <Text style={[s.tabLabel, screen === key && s.tabLabelActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <Modal visible={!!modal} transparent animationType="fade" onRequestClose={() => setModal(null)}>
        <View style={s.modalShade}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>{modal === 'project' ? 'Yeni proje oluştur' : 'Yeni dosya oluştur'}</Text>
            <Text style={s.modalHint}>{modal === 'project' ? 'Projenin adını yaz.' : 'Örnek: App.tsx, README.md, styles.css'}</Text>
            <TextInput value={formName} onChangeText={setFormName} placeholder={modal === 'project' ? 'Proje adı' : 'Dosya adı'} placeholderTextColor="#70A77B" style={s.modalInput} autoFocus />
            <View style={s.modalActions}>
              <Pressable style={s.secondaryButton} onPress={() => setModal(null)}><Text style={s.secondaryText}>Vazgeç</Text></Pressable>
              <Pressable style={s.primaryButton} onPress={modal === 'project' ? createProject : createFile} disabled={working || !formName.trim()}><Text style={s.primaryText}>{working ? 'Oluşturuluyor…' : 'Oluştur'}</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#020905' },
  center: { flex: 1, backgroundColor: '#020905', alignItems: 'center', justifyContent: 'center', gap: 14 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 13, gap: 11, backgroundColor: '#04150B', borderBottomWidth: 1, borderBottomColor: '#0B4D1B' },
  brandMark: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#00A83B', alignItems: 'center', justifyContent: 'center' },
  brandMarkText: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  brand: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', letterSpacing: 1.2 },
  headerSub: { color: '#A4D8B0', fontSize: 11, marginTop: 2 },
  localBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#063A18', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 20 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#00FF66' },
  localText: { color: '#66FF99', fontSize: 9, fontWeight: '900', letterSpacing: 1 },
  pageHeading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 15, gap: 10, backgroundColor: '#020B06' },
  pageTitle: { color: '#FFFFFF', fontSize: 21, fontWeight: '800' },
  pageSub: { color: '#8ABF96', fontSize: 11, marginTop: 4 },
  addButton: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#008F32', alignItems: 'center', justifyContent: 'center' },
  addButtonText: { color: '#FFFFFF', fontSize: 27, lineHeight: 30, fontWeight: '400' },
  back: { width: 32, alignItems: 'center' },
  backText: { color: '#FFFFFF', fontSize: 34 },
  content: { padding: 17, paddingBottom: 30, gap: 13, backgroundColor: '#020905', flexGrow: 1 },
  hero: { backgroundColor: '#061D0C', borderRadius: 19, padding: 19, borderWidth: 1, borderColor: '#087A2A', gap: 8 },
  heroEyebrow: { color: '#00FF66', fontSize: 10, fontWeight: '900', letterSpacing: 1.5 },
  matrixRain: { position: 'absolute', right: 8, top: 8, color: '#00FF66', opacity: 0.16, fontSize: 12, lineHeight: 19, fontFamily: 'monospace', textAlign: 'right' },
  heroTitle: { color: '#FFFFFF', fontSize: 27, lineHeight: 33, fontWeight: '900' },
  heroBody: { color: '#B6C9D9', fontSize: 12, lineHeight: 19 },
  heroStats: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: '#0B5A20', paddingTop: 13, marginTop: 7 },
  statValue: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  statLabel: { color: '#91AFC5', fontSize: 8, fontWeight: '800', marginTop: 3 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  sectionTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  sectionMeta: { color: '#6C9C75', fontSize: 11 },
  projectCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#04150B', borderWidth: 1, borderColor: '#0A3B18', borderRadius: 15, padding: 13 },
  projectIcon: { width: 43, height: 43, borderRadius: 13, backgroundColor: '#075A20', alignItems: 'center', justifyContent: 'center' },
  projectIconText: { color: '#FFFFFF', fontWeight: '900', fontSize: 19 },
  projectName: { color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
  projectDescription: { color: '#83B88E', fontSize: 10, marginTop: 4 },
  more: { color: '#A9C2D7', fontSize: 16, paddingHorizontal: 5 },
  empty: { alignItems: 'center', backgroundColor: '#04150B', borderRadius: 17, padding: 23, gap: 9, borderWidth: 1, borderColor: '#0A3B18' },
  emptyIcon: { color: '#00FF66', fontSize: 35 },
  emptyTitle: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  emptyBody: { color: '#8ABF96', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  infoCard: { backgroundColor: '#04150B', borderRadius: 15, padding: 15, borderWidth: 1, borderColor: '#0A3B18', gap: 6, marginTop: 5 },
  infoTitle: { color: '#D7E9F8', fontWeight: '800', fontSize: 13 },
  infoBody: { color: '#92AABD', fontSize: 11, lineHeight: 18 },
  projectBanner: { backgroundColor: '#061D0C', borderRadius: 16, padding: 16, gap: 5 },
  bannerLabel: { color: '#00FF66', fontWeight: '900', fontSize: 9, letterSpacing: 1.3 },
  bannerName: { color: '#FFFFFF', fontSize: 22, fontWeight: '900' },
  bannerDesc: { color: '#A9C2D7', fontSize: 11 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, backgroundColor: '#04150B', borderRadius: 13, borderWidth: 1, borderColor: '#0A3B18' },
  fileIcon: { width: 40, height: 40, borderRadius: 11, backgroundColor: '#1A4D6E', alignItems: 'center', justifyContent: 'center' },
  fileIconText: { color: '#9EDAFF', fontSize: 10, fontWeight: '900' },
  fileName: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  fileMeta: { color: '#8DA7BC', fontSize: 10, marginTop: 4 },
  chevron: { color: '#75A5C7', fontSize: 26 },
  tabBar: { flexDirection: 'row', backgroundColor: '#031008', borderTopWidth: 1, borderTopColor: '#0A3B18', paddingTop: 8, paddingBottom: Platform.OS === 'android' ? 8 : 4 },
  tab: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 3 },
  tabIcon: { color: '#718DA5', fontSize: 22, fontWeight: '700' },
  tabActive: { color: '#00FF66' },
  tabLabel: { color: '#718DA5', fontSize: 9, fontWeight: '700' },
  tabLabelActive: { color: '#8DD2FF' },
  editorBar: { paddingHorizontal: 16, paddingVertical: 9, backgroundColor: '#04150B', flexDirection: 'row', justifyContent: 'space-between' },
  editorFile: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  editorHint: { color: '#8DA7BC', fontSize: 10 },
  editor: { flex: 1, margin: 12, padding: 13, borderRadius: 12, backgroundColor: '#020B06', borderWidth: 1, borderColor: '#0B5A20', color: '#D7E8F5', fontFamily: Platform.OS === 'android' ? 'monospace' : 'Courier', fontSize: 12, lineHeight: 19 },
  editorActions: { flexDirection: 'row', gap: 10, padding: 12, backgroundColor: '#031008' },
  primaryButton: { backgroundColor: '#008F32', borderRadius: 11, paddingHorizontal: 16, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  secondaryButton: { backgroundColor: '#073A18', borderRadius: 11, paddingHorizontal: 16, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: '#C6F5D0', fontSize: 12, fontWeight: '800' },
  actionCard: { backgroundColor: '#04150B', borderRadius: 16, padding: 16, gap: 9, borderWidth: 1, borderColor: '#0A3B18' },
  actionTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  actionBody: { color: '#8ABF96', fontSize: 11, lineHeight: 18 },
  footnote: { color: '#728CA3', fontSize: 10, lineHeight: 16 },
  settingRow: { flexDirection: 'row', justifyContent: 'space-between', padding: 14, backgroundColor: '#04150B', borderRadius: 12 },
  settingTitle: { color: '#B8E8C0', fontSize: 12 },
  settingValue: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  modalShade: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'center', padding: 22 },
  modalCard: { backgroundColor: '#04150B', borderRadius: 18, padding: 19, borderWidth: 1, borderColor: '#0B5A20', gap: 10 },
  modalTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  modalHint: { color: '#9BCFA5', fontSize: 11 },
  modalInput: { backgroundColor: '#020905', color: '#FFFFFF', borderRadius: 11, borderWidth: 1, borderColor: '#0B5A20', padding: 13, fontSize: 14 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 5 },
  muted: { color: '#B8E8C0', fontSize: 13 }
});
