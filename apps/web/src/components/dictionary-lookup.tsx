'use client';
import {useRef,useState} from 'react';
import type {Editor} from '@tiptap/react';
import {Modal} from './ui';
type Sense=[string,string,string[]];
type Shard={license:string;words:Record<string,Sense[]>};
const parts:Record<string,string>={noun:'Danh từ',verb:'Động từ',adj:'Tính từ',adv:'Trạng từ'};
const cached=new Map<string,Promise<Shard>>();
async function load(letter:string){
 if(!/^[a-z]$/.test(letter))throw Error('Từ khóa không hợp lệ.');
 let pending=cached.get(letter);
 if(!pending){
  pending=fetch('/language-wordnet/'+letter+'.json.gz',{credentials:'same-origin'}).then(async response=>{
   if(!response.ok||!response.body)throw Error('Không tải được dữ liệu từ điển.');
   if(typeof DecompressionStream==='undefined')throw Error('Trình duyệt chưa hỗ trợ giải nén từ điển.');
   const text=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
   const shard=JSON.parse(text) as Shard;
   if(!shard.words||typeof shard.words!=='object')throw Error('Dữ liệu từ điển không hợp lệ.');
   return shard;
  }).catch(e=>{cached.delete(letter);throw e;});
  cached.set(letter,pending);
  // At most three recently loaded shards are retained in RAM.
  while(cached.size>3)cached.delete(cached.keys().next().value!);
 }
 return pending;
}
export function DictionaryLookup({editor,onClose}:{editor:Editor|null;onClose:()=>void}){
 const [word,setWord]=useState(()=>editor?.state.doc.textBetween(editor.state.selection.from,editor.state.selection.to,' ').trim().slice(0,80)??''),[senses,setSenses]=useState<Sense[]|null>(null),[searched,setSearched]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const generation=useRef(0);
 async function lookup(){
  const key=word.trim().toLowerCase().replace(/\s+/g,' ');
  if(!/^[a-z][a-z0-9' .-]{0,79}$/.test(key)){setError('Từ điển định nghĩa hiện hỗ trợ từ/cụm từ tiếng Anh.');return;}
  const ticket=++generation.current;setBusy(true);setError('');setSenses(null);
  try{const shard=await load(key[0]!);if(generation.current!==ticket)return;setSenses(Object.prototype.hasOwnProperty.call(shard.words,key)?shard.words[key]!:[]);setSearched(key);}
  catch(e){if(generation.current===ticket)setError(e instanceof Error?e.message:'Không tải được từ điển.');}finally{if(generation.current===ticket)setBusy(false);}
 }
 return <Modal title="Tra từ điển" subtitle="WordNet 3.1 — định nghĩa và từ đồng nghĩa tiếng Anh" onClose={()=>{generation.current++;onClose();}}>
  <p>Dữ liệu đóng gói trong Converge, không gửi từ khóa tới dịch vụ ngoài. Hiện tra theo dạng từ chính xác (không tự biến đổi từ), chưa có định nghĩa tiếng Việt.</p>
  <form className="language-controls" onSubmit={e=>{e.preventDefault();void lookup();}}><input aria-label="Từ cần tra" value={word} onChange={e=>setWord(e.target.value)} maxLength={80}/><button className="button primary small" disabled={busy||!word.trim()}>Tra nghĩa</button></form>
  {busy&&<p role="status">Đang tải từ điển…</p>}{error&&<p role="alert">{error}</p>}
  {senses&&<section aria-label="Kết quả tra từ"><h3>{searched}</h3>{!senses.length?<p>Không tìm thấy dạng từ chính xác.</p>:senses.map(([part,gloss,synonyms],i)=><div key={i}><strong>{parts[part]??part}</strong><p>{gloss}</p>{synonyms.length>0&&<p>Từ đồng nghĩa: {synonyms.join(', ')}</p>}</div>)}</section>}
  <p><a href="/language-wordnet/LICENSE.txt" target="_blank" rel="noreferrer">WordNet 3.1 Copyright 2011 by Princeton University. All rights reserved. Xem giấy phép.</a></p>
 </Modal>;
}
