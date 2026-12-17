import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';

type Props = { projectId: string; projectName: string; root: string };
type Message = { role: 'user' | 'assistant'; text: string };

const KEY_NAME = 'atolye360.openai.api-key';
const MODEL_NAME = 'gpt-4.1-mini';
const OMIT = new Set(['node_modules', '.git', '.expo', '.gradle', 'build', 'dist', 'coverage']);
const MAX_CONTEXT = 60000;

async function readProjectContext(folder: string): Promise<string> {
  const parts: string[] = [];
  let total = 0;
  async function walk(dir: string, prefix = ''): Promise<void> {
    const names = await FileSystem.readDirectoryAsync(dir).catch(() => []);
    for (const name of names) {
      if (OMIT.has(name) || name.startsWith('.env')) continue;
      const relative = prefix ? prefix + '/' + name : name;
      const uri = dir + name;
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) continue;
      if (info.isDirectory) { await walk(uri + '/', relative); continue; }
      if (!info.size || info.size > 120000) continue;
      const ext = relative.toLowerCase().split('.').pop() || '';
      if (['apk','aab','zip','png','jpg','jpeg','webp','gif','pdf','db','sqlite','keystore','jks','mp4','mov','mp3','jar','class','so','dex','bin'].includes(ext)) continue;
      const text = await FileSystem.readAsStringAsync(uri).catch(() => '');
      const block = '\n--- FILE: ' + relative + ' ---\n' + text + '\n';
      if (total + block.length > MAX_CONTEXT) return;
      parts.push(block);
      total += block.length;
      if (total >= MAX_CONTEXT) return;
    }
  }
  await walk(folder);
  return parts.join('');
}

export default function DirectAIChat({ projectId, projectName, root }: Props) {
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', text: 'Merhaba. Seçili projenin kaynak kodlarını inceleyebilir, kod önerebilir ve hata ayıklamana yardımcı olabilirim. İstek gönderdiğinde proje metin dosyaları bağlama eklenir.' }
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
      Alert.alert('Kaydedildi', 'API anahtarı bu cihazın güvenli alanında saklandı.');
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

  const send = async () => {
    const prompt = draft.trim();
    if (!prompt || busy) return;
    const key = await SecureStore.getItemAsync(KEY_NAME);
    if (!key) {
      Alert.alert('AI bağlantısı gerekli', 'Önce OpenAI API anahtarını kaydet.');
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
      const input = [
        { role: 'developer', content: [{ type: 'input_text', text: 'Sen ATÖLYE360 içindeki yazılım geliştirme asistanısın. Kullanıcının seçili projesi: ' + projectName + '. Önce verilen kaynak bağlamını incele. Dosya değiştirme önerilerinde tam dosya yolunu ve tam içeriği belirt. Uygulama dosyalarını kendin değiştirdiğini iddia etme; bu sohbet yalnızca öneri üretir. Gizli anahtar veya .env içeriği isteme.\n\nPROJE KAYNAK BAĞLAMI:\n' + (context || 'Projede okunabilir metin dosyası bulunamadı.') }] },
        ...history
      ];
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: MODEL_NAME, input, max_output_tokens: 2500 })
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
    } finally { setBusy(false); }
  };

  return (
    <View style={s.card}>
      <Text style={s.eyebrow}>DOĞRUDAN AI BAĞLANTISI</Text>
      <Text style={s.title}>OpenAI yazılım asistanı</Text>
      <Text style={s.body}>Bu bağlantı ChatGPT aboneliğini değil, ayrı ücretlendirilen OpenAI API kullanımını kullanır. API anahtarı cihazın SecureStore alanında tutulur; üretim için en güvenli çözüm daha sonra sunucu ara katmanıdır.</Text>
      <View style={s.row}>
        <View style={[s.dot, hasKey && s.dotOn]}/>
        <Text style={s.status}>{hasKey ? 'API anahtarı kayıtlı' : 'API anahtarı henüz eklenmedi'}</Text>
        <Pressable onPress={() => setShowKey(v => !v)}><Text style={s.link}>{showKey ? 'Kapat' : hasKey ? 'Değiştir' : 'Bağla'}</Text></Pressable>
      </View>
      {showKey && <View style={s.keyBox}>
        <TextInput value={apiKey} onChangeText={setApiKey} placeholder="OpenAI API key (sk-…)" placeholderTextColor="#718BA2" secureTextEntry autoCapitalize="none" autoCorrect={false} style={s.input}/>
        <Pressable style={s.primary} onPress={saveKey}><Text style={s.primaryText}>Güvenli kaydet</Text></Pressable>
        {hasKey ? <Pressable style={s.remove} onPress={removeKey}><Text style={s.removeText}>Kayıtlı anahtarı sil</Text></Pressable> : null}
      </View>}
      <ScrollView style={s.chat} contentContainerStyle={{ gap: 9 }} nestedScrollEnabled>
        {messages.map((message, index) => <View key={index} style={[s.bubble, message.role === 'user' ? s.userBubble : s.aiBubble]}>
          <Text style={s.role}>{message.role === 'user' ? 'SEN' : 'ATÖLYE AI'}</Text>
          <Text selectable style={s.message}>{message.text}</Text>
        </View>)}
        {busy ? <View style={s.loading}><ActivityIndicator color="#72C9FF"/><Text style={s.status}>Proje inceleniyor ve yanıt hazırlanıyor…</Text></View> : null}
      </ScrollView>
      <TextInput value={draft} onChangeText={setDraft} placeholder="Projede ne geliştirelim?" placeholderTextColor="#718BA2" multiline style={s.input}/>
      <Pressable style={[s.primary, (busy || !draft.trim()) && s.disabled]} onPress={send} disabled={busy || !draft.trim()}>
        <Text style={s.primaryText}>{busy ? 'Yanıt hazırlanıyor…' : 'AI asistanına gönder'}</Text>
      </Pressable>
      <Text style={s.foot}>Model: {MODEL_NAME} · Gönderimde seçili projenin gizli olmayan metin dosyaları kullanılır. API kullanımı hesabına ücret yansıtabilir.</Text>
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
  remove: { alignItems: 'center', padding: 8 },
  removeText: { color: '#E3A1A1', fontSize: 10, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  foot: { color: '#728CA3', fontSize: 9, lineHeight: 14 }
});