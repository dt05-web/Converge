"use client";
import {useEffect,useState} from 'react';
import {api,downloadFile,errorMessage} from '@/lib/api';
import {Modal} from './ui';
type Attachment={id:string;filename:string;mimeType:string;byteSize:number;sha256:string};
export function DocumentAttachments({documentId,writable,allowDownload,onClose}:{documentId:string;writable:boolean;allowDownload:boolean;onClose:()=>void}){
 const [rows,setRows]=useState<Attachment[]>([]),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState<string|null>(null);
 const route='/documents/'+documentId+'/attachments';
 async function refresh(signal?:AbortSignal){const data=await api<{attachments:Attachment[]}>(route,{signal});setRows(data.attachments);setLoaded(true);}
 useEffect(()=>{const c=new AbortController();void refresh(c.signal).catch(e=>{if(!c.signal.aborted)setError(errorMessage(e));});return()=>c.abort();},[documentId]);
 async function upload(){
  if(!file||busy||!writable)return;setBusy(true);setError('');
  try{
   if(file.size<1||file.size>1048576)throw Error('Tệp phải từ 1 byte đến 1 MB.');
   const mimeType=file.name.toLowerCase().endsWith('.pdf')?'application/pdf':file.name.toLowerCase().endsWith('.txt')?'text/plain':'';
   if(!mimeType)throw Error('Chỉ hỗ trợ PDF hoặc TXT UTF-8.');
   const data=new Uint8Array(await file.arrayBuffer());let text='';for(let i=0;i<data.length;i+=8192)text+=String.fromCharCode(...data.subarray(i,i+8192));
   await api(route,{method:'POST',body:JSON.stringify({filename:file.name,mimeType,base64:btoa(text)})});setFile(null);await refresh();
  }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 async function remove(id:string){if(busy||!writable||confirm!==id)return;setBusy(true);setError('');try{await api(route+'/'+id,{method:'DELETE'});setConfirm(null);await refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function download(a:Attachment){if(busy||!allowDownload)return;setBusy(true);setError('');try{const response=await fetch('/api'+route+'/'+a.id,{credentials:'same-origin'});if(!response.ok)throw Error('Không tải được tệp hoặc quyền tải đã thay đổi.');downloadFile(a.filename,await response.blob(),'application/octet-stream');}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 return <Modal title="Tệp đính kèm" onClose={onClose}><p>Tệp đính kèm dùng chung ở cấp tài liệu, không thuộc riêng từng nhánh. Chỉ hỗ trợ PDF/TXT, tối đa 1 MB/tệp, 10 tệp. Không chèn vào nội dung, không tự mang theo khi sao chép hoặc xuất Word/PDF. Cần kết nối máy chủ.</p>
 {writable&&<form onSubmit={e=>{e.preventDefault();void upload();}}><label>Chọn tệp đính kèm<input aria-label="Chọn tệp đính kèm" type="file" accept=".pdf,.txt" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)}/></label><button className="button primary" disabled={busy||!file||!loaded}>Tải lên tệp</button></form>}
 {error&&<p role="alert">{error}</p>}{!loaded&&!error&&<p role="status">Đang tải…</p>}{loaded&&!rows.length&&<p>Chưa có tệp đính kèm.</p>}
 <ul>{rows.map(a=><li key={a.id}><span>{a.filename} · {a.byteSize} byte</span> <button className="button secondary small" disabled={busy||!allowDownload} onClick={()=>void download(a)} aria-label={'Tải '+a.filename}>Tải xuống</button>{writable&&<>{confirm===a.id?<><button disabled={busy} onClick={()=>void remove(a.id)}>Xác nhận xóa</button><button onClick={()=>setConfirm(null)}>Hủy</button></>:<button disabled={busy} onClick={()=>setConfirm(a.id)} aria-label={'Xóa '+a.filename}>Xóa</button>}</>}</li>)}</ul>
 </Modal>;
}
