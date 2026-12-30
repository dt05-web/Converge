"use client";
import {useEffect,useState} from 'react';
import {api,errorMessage} from '@/lib/api';
import {Modal} from './ui';
type Availability={available:boolean;revision:number;recipients:{id:string;name:string;email:string}[]};
export function DocumentEmail({documentId,branchId,saved,allowed,onClose}:{documentId:string;branchId:string;saved:boolean;allowed:boolean;onClose:()=>void}){
 const [data,setData]=useState<Availability|null>(null),[recipient,setRecipient]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[sent,setSent]=useState(false);
 const route='/documents/'+documentId+'/branches/'+branchId+'/email';
 useEffect(()=>{const controller=new AbortController();setData(null);setRecipient('');setConsent(false);setSent(false);void api<Availability>(route,{signal:controller.signal}).then(setData).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});return()=>controller.abort();},[route]);
 async function send(){
  if(!data?.available||!recipient||!consent||!saved||!allowed||busy||sent)return;
  setBusy(true);setError('');try{const r=await api<{accepted:boolean}>(route,{method:'POST',body:JSON.stringify({recipientId:recipient,revision:data.revision,confirm:true})});if(!r.accepted)throw Error('SMTP chưa xác nhận tiếp nhận.');setSent(true);}catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 return <Modal title="Gửi tài liệu qua email" onClose={onClose}><div className="document-email-form"><p>Gửi bản TXT của phiên bản nhánh đã lưu, không có định dạng, ảnh, bình luận hay tệp đính kèm khác. Chỉ chủ sở hữu có thể gửi tới thành viên còn quyền và đã xác minh email. Thư đã gửi không thể thu hồi bằng cách thay đổi quyền.</p>
 {!data&&!error&&<p role="status">Đang kiểm tra cấu hình SMTP…</p>}{data&&!data.available&&<p role="alert">Chưa cấu hình dịch vụ SMTP gửi tài liệu.</p>}{!saved&&<p role="alert">Chờ tài liệu lưu trên máy chủ trước khi gửi.</p>}{data&&<><p>Revision máy chủ: {data.revision}</p><label className="document-email-recipient">Người nhận<select aria-label="Người nhận email" value={recipient} disabled={busy||sent||!data.available} onChange={e=>{setRecipient(e.target.value);setConsent(false);}}><option value="">Chọn thành viên</option>{data.recipients.map(r=><option key={r.id} value={r.id}>{r.name} · {r.email}</option>)}</select></label><label><input type="checkbox" checked={consent} disabled={busy||sent||!data.available} onChange={e=>setConsent(e.target.checked)}/> Tôi xác nhận gửi bản TXT cho người nhận đã chọn.</label></>}
 <button className="button primary" disabled={!data?.available||!recipient||!consent||!saved||!allowed||busy||sent} onClick={()=>void send()}>{busy?'Đang gửi…':'Gửi email'}</button>{error&&<p role="alert">{error}</p>}{sent&&<p role="status">Máy chủ SMTP đã tiếp nhận thư; chưa xác nhận thư đến hộp thư người nhận.</p>}</div></Modal>;
}
