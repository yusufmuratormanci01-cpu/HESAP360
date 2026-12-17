import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import type * as SQLite from 'expo-sqlite';

type Project = { id: string; name: string; description: string; created_at: string; updated_at: string };
type Props = { projects: Project[]; root: string; db: SQLite.SQLiteDatabase | null; onRefresh: () => Promise<void> };
type RemoteTreeItem = { path: string; mode: string; type: string; sha: string; size?: number };
const TOKEN_KEY = 'atolye360.github.token';
const REPO_KEY = 'atolye360.github.repository';
const BRANCH_KEY = 'atolye360.github.branch';
const SKIP_DIRS = new Set(['node_modules','.git','.expo','.gradle','build','dist','coverage','.next']);
const SKIP_EXT = new Set(['.apk','.aab','.zip','.png','.jpg','.jpeg','.webp','.gif','.pdf','.db','.sqlite','.keystore','.jks','.mp4','.mov','.mp3','.ttf','.otf','.jar','.class','.so','.dex','.bin','.ico','.woff','.woff2','.map']);
const MAX_FILES = 500;
const MAX_FILE_BYTES = 1024 * 1024;

function safeRelativePath(value: string) {
  const parts = value.replace(/\\/g,'/').split('/');
  if (!value || value.startsWith('/') || parts.some(p => !p || p === '.' || p === '..')) return false;
  if (parts.some(p => SKIP_DIRS.has(p))) return false;
  const lower = value.toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.') || lower.includes('/.env')) return false;
  if (SKIP_EXT.has(lower.slice(lower.lastIndexOf('.')))) return false;
  return true;
}
function encodeBase64Utf8(value: string) {
  const raw = unescape(encodeURIComponent(value));
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i=0;i<raw.length;i+=3) {
    const a=raw.charCodeAt(i), hasB=i+1<raw.length, hasC=i+2<raw.length;
    const b=hasB?raw.charCodeAt(i+1):0, c=hasC?raw.charCodeAt(i+2):0;
    out += chars[a>>2] + chars[((a&3)<<4)|(b>>4)] + (hasB?chars[((b&15)<<2)|(c>>6)]:'=') + (hasC?chars[c&63]:'=');
  }
  return out;
}
function makeId() { return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

export default function RepositorySync({ projects, root, db, onRefresh }: Props) {
  const [selectedId,setSelectedId]=useState('');
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('Depo senkronizasyonu için bir yerel proje seç.');
  const [lastBranch,setLastBranch]=useState('');


  const credentials = async () => {
    const [token,repo,branch]=await Promise.all([
      SecureStore.getItemAsync(TOKEN_KEY),
      SecureStore.getItemAsync(REPO_KEY),
      SecureStore.getItemAsync(BRANCH_KEY)
    ]);
    if (!token || !repo) throw new Error('Önce yukarıdaki GitHub Köprüsü bölümünden bağlantıyı doğrula ve kaydet.');
    return {token,repo,branch:branch || 'main'};
  };
  const api = async (url:string, token:string, method='GET', body?:any, accept='application/vnd.github+json') => {
    const response=await fetch(url,{
      method,
      headers:{Accept:accept,Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    const raw=await response.text();
    let data:any=null;
    if (accept.includes('raw')) data=raw;
    else { try { data=raw?JSON.parse(raw):null; } catch { data=raw; } }
    if (!response.ok) throw new Error((data && data.message) || ('GitHub API hatası: '+response.status));
    return data;
  };
  const createLocalProject = async () => {
    if (!db) throw new Error('Yerel proje veritabanı hazır değil.');
    const id=makeId(), now=new Date().toISOString(), name='HESAP360';
    await FileSystem.makeDirectoryAsync(root+id+'/',{intermediates:true});
    await FileSystem.writeAsStringAsync(root+id+'/README.md','# ATÖLYE360\n\nGitHub deposundan içe aktarılacak kaynak proje.\n');
    await db.runAsync('INSERT INTO projects (id,name,description,created_at,updated_at) VALUES (?,?,?,?,?)',id,name,'ATÖLYE360 GitHub kaynak projesi',now,now);
    await onRefresh();
    setSelectedId(id);
    return {id,name,description:'GitHub kaynak projesi',created_at:now,updated_at:now} as Project;
  };
  const listLocalFiles = async (folder:string, prefix=''):Promise<{path:string;uri:string;size:number}[]> => {
    const out:{path:string;uri:string;size:number}[]=[];
    const names=await FileSystem.readDirectoryAsync(folder).catch(()=>[]);
    for (const name of names) {
      const rel=prefix?prefix+'/'+name:name;
      if (!safeRelativePath(rel)) continue;
      const uri=folder+name, info=await FileSystem.getInfoAsync(uri);
      if (!info.exists) continue;
      if (info.isDirectory) out.push(...await listLocalFiles(uri+'/',rel));
      else if (typeof info.size==='number' && info.size<=MAX_FILE_BYTES) out.push({path:rel,uri,size:info.size});
      if (out.length>MAX_FILES) throw new Error('Proje 500 dosya sınırını aşıyor. Büyük/oluşturulmuş klasörleri hariç tut.');
    }
    return out;
  };

  const pullRepository = async () => {
    setBusy(true);
    try {
      const {token,repo,branch}=await credentials();
      let target=projects.find(p=>p.id===selectedId);
      if (!target) target=await createLocalProject();
      const branchData=await api('https://api.github.com/repos/'+repo+'/branches/'+encodeURIComponent(branch),token);
      const treeData=await api('https://api.github.com/repos/'+repo+'/git/trees/'+branchData.commit.sha+'?recursive=1',token);
      const tree=(treeData.tree||[]) as RemoteTreeItem[];
      if (treeData.truncated) throw new Error('GitHub dosya ağacı çok büyük; güvenli içe aktarma durduruldu.');
      const files=tree.filter(x=>x.type==='blob' && safeRelativePath(x.path) && (x.size||0)<=MAX_FILE_BYTES);
      if (!files.length) throw new Error('Depoda içe aktarılabilecek metin dosyası bulunamadı.');
      if (files.length>MAX_FILES) throw new Error('Depo 500 dosya sınırını aşıyor.');
      const folder=root+target.id+'/';
      let imported=0;
      for (const file of files) {
        const path=file.path.split('/');
        const name=path.pop()!;
        const dir=folder+path.join('/')+(path.length?'/':'');
        await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
        const remote=await api('https://api.github.com/repos/'+repo+'/contents/'+file.path.split('/').map(encodeURIComponent).join('/')+'?ref='+encodeURIComponent(branch),token,'GET',undefined,'application/vnd.github.raw+json');
        const content=typeof remote==='string'?remote:JSON.stringify(remote);
        await FileSystem.writeAsStringAsync(dir+name,content);
        imported++;
      }
      setStatus(imported+' dosya '+repo+' deposundan '+target.name+' projesine aktarıldı. Yerel dosyalar aynı adla varsa üzerine yazıldı.');
      Alert.alert('İçe aktarma tamamlandı',imported+' kaynak dosyası yerel projeye aktarıldı.');
    } catch(e:any) {
      setStatus(e?.message||'Depo içe aktarılamadı.');
      Alert.alert('İçe aktarma başarısız',e?.message||'Bilinmeyen hata.');
    } finally { setBusy(false); }
  };

  const pushAsBranch = async () => {
    setBusy(true);
    try {
      const {token,repo,branch:baseBranch}=await credentials();
      const target=projects.find(p=>p.id===selectedId);
      if (!target) throw new Error('Önce bir yerel proje seç veya oluştur.');
      const files=await listLocalFiles(root+target.id+'/');
      if (!files.length) throw new Error('Gönderilecek metin dosyası bulunamadı.');
      const baseRef=await api('https://api.github.com/repos/'+repo+'/git/ref/heads/'+encodeURIComponent(baseBranch),token);
      const baseSha=baseRef.object.sha;
      const remoteTreeData=await api('https://api.github.com/repos/'+repo+'/git/trees/'+baseSha+'?recursive=1',token);
      if (remoteTreeData.truncated) throw new Error('Uzak depo ağacı çok büyük; gönderim durduruldu.');
      const remoteMap=new Map<string,string>((remoteTreeData.tree||[]).filter((x:any)=>x.type==='blob').map((x:any)=>[x.path,x.sha]));
      const branchName='atolye360-sync-'+Date.now();
      await api('https://api.github.com/repos/'+repo+'/git/refs',token,'POST',{ref:'refs/heads/'+branchName,sha:baseSha});
      let changed=0;
      for (const file of files) {
        const content=await FileSystem.readAsStringAsync(file.uri);
        const oldSha=remoteMap.get(file.path);
        if (oldSha) {
          const old=await api('https://api.github.com/repos/'+repo+'/contents/'+file.path.split('/').map(encodeURIComponent).join('/')+'?ref='+encodeURIComponent(baseBranch),token,'GET',undefined,'application/vnd.github.raw+json');
          if (typeof old==='string' && old===content) continue;
        }
        const body:any={message:'ATÖLYE360 sync: '+file.path,content:encodeBase64Utf8(content),branch:branchName};
        if (oldSha) body.sha=oldSha;
        await api('https://api.github.com/repos/'+repo+'/contents/'+file.path.split('/').map(encodeURIComponent).join('/'),token,'PUT',body);
        changed++;
      }
      if (!changed) {
        setStatus('Yerel dosyalar uzak depo ile aynı. Yeni commit gerekmedi.');
        return;
      }
      const pr=await api('https://api.github.com/repos/'+repo+'/pulls',token,'POST',{
        title:'ATÖLYE360 senkronizasyonu · '+target.name,
        head:branchName,
        base:baseBranch,
        body:'ATÖLYE360 mobil atölyesinden gönderilen değişiklikler. Dosyalar '+changed+' değişiklik içeriyor. Lütfen birleştirmeden önce inceleyin.',
        draft:true
      });
      setLastBranch(branchName);
      setStatus(changed+' dosya '+branchName+' dalına gönderildi. Taslak PR #'+pr.number+' oluşturuldu. Silinen dosyalar otomatik silinmez.');
      Alert.alert('Gönderim tamamlandı','Değişiklikler ayrı dala gönderildi. Ana dal değiştirilmedi. Taslak PR #'+pr.number+' oluşturuldu.');
    } catch(e:any) {
      setStatus(e?.message||'Gönderim başarısız.');
      Alert.alert('Gönderim başarısız',e?.message||'Bilinmeyen hata.');
    } finally { setBusy(false); }
  };

  return (
    <View style={s.wrap}>
      <View style={s.card}>
        <Text style={s.eyebrow}>DOSYA SENKRONİZASYONU</Text>
        <Text style={s.title}>GitHub ↔ Yerel proje</Text>
        <Text style={s.body}>Uzak depoyu yerel projeye aktar veya yerel dosyaları ayrı bir dala gönder. Ana dal doğrudan değiştirilmez.</Text>
        <Text style={s.note}>Bir projeyi özellikle seçmezsen içe aktarma için yeni bir ATÖLYE360 projesi oluşturulur. Mevcut dosyaların üzerine yazılmasını önlemek için seçim yapmadan önce dikkat et.</Text>
        {projects.length===0 ? <Text style={s.note}>Henüz yerel proje yok. İçe aktarma sırasında ATÖLYE360 projesi oluşturulacak.</Text> : (
          <View style={s.projectList}>
            <Text style={s.label}>Hedef proje</Text>
            {projects.map(p=><Pressable key={p.id} onPress={()=>setSelectedId(p.id)} style={[s.projectOption,selectedId===p.id&&s.projectSelected]}><Text style={s.projectText}>{selectedId===p.id?'●  ':'○  '}{p.name}</Text></Pressable>)}
          </View>
        )}
        <Pressable style={[s.primary,busy&&s.disabled]} onPress={pullRepository} disabled={busy}>
          {busy?<ActivityIndicator color="#FFFFFF"/>:<Text style={s.primaryText}>GitHub deposunu projeye aktar</Text>}
        </Pressable>
        <Pressable style={[s.secondary,busy&&s.disabled]} onPress={()=>Alert.alert('Değişiklikleri GitHub’a gönder','Yerel dosyalar karşılaştırılır ve yalnızca farklı dosyalar ayrı bir dalda gönderilir. Ana dal korunur. Devam edilsin mi?',[{text:'Vazgeç',style:'cancel'},{text:'Gönder',onPress:pushAsBranch}])} disabled={busy}>
          <Text style={s.secondaryText}>Yerel değişiklikleri gönder ve taslak PR aç</Text>
        </Pressable>
        <Text style={s.status}>{status}</Text>
        {lastBranch? <Text style={s.note}>Son dal: {lastBranch}</Text>:null}
      </View>
      <View style={s.info}>
        <Text style={s.infoTitle}>Güvenlik sınırları</Text>
        <Text style={s.infoBody}>• .env ve gizli anahtar dosyaları aktarılmaz.</Text>
        <Text style={s.infoBody}>• APK, AAB, görsel, veritabanı ve 1 MB üzeri dosyalar atlanır.</Text>
        <Text style={s.infoBody}>• En fazla 500 metin dosyası işlenir.</Text>
        <Text style={s.infoBody}>• Gönderim ayrı bir dal ve taslak PR oluşturur; ana dala doğrudan yazmaz.</Text>
      </View>
    </View>
  );
}
const s=StyleSheet.create({
  wrap:{gap:12},
  card:{backgroundColor:'#102B46',borderRadius:16,padding:15,borderWidth:1,borderColor:'#1D3D58',gap:11},
  eyebrow:{color:'#69C5FF',fontSize:10,fontWeight:'900',letterSpacing:1.3},
  title:{color:'#FFFFFF',fontSize:18,fontWeight:'900'},
  body:{color:'#B6C9D9',fontSize:11,lineHeight:17},
  label:{color:'#D8E7F3',fontSize:11,fontWeight:'800',marginBottom:4},
  projectList:{gap:6},
  projectOption:{borderWidth:1,borderColor:'#34536D',borderRadius:10,padding:10},
  projectSelected:{borderColor:'#69C5FF',backgroundColor:'#153B58'},
  projectText:{color:'#D8E7F3',fontSize:12,fontWeight:'700'},
  primary:{backgroundColor:'#176A99',borderRadius:11,padding:13,alignItems:'center',minHeight:44,justifyContent:'center'},
  primaryText:{color:'#FFFFFF',fontSize:12,fontWeight:'900'},
  secondary:{borderColor:'#34536D',borderWidth:1,borderRadius:11,padding:12,alignItems:'center'},
  secondaryText:{color:'#B6C9D9',fontSize:11,fontWeight:'800',textAlign:'center'},
  status:{color:'#B6C9D9',fontSize:11,lineHeight:17},
  note:{color:'#8FA9BE',fontSize:10,lineHeight:15},
  disabled:{opacity:0.5},
  info:{backgroundColor:'#0D263E',borderRadius:14,padding:14,gap:7,borderWidth:1,borderColor:'#1B3B56'},
  infoTitle:{color:'#FFFFFF',fontSize:13,fontWeight:'900'},
  infoBody:{color:'#A9C1D5',fontSize:10,lineHeight:15}
});
