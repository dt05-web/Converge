'use client';
import {useEffect,useMemo,useRef,useState,useCallback} from 'react';
import type {Editor} from '@tiptap/react';
import {Plugin,PluginKey,TextSelection} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import {api,errorMessage} from '@/lib/api';
import {loadLanguageDictionary,scanLanguage,normalizeWord,spellingSuggestions,issueKey,ignoreKey,type Language,type LanguageIssue} from '@/lib/language-check';
const key=new PluginKey<DecorationSet>('converge-language-issues');
const emptyDictionary=new Set<string>();
type Cache={words:string[];pending:string[]};
const readCache=(key:string):Cache=>{try{const parsed=JSON.parse(localStorage.getItem(key)??'{}');const valid=(v:unknown):string[]=>Array.isArray(v)?v.filter((s):s is string=>typeof s==='string'&&s.length<=80).slice(0,2000):[];return {words:valid(parsed.words),pending:valid(parsed.pending)};}catch{return {words:[],pending:[]};}};
const writeCache=(key:string,value:Cache)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
export function LanguageTools({editor,userId,documentId,editable,canChangeLanguage,online,open,onClose}:{editor:Editor|null;userId:string;documentId:string;editable:boolean;canChangeLanguage:boolean;online:boolean;open:boolean;onClose:()=>void}){
 const languageKey='converge-language:'+userId+':'+documentId;
 const enabledKey='converge-proofread-enabled:'+userId;
 const [language,setLanguage]=useState<Language>('vi'),[enabled,setEnabled]=useState(false),[grammar,setGrammar]=useState(true),[spelling,setSpelling]=useState(true);
 const [dictionary,setDictionary]=useState<{language:Language;words:Set<string>}|null>(null);
 const [cache,setCache]=useState<Cache>({words:[],pending:[]}),[issues,setIssues]=useState<LanguageIssue[]>([]);
 const [selected,setSelected]=useState(''),[scope,setScope]=useState<{from:number;to:number}|null>(null);
 const [ignored,setIgnored]=useState<string[]>([]),[ignoredAll,setIgnoredAll]=useState<string[]>([]);
 const [error,setError]=useState(''),[dictStatus,setDictStatus]=useState(''),[newWord,setNewWord]=useState(''),[showWords,setShowWords]=useState(false);
 const [checking,setChecking]=useState(false);
 const scannedDoc=useRef<Editor['state']['doc']|null>(null);
 const cacheKey='converge-personal-dictionary:'+userId+':'+language;
 const cacheRef=useRef<Cache>(cache);cacheRef.current=cache;
 const syncToken=useRef(0);
 const currentLanguage=useRef(language);currentLanguage.current=language;
 const saving=useRef(false);
 useEffect(()=>{try{const saved=localStorage.getItem(languageKey);setLanguage(saved==='en'?'en':'vi');setEnabled(localStorage.getItem(enabledKey)==='true');}catch{}},[languageKey,enabledKey]);
 useEffect(()=>{
  if(!online)return;let alive=true;
  async function refresh(){if(saving.current)return;try{const r=await api<{language:Language}>('/documents/'+documentId+'/language');if(alive&&!saving.current){setLanguage(r.language);try{localStorage.setItem(languageKey,r.language);}catch{}}}catch{}}
  void refresh();const timer=setInterval(refresh,5000);return()=>{alive=false;clearInterval(timer);};
 },[documentId,languageKey,online]);
 useEffect(()=>{
  let active=true;setDictionary(null);setDictStatus('Đang tải từ điển cục bộ…');setIgnored([]);setIgnoredAll([]);setScope(null);
  void loadLanguageDictionary(language).then(words=>{if(active){setDictionary({language,words});setDictStatus(words.size.toLocaleString('vi-VN')+' mục từ · kiểm tra cục bộ');}}).catch(()=>{if(active)setDictStatus('Chưa tải được từ điển. Kết nối mạng để tải lần đầu.');});
  return()=>{active=false;};
 },[language]);
 useEffect(()=>{const c=readCache(cacheKey);cacheRef.current=c;setCache(c);},[cacheKey]);
 const sync=useCallback(async()=>{
  if(!online)return;
  const token=++syncToken.current;const initial=readCache(cacheKey);
  try{
   const url='/language/dictionary?language='+language;
   let result=await api<{words:string[]}>(url);
   const pending=[...initial.pending];
   for(let start=0;start<pending.length;start+=100)result=await api<{words:string[]}>('/language/dictionary',{method:'POST',body:JSON.stringify({language,words:pending.slice(start,start+100)})});
   if(token!==syncToken.current||currentLanguage.current!==language)return;
   // Re-read after async work so words added during the request are not lost.
   const latest=readCache(cacheKey),remaining=latest.pending.filter(w=>!result.words.includes(w));
   const next={words:[...new Set([...result.words,...remaining])],pending:remaining};
   writeCache(cacheKey,next);cacheRef.current=next;setCache(next);
  }catch{/* keep local pending words for reconnect; do not claim server saved */}
 },[online,language,cacheKey]);
 useEffect(()=>{void sync();if(!online)return;const timer=setInterval(sync,5000);return()=>{clearInterval(timer);syncToken.current++;};},[sync,online]);
 function addWord(value:string){
  const word=normalizeWord(value.trim());
  if(!/^\p{L}[\p{L}\p{M}'’-]*$/u.test(word)||word.length>80){setError('Nhập một từ hợp lệ, tối đa 80 ký tự.');return;}
  const current=readCache(cacheKey);if(current.words.length>=2000&&!current.words.includes(word)){setError('Từ điển cá nhân đã đạt 2.000 mục.');return;}
  const next={words:[...new Set([...current.words,word])],pending:[...new Set([...current.pending,word])]};
  writeCache(cacheKey,next);cacheRef.current=next;setCache(next);setNewWord('');setError('');void sync();
 }
 async function changeLanguage(next:Language){
  if(!canChangeLanguage||!online||saving.current)return;
  saving.current=true;setError('');
  try{const r=await api<{language:Language}>('/documents/'+documentId+'/language',{method:'PATCH',body:JSON.stringify({language:next})});setLanguage(r.language);try{localStorage.setItem(languageKey,r.language);}catch{}}
  catch(e){setError(errorMessage(e));}finally{saving.current=false;}
 }
 function toggleEnabled(value:boolean){setEnabled(value);try{localStorage.setItem(enabledKey,String(value));}catch{}}
 useEffect(()=>{
  if(!editor||editor.isDestroyed)return;
  const plugin=new Plugin<DecorationSet>({key,state:{init:()=>DecorationSet.empty,apply(tr,previous){const value=tr.getMeta(key);return value===undefined?(tr.docChanged?DecorationSet.empty:previous):DecorationSet.create(tr.doc,value);}},props:{decorations:state=>key.getState(state)}});
  editor.registerPlugin(plugin);
  return()=>{if(!editor.isDestroyed)editor.unregisterPlugin(key);};
 },[editor]);
 const personal=useMemo(()=>new Set(cache.words.map(normalizeWord)),[cache.words]);
 useEffect(()=>{
  if(!editor||editor.isDestroyed)return;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const scan=()=>{
   if(editor.isDestroyed)return;
   if(editor.view.composing){timer=setTimeout(scan,250);return;}
   const doc=editor.state.doc;scannedDoc.current=doc;
   const raw=enabled&&dictionary?.language===language?scanLanguage(doc,language,dictionary.words,personal,scope??undefined,{spelling,grammar}):[];
   const next=raw.filter(i=>!ignored.includes(issueKey(i))&&!ignoredAll.includes(ignoreKey(i)));
   const decorations=next.map(i=>Decoration.inline(i.from,i.to,{class:'converge-language-'+i.kind,'data-language-rule':i.rule,title:i.message}));
   setIssues(next);setChecking(false);
   editor.view.dispatch(editor.state.tr.setMeta(key,decorations).setMeta('addToHistory',false));
  };
  const schedule=()=>{clearTimeout(timer);if(enabled)setChecking(true);timer=setTimeout(scan,enabled?350:0);};
  const transaction=({transaction}:any)=>{
   if(!transaction.docChanged)return;
   // A scope and a single-occurrence dismissal refer to the original text.
   // Never apply them to a stale selection after a concurrent edit.
   scannedDoc.current=null;setIssues([]);setSelected('');
   if(scope)setScope(null);
   if(ignored.length)setIgnored([]);
   schedule();
  };
  const compositionEnd=()=>schedule();
  editor.on('transaction',transaction);editor.view.dom.addEventListener('compositionend',compositionEnd);schedule();
  return()=>{clearTimeout(timer);editor.off('transaction',transaction);if(!editor.isDestroyed)editor.view.dom.removeEventListener('compositionend',compositionEnd);};
 },[editor,language,enabled,dictionary,personal,scope,spelling,grammar,ignored,ignoredAll]);
 useEffect(()=>{if(editor&&!editor.isDestroyed)editor.view.dom.setAttribute('lang',language==='vi'?'vi':'en-US');},[editor,language]);
 const issue=issues.find(i=>issueKey(i)===selected)??issues[0];
 const alternatives=useMemo(()=>open&&issue?issue.replacement!==undefined?[issue.replacement]:dictionary?.language===language?spellingSuggestions(issue.original,dictionary.words,language):[]:[],[open,issue?.original,issue?.replacement,dictionary,language]);
 function locate(i:LanguageIssue){
  if(!editor||editor.isDestroyed||scannedDoc.current!==editor.state.doc||editor.state.doc.textBetween(i.from,i.to)!==i.original){setError('Nội dung vừa thay đổi. Hãy kiểm tra lại.');return false;}
  return true;
 }
 function apply(i:LanguageIssue,replacement:string){
  if(!editable||!editor?.isEditable||!locate(i))return;
  const tr=editor.state.tr.insertText(replacement,i.from,i.to);editor.view.dispatch(tr);editor.view.focus();setError('');setSelected('');
 }
 function choose(i:LanguageIssue){if(locate(i)&&editor){setSelected(issueKey(i));setError('');editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc,i.from,i.to)).scrollIntoView());}}
 function checkSelection(){if(!editor)return;const {from,to,empty}=editor.state.selection;if(empty){setError('Hãy chọn vùng văn bản trong tài liệu.');return;}setScope({from,to});toggleEnabled(true);setError('');}
 // Click a highlighted span without losing the current selection when possible.
 useEffect(()=>{if(!editor||!open)return;const handler=(event:MouseEvent)=>{const target=event.target;if(!(target instanceof HTMLElement)||!target.closest('[data-language-rule]'))return;const pos=editor.view.posAtCoords({left:event.clientX,top:event.clientY})?.pos;const i=issues.find(i=>pos!==undefined&&pos>=i.from&&pos<=i.to);if(i)setSelected(issueKey(i));};editor.view.dom.addEventListener('click',handler);return()=>{if(!editor.isDestroyed)editor.view.dom.removeEventListener('click',handler);};},[editor,issues,open]);
 if(!open)return null;
 return <section className="language-panel" aria-label="Công cụ ngôn ngữ">
  <header><strong>Chính tả và ngữ pháp</strong><button type="button" className="button secondary small" onClick={onClose}>Đóng công cụ ngôn ngữ</button></header>
  <div className="language-controls">
   <label>Ngôn ngữ tài liệu <select aria-label="Ngôn ngữ tài liệu" value={language} disabled={!online||!canChangeLanguage} onChange={e=>void changeLanguage(e.target.value as Language)}><option value="vi">Tiếng Việt</option><option value="en">Tiếng Anh (Mỹ)</option></select></label>
   <label><input type="checkbox" checked={enabled} onChange={e=>toggleEnabled(e.target.checked)}/> Kiểm tra ngôn ngữ</label>
   <label><input type="checkbox" checked={spelling} onChange={e=>setSpelling(e.target.checked)}/> Chính tả</label>
   <label><input type="checkbox" checked={grammar} onChange={e=>setGrammar(e.target.checked)}/> Ngữ pháp</label>
   <button type="button" className="button secondary small" onClick={checkSelection}>Kiểm tra vùng chọn</button>
   <button type="button" className="button secondary small" onClick={()=>{setScope(null);toggleEnabled(true);setError('');}}>Kiểm tra toàn tài liệu</button>
  </div>
  <p role="status">{dictStatus}{enabled?' · '+(scope?'Vùng chọn':'Toàn tài liệu')+' · '+(checking?'Đang kiểm tra':issues.length+' vấn đề (tối đa 300)'):' · Đang tắt'}</p>
  {error&&<p role="alert">{error}</p>}
  {enabled&&!checking&&issue&&<div className="language-results">
   <select aria-label="Vấn đề ngôn ngữ" value={issueKey(issue)} onChange={e=>{const i=issues.find(i=>issueKey(i)===e.target.value);if(i)choose(i);}}>{issues.map(i=><option key={issueKey(i)} value={issueKey(i)}>{i.original} · {i.rule}</option>)}</select>
   <p><strong>{issue.original}</strong> — {issue.message}</p>
   <div className="language-controls">{alternatives.map(s=><button type="button" className="button primary small" key={s} disabled={!editable} onClick={()=>apply(issue,s)}>Sửa: {s||'(xóa)'}</button>)}
    <button type="button" className="button secondary small" onClick={()=>setIgnored(v=>[...v,issueKey(issue)])}>Bỏ qua</button>
    <button type="button" className="button secondary small" onClick={()=>setIgnoredAll(v=>[...v,ignoreKey(issue)])}>Bỏ qua tất cả</button>
    {issue.kind==='spelling'&&<button type="button" className="button secondary small" onClick={()=>addWord(issue.original)}>Thêm vào từ điển cá nhân</button>}
   </div>
  </div>}
  <div className="language-controls"><button className="button secondary small" onClick={()=>setShowWords(v=>!v)}>Từ điển cá nhân ({cache.words.length})</button><span>{cache.pending.length?cache.pending.length+' mục chờ đồng bộ':'Đã đồng bộ hoặc chưa có thay đổi'}</span></div>
  {showWords&&<div className="language-controls"><input aria-label="Từ mới" value={newWord} onChange={e=>setNewWord(e.target.value)} maxLength={80}/><button className="button secondary small" onClick={()=>addWord(newWord)}>Thêm từ</button><p>{cache.words.slice(0,100).join(', ')}</p></div>}
 </section>;
}
