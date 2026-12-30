"use client";
import {useEffect,useState} from 'react';
import type {Editor} from '@tiptap/react';
import {Fragment} from '@tiptap/pm/model';
import {validateContent,validateExtensionManifest,extensionManifestBlocks,type ExtensionManifest} from '@converge/shared';
import {api,errorMessage,type RichContent} from '@/lib/api';
import {Modal} from './ui';
// Declarative bundled registry: no dynamically loaded code or data access.
const p=(text:string):RichContent=>({type:'paragraph',content:[{type:'text',text}]});
const bundledRegistry=[{id:'research-outline',name:'Dàn ý nghiên cứu',description:'Chèn đề mục và đoạn gợi ý nghiên cứu.',blocks:[{type:'heading',attrs:{level:2},content:[{type:'text',text:'Phương pháp nghiên cứu'}]},p('Mục tiêu và phạm vi'),p('Dữ liệu, phương pháp và đánh giá')]},{id:'review-checklist',name:'Checklist rà soát',description:'Chèn các mục kiểm tra chất lượng tài liệu.',blocks:[{type:'bulletList',content:['Kiểm tra số liệu và nguồn','Kiểm tra bố cục và chính tả','Xác nhận nội dung đã được duyệt'].map(text=>({type:'listItem',content:[p(text)]}))}]}] satisfies {id:string;name:string;description:string;blocks:RichContent[]}[];
export function DocumentExtensions({editor,writable,onClose}:{editor:Editor|null;writable:boolean;onClose:()=>void}){
 const [packages,setPackages]=useState<ExtensionManifest[]>([]),[manifestFile,setManifestFile]=useState<File|null>(null);
 const registry=[...bundledRegistry,...packages.map(m=>({id:m.id,name:m.name,description:m.description,blocks:extensionManifestBlocks(m)}))];
 const [enabled,setEnabled]=useState<string[]>([]),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 useEffect(()=>{const c=new AbortController();api<{enabled:string[];packages:ExtensionManifest[]}>('/personal-extensions',{signal:c.signal}).then(r=>{setEnabled(r.enabled);setPackages(r.packages);setLoaded(true);}).catch(e=>{if(!c.signal.aborted)setError(errorMessage(e));});return()=>c.abort();},[]);
 async function toggle(id:string,on:boolean){if(busy||!loaded)return;setBusy(true);setError('');setMessage('');try{await api('/personal-extensions/'+id,{method:'PUT',body:JSON.stringify({enabled:on})});setEnabled(old=>on?[...old,id]:old.filter(x=>x!==id));}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function install(){if(!manifestFile||!loaded||busy)return;setBusy(true);setError('');setMessage('');try{if(manifestFile.size>24000)throw Error('Manifest quá 24 KB.');const manifest=validateExtensionManifest(JSON.parse(await manifestFile.text()));const result=await api<{manifest:ExtensionManifest}>('/personal-extensions/packages',{method:'POST',body:JSON.stringify(manifest)});setPackages(old=>[...old,result.manifest]);setManifestFile(null);setMessage('Đã nhập manifest; cần bật tiện ích trước khi chạy.');}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function uninstall(id:string){if(busy||!loaded)return;setBusy(true);setError('');try{await api('/personal-extensions/packages/'+id,{method:'DELETE'});setEnabled(old=>old.filter(x=>x!==id));setPackages(old=>old.filter(x=>x.id!==id));}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 function execute(id:string){if(!editor?.isEditable||!writable||!loaded||!enabled.includes(id)||busy)return;const entry=registry.find(x=>x.id===id);if(!entry)return;setError('');setMessage('');try{
  // Execute only a validated declarative insertion; use the current editor
  // transaction, not raw HTML, scripts or a new CRDT document.
  validateContent({type:'doc',content:entry.blocks});const state=editor.state,pos=state.selection.$to.depth?state.selection.$to.after(1):state.selection.to;
  const tr=state.tr.insert(pos,Fragment.fromArray(entry.blocks.map(block=>state.schema.nodeFromJSON(block))));
  if(!tr.docChanged)throw Error('Không thể chèn mẫu tại vị trí này.');validateContent(tr.doc.toJSON());editor.view.dispatch(tr.scrollIntoView());editor.commands.focus();
  setMessage('Đã chèn '+entry.name+'.');onClose();
 }catch(e){setError(errorMessage(e));}}
 return <Modal title="Quản lý tiện ích" onClose={onClose}><p>Tiện ích tích hợp và manifest JSON v1 do người dùng nhập, chỉ có quyền chèn khối nội dung khai báo. Cài đặt theo tài khoản; không chạy JavaScript, không có quyền đọc tài liệu hoặc gửi dữ liệu.</p>{error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
 <form onSubmit={e=>{e.preventDefault();void install();}}><label>Manifest JSON v1<input aria-label="Manifest JSON v1" type="file" accept=".json,application/json" disabled={busy||!loaded} onChange={e=>setManifestFile(e.target.files?.[0]??null)}/></label><button className="button secondary" disabled={!manifestFile||busy||!loaded}>Nhập tiện ích</button><details><summary>Định dạng manifest</summary><pre>{JSON.stringify({version:1,id:'custom-example',name:'Mẫu mới',description:'Chèn đề mục',capabilities:['insert-blocks'],blocks:[{kind:'heading',level:2,text:'Kết luận'},{kind:'paragraph',text:'Nội dung'}]},null,2)}</pre></details></form>
 {registry.map(x=><section key={x.id} aria-label={x.name}><h3>{x.name}</h3><p>{x.description}</p><button className="button secondary" disabled={!loaded||busy} onClick={()=>void toggle(x.id,!enabled.includes(x.id))}>{enabled.includes(x.id)?'Gỡ tiện ích':'Bật tiện ích'}</button> <button className="button primary" disabled={!loaded||busy||!writable||!enabled.includes(x.id)} onClick={()=>execute(x.id)}>Chạy tiện ích</button>{x.id.startsWith('custom-')&&<button className="button secondary" disabled={busy} onClick={()=>void uninstall(x.id)}>Xóa gói</button>}</section>)}
 </Modal>;
}
