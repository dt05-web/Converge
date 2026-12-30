'use client';
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {api,errorMessage} from '@/lib/api';
import {Modal} from './ui';
type Status={available:boolean;remote:boolean;provider:string|null;revision:number;characters:number;maxCharacters:number;language:'vi'|'en';title:string};
type Draft={draftId:string;revision:number;text:string;warnings:string[]};
export function TranslationDialog({documentId,branchId,saved,allowed,onClose}:{documentId:string;branchId:string;saved:boolean;allowed:boolean;onClose:()=>void}){
 const router=useRouter(),route='/documents/'+documentId+'/branches/'+branchId+'/translation';
 const [status,setStatus]=useState<Status|null>(null),[target,setTarget]=useState<'vi'|'en'>('en'),[consent,setConsent]=useState(false),[draft,setDraft]=useState<Draft|null>(null),[title,setTitle]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let live=true;setStatus(null);void api<Status>(route).then(s=>{if(live){setStatus(s);setTarget(s.language==='en'?'vi':'en');setTitle(('Bản dịch - '+s.title).slice(0,180));}}).catch(e=>{if(live)setError(errorMessage(e));});return()=>{live=false;};},[route]);
 async function preview(){if(!status||!saved||!allowed||busy||!status.available||status.remote&&!consent)return;setBusy(true);setError('');setDraft(null);try{setDraft(await api<Draft>(route+'/preview',{method:'POST',body:JSON.stringify({target,expectedRevision:status.revision,consent})}));}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 async function copy(){if(!draft||!saved||!allowed||busy||!title.trim())return;setBusy(true);setError('');try{const r=await api<{documentId:string}>(route+'/copy',{method:'POST',body:JSON.stringify({draftId:draft.draftId,title})});onClose();router.push('/documents/'+r.documentId);}catch(e){setError(errorMessage(e));setDraft(null);}finally{setBusy(false);}}
 return <Modal title="Dịch tài liệu" subtitle="Tạo bản sao văn bản thuần từ nhánh đã lưu; không sửa bản gốc" onClose={onClose} wide>
  <p>Dịch tối đa 4.000 ký tự từ nhánh hiện tại. Bản sao chỉ chứa văn bản, không giữ bố cục, định dạng, ảnh và lịch sử. Kiểm tra bản dịch trước khi tạo.</p>
  {!status&&!error&&<p role="status">Đang kiểm tra cấu hình dịch…</p>}
  {status&&<><p>Nguồn: {status.language==='vi'?'Tiếng Việt':'Tiếng Anh'} · {status.characters}/{status.maxCharacters} ký tự · {status.available?'Nhà cung cấp: '+status.provider:'Chưa cấu hình nhà cung cấp dịch.'}</p><label className="language-controls">Ngôn ngữ đích <select aria-label="Ngôn ngữ đích" disabled={busy} value={target} onChange={e=>{setTarget(e.target.value as 'vi'|'en');setDraft(null);}}><option value="vi">Tiếng Việt</option><option value="en">Tiếng Anh</option></select></label>{status.remote&&<label className="language-controls"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>{setConsent(e.target.checked);if(!e.target.checked)setDraft(null);}}/> Tôi đồng ý gửi toàn bộ văn bản nhánh đến nhà cung cấp dịch bên ngoài</label>}
  <button className="button primary small" disabled={busy||!saved||!allowed||!status.available||status.characters===0||status.characters>status.maxCharacters||target===status.language||status.remote&&!consent} onClick={()=>void preview()}>Xem trước bản dịch</button></>}
  {busy&&<p role="status">Đang xử lý…</p>}{error&&<p role="alert">{error}</p>}
  {draft&&<section aria-label="Bản dịch xem trước"><textarea aria-label="Nội dung bản dịch" value={draft.text} readOnly rows={10}/>{draft.warnings.map((w,i)=><p key={i}>{w}</p>)}<label>Tên bản sao <input aria-label="Tên bản sao dịch" value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label><button className="button primary small" disabled={busy||!saved||!allowed||!title.trim()} onClick={()=>void copy()}>Tạo bản sao đã dịch</button></section>}
 </Modal>;
}
