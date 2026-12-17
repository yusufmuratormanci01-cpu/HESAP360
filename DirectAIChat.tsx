import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';

type Props = { projectId: string; projectName: string; root: string };
type Message = { role: 'user' | 'assistant'; text: string };
type PatchFile = { path: string; content: string };

const KEY_NAME = 'atolye360.openai.api-key';
const MODEL_NAME = 'gpt-4.1-mini';
const OMIT_DIRS = new Set(['node_modules', '.git', '.expo', '.gradle', 'build', 'dist', 'coverage']);
const OMIT_EXT = new Set(['apk','aab','zip','png','jpg','jpeg','webp','gif','pdf','db','sqlite','keystore','jks','mp4','mov','mp3','wav','jar','class','so','dex','bin']);
const MAX_CONTEXT = 60000;
const MAX_FILES = 200;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

function safePath(value: string) {
  if (!value || value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false;
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || OMIT_DIRS.has(part) || part.startsWith('.env') ||
    ['.npmrc','.pypirc','id_rsa','id_ed25519','credentials','secrets'].includes(part.toLowerCase()))) return false;
  const ext = value.toLowerCase().split('.').pop() || '';
  return !OMIT_EXT.has(ext);
}

async function collectProjectFiles(folder: string): Promise<PatchFile[]> {
  const files: PatchFile[] = [];
  let total = 0;
  async function walk(dir: string, prefix = ''): Promise<void> {
    const names = await FileSystem.readDirectoryAsync(dir).catch(() => []);
    for (const name of names) {
      const relative = prefix ? prefix + '/' + name : name;
      if (!safePath(relative)) continue;
      const uri = dir + name;
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) continue;
      if (info.isDirectory) {
        await walk(uri + '/', relative);
      } else if (typeof info.size === 'number' && info.size <= MAX_FILE_BYTES) {
        const content = await FileSystem.readAsStringAsync(uri).catch(() => '');
        const bytes = unescape(encodeURIComponent(content)).length;
        total += bytes;
        if (files.length >= MAX_FILES) throw new Error('Proje 200 dosya sınırını aşıyor.');
        if (total > MAX_TOTAL_BYTES) throw new Error('Proje kaynakları 4 MB sınırını aşıyor.');
        files.push({ path: relative, content });
      }
    }
  }
  await walk(folder);
  return files;
}

async function readProjectContext(folder: string): Promise<string> {
  const files = await collectProjectFiles(folder);
  const parts: string[] = [];
  let total = 0;
  for (const file of files) {
    const block = '\n--- FILE: ' + file.path + ' ---\n' + file.content + '\n';
    if (total + block.length > MAX_CONTEXT) break;
    parts.push(block);
    total += block.length;
  }
  return parts.join('');
}

function parsePatch(text: string): PatchFile[] | null {
  let candidate = text.trim();
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidate = fenced[1].trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(candidate.slice(start, end + 1));
    if (value?.format !== 'ATOLYE360_AI_PATCH_V1' || !Array.isArray(value.files)) return null;
    return value.files as PatchFile[];
  } catch {
    return null;
  }
}

export default function DirectAIChat({ projectId, projectName, root }: Props) {
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', text: 'ATÖLYE360 yazılım asistanı hazır. Seçili projenin kaynak kodlarını okuyabilir, kod üretebilir, hataları inceleyebilir ve onayından sonra değişiklikleri projeye uygulayabilirim.' }
  ]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(KEY_NAME).then(value => setHasKey(!!value)).catch(() => setHasKey(false));
  }, []);

  const saveKey = async () => {
    const value = apiKey.trim();
    if (!value.startsWith('sk-') || value.length < 20) {
      Alert.alert('API anahtarı geçersiz', 'OpenAI API anahtarını kontrol et.');
      return;
    }
    try {
      await SecureStore.setItemAsync(KEY_NAME, value);
      setApiKey('');
      setHasKey(true);
      setShowKey(false);
      Alert.alert('Kaydedildi', 'API anahtarı cihazın güvenli alanında saklandı.');
    } catch (error: any) {
      Alert.alert('Kaydedilemedi', error?.message || 'Güvenli depolama açılamadı.');
    }
  };

  const removeKey = async () => {
    await SecureStore.deleteItemAsync(KEY_NAME);
    setHasKey(false);
    setApiKey('');
    Alert.alert('Bağlantı kaldırıldı', 'Bu cihazda saklanan API anahtarı silindi.');
  };

  const applyPatch = async (items: PatchFile[]) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!Array.isArray(items) || !items.length || items.length > MAX_FILES) throw new Error('Değişiklik paketi boş veya dosya sınırını aşıyor.');
      const seen = new Set<string>();
      let total = 0;
      const operations: PatchFile[] = [];
      for (const item of items) {
        const path = String(item?.path || '');
        if (!safePath(path)) throw new Error('Güvenli olmayan dosya yolu reddedildi: ' + path);
        if (seen.has(path)) throw new Error('Pakette yinelenen dosya yolu var: ' + path);
        if (typeof item.content !== 'string') throw new Error(path + ' dosyasının içeriği metin olmalı.');
        const bytes = unescape(encodeURIComponent(item.content)).length;
        if (bytes > MAX_FILE_BYTES) throw new Error(path + ' dosyası 512 KB sınırını aşıyor.');
        total += bytes;
        if (total > MAX_TOTAL_BYTES) throw new Error('Değişiklik paketi 4 MB sınırını aşıyor.');
        seen.add(path);
        operations.push({ path, content: item.content });
      }

      const currentFiles = await collectProjectFiles(root + projectId + '/');
      const snapshotId = Date.now().toString(36);
      const snapshotDir = root + 'versions/' + projectId + '/';
      await FileSystem.makeDirectoryAsync(snapshotDir, { intermediates: true });
      await FileSystem.writeAsStringAsync(snapshotDir + snapshotId + '.json', JSON.stringify({
        format: 'ATOLYE360_VERSION_V1',
        id: snapshotId,
        name: projectName,
        createdAt: new Date().toISOString(),
        projectId,
        files: currentFiles
      }));

      const base = root + projectId + '/';
      for (const operation of operations) {
        const parts = operation.path.split('/');
        const name = parts.pop()!;
        const directory = base + (parts.length ? parts.join('/') + '/' : '');
        await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
        await FileSystem.writeAsStringAsync(directory + name, operation.content);
      }
      setMessages(current => [...current, { role: 'assistant', text: '✓ ' + operations.length + ' dosya projeye uygulandı. Uygulama öncesi otomatik geri dönüş noktası oluşturuldu. Derleme Merkezi üzerinden kodu denetleyebilirsin.' }]);
      Alert.alert('Kod uygulandı', operations.length + ' dosya güncellendi. Otomatik geri dönüş noktası kaydedildi.');
    } catch (error: any) {
      Alert.alert('Kod uygulanamadı', error?.message || 'Bilinmeyen hata.');
    } finally {
      setBusy(false);
    }
  };

  const confirmApply = (text: string) => {
    const patch = parsePatch(text);
    if (!patch) {
      Alert.alert('Kod paketi bulunamadı', 'AI yanıtında geçerli ATOLYE360_AI_PATCH_V1 JSON paketi yok.');
      return;
    }
    Alert.alert(
      'AI kod değişikliklerini uygula',
      projectName + ' projesinde ' + patch.length + ' dosya oluşturulacak veya güncellenecek. Önce otomatik geri dönüş noktası alınacak.',
      [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Uygula', onPress: () => { void applyPatch(patch); } }
      ]
    );
  };

  const send = async () => {
    const prompt = draft.trim();
    if (!prompt || busy) return;
    const key = await SecureStore.getItemAsync(KEY_NAME);
    if (!key) {
      Alert.alert('AI bağlantısı gerekli', 'OpenAI API anahtarı cihazın güvenli alanında bulunamadı.');
      setShowKey(true);
      return;
    }
    const next = [...messages, { role: 'user' as const, text: prompt }];
    setMessages(next);
    setDraft('');
    setBusy(true);
    try {
      const context = await readProjectContext(root + projectId + '/');
      const history = next.slice(-12).map(item => ({ role: item.role, content: [{ type: 'input_text', text: item.text }] }));
      const developerText = [
        'Sen ATÖLYE360 içindeki yazılım geliştirme motorusun. Seçili proje: ' + projectName + '.',
        'Kaynak bağlamını incele. Kullanıcı kod değişikliği, yeni özellik veya hata düzeltmesi istediğinde sadece değişen dosyaların TAM içeriğini üret.',
        'Kod değişikliği yanıtını yalnızca şu JSON biçiminde ver; Markdown çiti veya açıklama ekleme:',
        '{"format":"ATOLYE360_AI_PATCH_V1","files":[{"path":"relative/path","content":"complete file content"}]}',
        'Dosya yolları proje köküne göre göreli olmalı. Gizli anahtar, .env, kimlik bilgisi veya binary dosya üretme. Dosya silme önerme.',
        'Kullanıcı yalnızca açıklama veya soru sorarsa normal metinle yanıt ver.',
        'Var olan mimariyi koru; istenmeyen özellik ekleme. Eksik bilgi varsa tek bir net soru sor.',
        '\nPROJE KAYNAK BAĞLAMI:\n' + (context || 'Projede okunabilir metin dosyası bulunamadı.')
      ].join('\n');
      const input = [
        { role: 'developer', content: [{ type: 'input_text', text: developerText }] },
        ...history
      ];
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: MODEL_NAME, input, max_output_tokens: 8000 })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message || 'OpenAI API isteği başarısız (' + response.status + ').');
      let answer = typeof data.output_text === 'string' ? data.output_text : '';
      if (!answer && Array.isArray(data.output)) {
        answer = data.output.flatMap((item: any) => item.content || []).filter((part: any) => part.type === 'output_text').map((part: any) => part.text).join('\n');
      }
      if (!answer) throw new Error('AI yanıtı boş döndü.');
      setMessages(current => [...current, { role: 'assistant', text: answer }]);
    } catch (error: any) {
      setMessages(current => [...current, { role: 'assistant', text: 'Bağlantı hatası: ' + (error?.message || 'Bilinmeyen hata') }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.eyebrow}>DOĞRUDAN AI KOD MOTORU</Text>
      <Text style={s.title}>ATÖLYE360 yazılım asistanı</Text>
      <Text style={s.body}>Seçili projenin kaynak kodlarını okur, kod üretir ve değişiklikleri onayından sonra projeye yazar. API anahtarı Android güvenli alanında saklanır.</Text>
      <View style={s.row}>
        <View style={[s.dot, hasKey && s.dotOn]}/>
        <Text style={s.status}>{hasKey ? 'OpenAI bağlantı anahtarı kayıtlı' : 'OpenAI API anahtarı bulunamadı'}</Text>
        <Pressable onPress={() => setShowKey(v => !v)}><Text style={s.link}>{showKey ? 'Kapat' : hasKey ? 'Değiştir' : 'Bağla'}</Text></Pressable>
      </View>
      {showKey && <View style={s.keyBox}>
        <TextInput value={apiKey} onChangeText={setApiKey} placeholder="OpenAI API key (sk-…)" placeholderTextColor="#718BA2" secureTextEntry autoCapitalize="none" autoCorrect={false} style={s.input}/>
        <Pressable style={s.primary} onPress={saveKey}><Text style={s.primaryText}>Güvenli kaydet</Text></Pressable>
        {hasKey ? <Pressable style={s.remove} onPress={removeKey}><Text style={s.removeText}>Kayıtlı anahtarı sil</Text></Pressable> : null}
      </View>}
      <ScrollView style={s.chat} contentContainerStyle={{ gap: 9 }} nestedScrollEnabled>
        {messages.map((message, index) => {
          const hasPatch = message.role === 'assistant' && !!parsePatch(message.text);
          return <View key={index} style={[s.bubble, message.role === 'user' ? s.userBubble : s.aiBubble]}>
            <Text style={s.role}>{message.role === 'user' ? 'SEN' : 'ATÖLYE AI'}</Text>
            <Text selectable style={s.message}>{message.text}</Text>
            {hasPatch ? <Pressable style={s.applyButton} onPress={() => confirmApply(message.text)} disabled={busy}>
              <Text style={s.applyButtonText}>Üretilen kodu projeye uygula</Text>
            </Pressable> : null}
          </View>;
        })}
        {busy ? <View style={s.loading}><ActivityIndicator color="#72C9FF"/><Text style={s.status}>Proje inceleniyor veya kod uygulanıyor…</Text></View> : null}
      </ScrollView>
      <TextInput value={draft} onChangeText={setDraft} placeholder="Projede ne geliştirelim?" placeholderTextColor="#718BA2" multiline style={s.input}/>
      <Pressable style={[s.primary, (busy || !draft.trim()) && s.disabled]} onPress={send} disabled={busy || !draft.trim()}>
        <Text style={s.primaryText}>{busy ? 'İşleniyor…' : 'Kod üret / AI asistanına gönder'}</Text>
      </Pressable>
      <Text style={s.foot}>Model: {MODEL_NAME} · Gizli dosyalar ve derleme çıktıları bağlama alınmaz. API kullanımı hesabına ücret yansıtabilir.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#102B46', borderRadius: 16, padding: 15, borderWidth: 1, borderColor: '#1D3D58', gap: 10 },
  eyebrow: { color: '#69C5FF', fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  title: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  body: { color: '#A9C1D5', fontSize: 10, lineHeight: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#D5A84B' },
  dotOn: { backgroundColor: '#5BD3A0' },
  status: { color: '#B6C9D9', fontSize: 10, flex: 1 },
  link: { color: '#69C5FF', fontSize: 11, fontWeight: '900' },
  keyBox: { gap: 8, padding: 10, backgroundColor: '#0B2239', borderRadius: 10 },
  chat: { maxHeight: 340, minHeight: 140, backgroundColor: '#0B2239', borderRadius: 11, padding: 9 },
  bubble: { borderRadius: 10, padding: 10, gap: 5 },
  userBubble: { backgroundColor: '#16496D', alignSelf: 'flex-end', maxWidth: '94%' },
  aiBubble: { backgroundColor: '#142F48', alignSelf: 'stretch' },
  role: { color: '#69C5FF', fontSize: 9, fontWeight: '900' },
  message: { color: '#E4EFF7', fontSize: 11, lineHeight: 17 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
  input: { backgroundColor: '#071B30', color: '#FFFFFF', borderColor: '#34536D', borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 12, minHeight: 44 },
  primary: { backgroundColor: '#176A99', borderRadius: 10, padding: 13, alignItems: 'center' },
  primaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  applyButton: { backgroundColor: '#216A54', borderRadius: 9, padding: 11, alignItems: 'center', marginTop: 5 },
  applyButtonText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' },
  remove: { alignItems: 'center', padding: 8 },
  removeText: { color: '#E3A1A1', fontSize: 10, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  foot: { color: '#728CA3', fontSize: 9, lineHeight: 14 }
});
