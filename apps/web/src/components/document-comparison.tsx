"use client";
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {api,type DocumentRecord,type RichContent} from '@/lib/api';
import {Modal} from './ui';
import {RichPreview} from './rich-preview';

type Snapshot={base:RichContent;other:RichContent;revision:number;otherRevision:number;identical:boolean};
export function DocumentComparison({documentId,branchId,saved,allowed,onClose}:{documentId:string;branchId:string;saved:boolean;allowed:boolean;onClose:()=>void}){
 const router=useRouter();
 const [documents,setDocuments]=useState<DocumentRecord[]>([]),[otherId,setOtherId]=useState(''),[title,setTitle]=useState('Bản rà soát so sánh'),[result,setResult]=useState<Snapshot|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{const controller=new AbortController();api<{documents:DocumentRecord[]}>('/documents',{signal:controller.signal}).then(r=>setDocuments(r.documents.filter(d=>d.id!==documentId&&!d.trashedAt&&!d.sharedTrashedAt))).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Không tải được danh mục.');});return()=>controller.abort();},[documentId]);
 const other=documents.find(d=>d.id===otherId);
 async function run(create:boolean){
  if(busy||!saved||!allowed||!other||create&&(!result||result.identical||!title.trim()))return;
  setBusy(true);setError('');
  try{
   if(create){
    const response=await api<{document:DocumentRecord}>('/documents/'+documentId+'/compare',{method:'POST',body:JSON.stringify({branchId,otherId:other.id,otherBranchId:other.mainBranchId,create:true,title:title.trim(),expectedRevision:result!.revision,expectedOtherRevision:result!.otherRevision})});
    onClose();router.push('/documents/'+response.document.id);
   }else{setResult(null);setResult(await api<Snapshot>('/documents/'+documentId+'/compare',{method:'POST',body:JSON.stringify({branchId,otherId:other.id,otherBranchId:other.mainBranchId})}));}
  }catch(e){setResult(null);setError(e instanceof Error?e.message:'Không thể so sánh.');}finally{setBusy(false);}
 }
 return <Modal title="So sánh tài liệu" onClose={onClose}><p>So sánh nội dung hai bản máy chủ đã lưu, gồm văn bản, định dạng, danh sách và bảng độc lập. Không hỗ trợ đối tượng/tham chiếu hoặc so sánh thiết lập trang. Bản rà soát mới giữ tài liệu gốc và chứa một đề xuất chưa được chấp nhận.</p>
 <label>Tài liệu đối chiếu<select aria-label="Tài liệu đối chiếu" value={otherId} disabled={busy} onChange={e=>{setOtherId(e.target.value);setResult(null);setError('');}}><option value="">Chọn tài liệu</option>{documents.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}</select></label>
 <button className="button primary" disabled={busy||!other||!saved||!allowed} onClick={()=>void run(false)}>Xem trước so sánh</button>
 {!saved&&<p role="status">Chờ lưu trên máy chủ trước khi so sánh.</p>}{error&&<p role="alert">{error}</p>}
 {result&&<><p role="status">{result.identical?'Nội dung giống nhau.':'Có khác biệt về nội dung hoặc định dạng.'} · Phiên bản {result.revision} / {result.otherRevision}</p><div className="review-content-compare"><section aria-label="Bản gốc so sánh"><h3>Bản gốc</h3><RichPreview content={result.base}/></section><section aria-label="Bản đối chiếu"><h3>Bản đối chiếu</h3><RichPreview content={result.other}/></section></div>{!result.identical&&<><label>Tên tài liệu rà soát<input aria-label="Tên tài liệu rà soát" value={title} maxLength={180} disabled={busy} onChange={e=>setTitle(e.target.value)}/></label><button className="button primary" disabled={busy||!saved||!allowed||!title.trim()} onClick={()=>void run(true)}>Tạo tài liệu riêng có đề xuất</button></>}</>}
 </Modal>;
}
