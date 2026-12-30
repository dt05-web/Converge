"use client";
import {useState} from 'react';
import {Folder,FolderOpen,FolderPlus,ChevronRight,Star,MoreHorizontal,Pencil,FolderInput,Trash2} from 'lucide-react';
import {api,errorMessage,type DocumentRecord} from '@/lib/api';
import {Modal,Notice} from './ui';
export type FolderRecord={id:string;parentId:string|null;name:string;favorite:boolean;trashedAt:string|null;revision:number};
export function folderChain(folders:FolderRecord[],id:string|null|undefined){
 const out:FolderRecord[]=[],seen=new Set<string>();
 while(id&&!seen.has(id)){seen.add(id);const f=folders.find(f=>f.id===id);if(!f)break;out.unshift(f);id=f.parentId;}
 return out;
}
export function folderHidden(folders:FolderRecord[],id:string|null|undefined){return folderChain(folders,id).some(f=>!!f.trashedAt);}
export function folderPath(folders:FolderRecord[],id:string){return folderChain(folders,id).map(f=>f.name).join(' / ');}
export function FolderOptions({folders}:{folders:FolderRecord[]}){
 return <><option value="">Thư mục gốc</option>{folders.filter(f=>!folderHidden(folders,f.id)).map(f=><option key={f.id} value={f.id}>{folderPath(folders,f.id)}</option>)}</>;
}
export async function moveDocuments(documents:DocumentRecord[],folderId:string){
 return api('/folders/move-documents',{method:'POST',body:JSON.stringify({folderId:folderId||null,documents:documents.map(d=>({id:d.id,expectedRevision:d.organizationRevision??0}))})});
}
export function DirectoryFolders({folders,current,trash,onSelect,onRefresh,onDrop}:{folders:FolderRecord[];current:string;trash:boolean;onSelect:(id:string)=>void;onRefresh:()=>Promise<void>;onDrop:(ids:string[],folderId:string)=>void}){
 const [edit,setEdit]=useState<{kind:'create'|'rename'|'move'|'trash';folder?:FolderRecord}|null>(null);
 const [value,setValue]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const chain=folderChain(folders,current);
 const children=folders.filter(f=>trash?!!f.trashedAt:f.parentId===(current||null)&&!folderHidden(folders,f.id));
 function open(kind:'create'|'rename'|'move'|'trash',folder?:FolderRecord){setEdit({kind,folder});setValue(kind==='rename'?folder!.name:kind==='move'?folder!.parentId??'':'');setError('');}
 async function patch(f:FolderRecord,changes:object){await api('/folders/'+f.id,{method:'PATCH',body:JSON.stringify({expectedRevision:f.revision,...changes})});}
 async function action(fn:()=>Promise<unknown>){if(busy)return;setBusy(true);setError('');try{await fn();await onRefresh();setEdit(null);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 function drop(e:React.DragEvent,id:string){e.preventDefault();try{const ids=JSON.parse(e.dataTransfer.getData('application/x-converge-document-ids'));if(Array.isArray(ids)&&ids.every(x=>typeof x==='string'))onDrop(ids,id);}catch{}}
 return <section className="directory-folder-panel" aria-label={trash?'Thư mục trong thùng rác':'Quản lý thư mục'} hidden={trash&&!children.length}>
 {!trash&&<div className="directory-folder-heading"><nav aria-label="Đường dẫn thư mục" className="directory-folder-breadcrumb"><button className="folder-crumb" aria-current={!current?'location':undefined} onClick={()=>onSelect('')} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,'')}><FolderOpen size={17}/>Thư mục gốc</button>{chain.map(f=><span className="folder-crumb-part" key={f.id}><ChevronRight size={14}/><button className="folder-crumb" aria-current={current===f.id?'location':undefined} onClick={()=>onSelect(f.id)}>{f.name}</button></span>)}</nav><button className="button secondary small folder-create" onClick={()=>open('create')}><FolderPlus size={17}/>Tạo thư mục</button></div>}
 {!edit&&error&&<Notice>{error}</Notice>}
 {children.length>0&&<div className="folder-card-grid">{children.map(f=><div key={f.id} data-folder-id={f.id} className="folder-card" onDragOver={e=>{if(!trash)e.preventDefault();}} onDrop={e=>{if(!trash)drop(e,f.id);}}>
 <button className="folder-open" aria-label={'📁 '+(f.favorite?'★ ':'')+f.name} disabled={trash} onClick={()=>onSelect(f.id)}><Folder size={22} fill="#e1ebe7" strokeWidth={1.5}/><span>{f.favorite&&<Star size={12} fill="currentColor"/>}{f.name}</span></button>
 {trash?<button className="button secondary small" disabled={busy} onClick={()=>void action(()=>patch(f,{trashed:false}))}>Khôi phục thư mục {f.name}</button>:<details className="folder-actions document-card-actions"><summary className="icon-button" aria-label={'Thao tác thư mục '+f.name}><MoreHorizontal size={19}/></summary><div className="document-action-menu"><button className="text-button" aria-label={'Đổi tên thư mục '+f.name} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');open('rename',f);}}><Pencil size={15}/>Đổi tên</button><button className="text-button" aria-label={'Di chuyển thư mục '+f.name} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');open('move',f);}}><FolderInput size={15}/>Di chuyển</button><button className="text-button" aria-label={(f.favorite?'Bỏ yêu thích thư mục ':'Yêu thích thư mục ')+f.name} disabled={busy} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');void action(()=>patch(f,{favorite:!f.favorite}));}}><Star size={15}/>{f.favorite?'Bỏ yêu thích':'Yêu thích'}</button><button className="text-button danger-text" aria-label={'Xóa thư mục '+f.name} onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');open('trash',f);}}><Trash2 size={15}/>Chuyển vào thùng rác</button></div></details>}
 </div>)}</div>}
 {edit&&<Modal title={edit.kind==='create'?'Tạo thư mục':edit.kind==='rename'?'Đổi tên thư mục':edit.kind==='move'?'Di chuyển thư mục':'Chuyển thư mục vào thùng rác'} onClose={()=>{if(!busy)setEdit(null);}}>
 <form onSubmit={e=>{e.preventDefault();void action(async()=>{if(edit.kind==='create')await api('/folders',{method:'POST',body:JSON.stringify({name:value.trim(),parentId:current||null})});else await patch(edit.folder!,edit.kind==='rename'?{name:value.trim()}:edit.kind==='move'?{parentId:value||null}:{trashed:true});});}}>
 {error&&<Notice>{error}</Notice>}
 {edit.kind==='trash'?<p>Ẩn thư mục và toàn bộ nội dung khỏi danh sách cá nhân. Quyền cộng tác không thay đổi. Có thể khôi phục.</p>:edit.kind==='move'?<label className="field">Thư mục đích<select aria-label="Thư mục đích" value={value} onChange={e=>setValue(e.target.value)}><FolderOptions folders={folders.filter(f=>!folderChain(folders,f.id).some(a=>a.id===edit.folder!.id))}/></select></label>:<label className="field">Tên thư mục<input aria-label="Tên thư mục" value={value} maxLength={80} required onChange={e=>setValue(e.target.value)}/></label>}
 <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>setEdit(null)}>Hủy</button><button className="button primary" disabled={busy}>Áp dụng</button></div>
 </form></Modal>}
 </section>;
}
