import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type * as SQLite from 'expo-sqlite';
import RepositorySync from './RepositorySync';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string; db: SQLite.SQLiteDatabase | null; onRefresh: () => Promise<void> };

const TOKEN_KEY = 'atolye360.github.token';
const REPO_KEY = 'atolye360.github.repository';
const BRANCH_KEY = 'atolye360.github.branch';

export default function GitHubBridge({ projects, root, db, onRefresh }: Props) {
  const [token, setToken] = useState('');
  const [repository, setRepository] = useState('yusufmuratormanci01-cpu/hesap360-android');
  const [branch, setBranch] = useState('main');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('Henüz bağlantı doğrulanmadı.');
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [savedToken, savedRepo, savedBranch] = await Promise.all([
          SecureStore.getItemAsync(TOKEN_KEY),
          SecureStore.getItemAsync(REPO_KEY),
          SecureStore.getItemAsync(BRANCH_KEY)
        ]);
        if (savedToken) setToken(savedToken);
        if (savedRepo) setRepository(savedRepo);
        if (savedBranch) setBranch(savedBranch);
        if (savedToken && savedRepo) setStatus('Kayıtlı GitHub bağlantısı bulundu. Yeniden doğrulayabilirsin.');
      } catch {
        setStatus('Güvenli kayıt alanı açılamadı.');
      }
    })();
  }, []);

  const testAndSave = async () => {
    const cleanRepo = repository.trim();
    if (!token.trim() || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
      Alert.alert('Bilgi gerekli', 'GitHub erişim anahtarını ve owner/repository biçiminde depo adını gir.');
      return;
    }
    setLoading(true);
    setConnected(false);
    setStatus('GitHub bağlantısı doğrulanıyor…');
    try {
      const response = await fetch('https://api.github.com/repos/' + cleanRepo, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + token.trim(),
          'X-GitHub-Api-Version': '2022-11-28'
        }
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.message || 'GitHub bağlantısı reddedildi (' + response.status + ').');
      const defaultBranch = String(data.default_branch || 'main');
      await Promise.all([
        SecureStore.setItemAsync(TOKEN_KEY, token.trim()),
        SecureStore.setItemAsync(REPO_KEY, cleanRepo),
        SecureStore.setItemAsync(BRANCH_KEY, defaultBranch)
      ]);
      setBranch(defaultBranch);
      setConnected(true);
      setStatus('Bağlantı doğrulandı: ' + data.full_name + ' · ' + defaultBranch);
    } catch (error: any) {
      setStatus(error?.message || 'Bağlantı kurulamadı.');
    } finally {
      setLoading(false);
    }
  };

  const forgetConnection = async () => {
    Alert.alert('Bağlantıyı kaldır', 'Bu cihazda saklanan GitHub erişim anahtarı silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sil', style: 'destructive', onPress: async () => {
        await Promise.all([
          SecureStore.deleteItemAsync(TOKEN_KEY),
          SecureStore.deleteItemAsync(REPO_KEY),
          SecureStore.deleteItemAsync(BRANCH_KEY)
        ]);
        setToken('');
        setConnected(false);
        setStatus('GitHub bağlantısı bu cihazdan kaldırıldı.');
      }}
    ]);
  };

  return (
    <View style={s.wrap}>
      <View style={s.hero}>
        <Text style={s.eyebrow}>ATÖLYE360 · 0.2.0</Text>
        <Text style={s.title}>ChatGPT çalışma köprüsü</Text>
        <Text style={s.body}>Atölye360 ile GitHub deposunu güvenli biçimde eşleştir. ChatGPT, bağlı GitHub çalışma alanında kaynak kodlarını inceleyip değişiklik hazırlayabilir; sen de bu ekrandan bağlantıyı yönetirsin.</Text>
      </View>

      <View style={s.card}>
        <Text style={s.label}>GitHub deposu</Text>
        <TextInput value={repository} onChangeText={setRepository} autoCapitalize="none" autoCorrect={false} placeholder="kullanici/depo" placeholderTextColor="#7890A5" style={s.input}/>
        <Text style={s.label}>GitHub erişim anahtarı</Text>
        <TextInput value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="github_pat_…" placeholderTextColor="#7890A5" style={s.input}/>
        <Text style={s.hint}>Fine-grained token kullan. Yalnızca bu depoya erişim ver; Contents ve Pull requests için Read and write, Metadata için Read-only ver. Anahtar cihazın güvenli alanında saklanır ve sohbet mesajı olarak gönderilmez. Anahtar cihazın güvenli alanında saklanır ve sohbet mesajı olarak gönderilmez.</Text>
        <Pressable style={[s.primary, loading && { opacity: 0.6 }]} onPress={testAndSave} disabled={loading}>
          {loading ? <ActivityIndicator color="#FFFFFF"/> : <Text style={s.primaryText}>Bağlantıyı doğrula ve kaydet</Text>}
        </Pressable>
        <View style={s.statusRow}><View style={[s.dot, connected && s.dotOk]}/><Text style={s.status}>{status}</Text></View>
        <Pressable style={s.secondary} onPress={forgetConnection}><Text style={s.secondaryText}>Kayıtlı bağlantıyı kaldır</Text></Pressable>
      </View>

      <RepositorySync projects={projects} root={root} db={db} onRefresh={onRefresh} />

      <View style={s.info}>
        <Text style={s.infoTitle}>Erişim nasıl çalışacak?</Text>
        <Text style={s.infoBody}>1. Atölye360 GitHub deposunu yetkili anahtarla doğrular.</Text>
        <Text style={s.infoBody}>2. ChatGPT, kendi bağlı GitHub erişimi üzerinden aynı depoda kod değişiklikleri hazırlar.</Text>
        <Text style={s.infoBody}>3. Sonraki senkronizasyon adımında Atölye360 değişiklikleri telefona alıp geri gönderecek. Bu sürüm bağlantı ve güvenli anahtar saklama temelini kurar; henüz otomatik dosya senkronizasyonu yapmaz.</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 32, gap: 14, backgroundColor: '#071B30', flexGrow: 1 },
  hero: { backgroundColor: '#123451', borderRadius: 18, padding: 18, borderWidth: 1, borderColor: '#244C6C', gap: 8 },
  eyebrow: { color: '#69C5FF', fontSize: 10, fontWeight: '900', letterSpacing: 1.4 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  body: { color: '#B6C9D9', fontSize: 12, lineHeight: 19 },
  card: { backgroundColor: '#102B46', borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#1D3D58', gap: 10 },
  label: { color: '#D8E7F3', fontSize: 12, fontWeight: '800', marginTop: 4 },
  input: { backgroundColor: '#071B30', color: '#FFFFFF', borderColor: '#34536D', borderWidth: 1, borderRadius: 11, paddingHorizontal: 13, paddingVertical: 12, fontSize: 13 },
  hint: { color: '#8FA9BE', fontSize: 10, lineHeight: 16 },
  primary: { backgroundColor: '#176A99', borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 4 },
  primaryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#D5A84B' },
  dotOk: { backgroundColor: '#5BD3A0' },
  status: { color: '#C1D2E0', fontSize: 11, flex: 1, lineHeight: 17 },
  secondary: { borderColor: '#34536D', borderWidth: 1, borderRadius: 11, padding: 12, alignItems: 'center', marginTop: 2 },
  secondaryText: { color: '#B6C9D9', fontSize: 12, fontWeight: '800' },
  info: { backgroundColor: '#0D263E', borderRadius: 15, padding: 16, gap: 8, borderWidth: 1, borderColor: '#1B3B56' },
  infoTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  infoBody: { color: '#A9C1D5', fontSize: 11, lineHeight: 17 }
});
