'use client';
import {useEffect,useState,useCallback} from 'react';
import {api,errorMessage,type Member} from '@/lib/api';
import {Notice} from './ui';
type Approval={id:string;revision:number;status:'pending'|'approved'|'rejected'|'cancelled';requesterId:string;reviewerId:string};
type Change={revision:number;actorId:string;actorName:string;createdAt:string};
export function BranchApproval({documentId,branchId,owner,userId,members,saved,revision}:{documentId:string;branchId:string;owner:boolean;userId:string;members:Member[];saved:boolean;revision:number}){
 const root='/documents/'+documentId+'/branches/'+branchId;
 const [approval,setApproval]=useState<Approval|null>(null),[reviewer,setReviewer]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[expanded,setExpanded]=useState(false);
 const refresh=useCallback(async()=>{try{const r=await api<{approval:Approval|null}>(root+'/approval');setApproval(r.approval);}catch{/* Preserve the last known state when disconnected. */}},[root]);
 useEffect(()=>{setApproval(null);void refresh();const timer=setInterval(refresh,3000);return()=>clearInterval(timer);},[refresh]);
 async function act(action:()=>Promise<unknown>){setBusy(true);setError('');try{await action();await refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
 const pending=approval?.status==='pending';
 return <section className="branch-approval" aria-label="Phê duyệt phiên bản">
  <button type="button" className="button secondary small" aria-expanded={expanded} onClick={()=>{setExpanded(!expanded);void refresh();}}>Phê duyệt{pending?' · Đang khóa':''}</button>
  {pending&&<span role="status">Nhánh đang khóa để phê duyệt phiên bản {approval.revision}.</span>}
  {expanded&&<div className="field">
   {error&&<Notice>{error}</Notice>}
   {approval&&<p>Phiên bản {approval.revision} · {({pending:'Đang chờ',approved:'Đã phê duyệt',rejected:'Đã từ chối',cancelled:'Đã hủy'})[approval.status]} · Người duyệt: {members.find(m=>m.userId===approval.reviewerId)?.name??'Thành viên'}</p>}
   {pending?<div className="modal-actions">
    {approval.reviewerId===userId&&<><button type="button" className="button primary small" disabled={busy} onClick={()=>void act(()=>api(root+'/approval/'+approval.id+'/decide',{method:'POST',body:JSON.stringify({decision:'approved'})}))}>Phê duyệt phiên bản</button><button type="button" className="button secondary small" disabled={busy} onClick={()=>void act(()=>api(root+'/approval/'+approval.id+'/decide',{method:'POST',body:JSON.stringify({decision:'rejected'})}))}>Từ chối phiên bản</button></>}
    {owner&&<button type="button" className="button secondary small" disabled={busy} onClick={()=>void act(()=>api(root+'/approval/'+approval.id+'/decide',{method:'POST',body:JSON.stringify({decision:'cancelled'})}))}>Hủy yêu cầu phê duyệt</button>}
   </div>:owner&&<><label>Người phê duyệt<select aria-label="Người phê duyệt" value={reviewer} onChange={e=>setReviewer(e.target.value)}><option value="">Chọn thành viên</option>{members.filter(m=>m.userId!==userId&&(!m.expiresAt||Date.parse(m.expiresAt)>Date.now())).map(m=><option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label><p>Khóa chỉnh sửa nhánh trong khi chờ duyệt. Sau khi xử lý, nhánh được mở lại; kết quả gắn với đúng phiên bản đã duyệt.</p><button type="button" className="button primary small" disabled={busy||!saved||!reviewer} onClick={()=>void act(()=>api(root+'/approval',{method:'POST',body:JSON.stringify({reviewerId:reviewer,expectedRevision:revision})}))}>Yêu cầu phê duyệt</button></>}
  </div>}
 </section>;
}
export function BranchChanges({documentId,branchId,userId,revision}:{documentId:string;branchId:string;userId:string;revision:number}){
 const root='/documents/'+documentId+'/branches/'+branchId;
 const key='converge-change-notice:'+userId+':'+branchId;
 const [watch,setWatch]=useState(false),[cursor,setCursor]=useState<number|null>(null),[changes,setChanges]=useState<Change[]>([]),[expanded,setExpanded]=useState(false),[seenThrough,setSeenThrough]=useState(0);
 useEffect(()=>{setChanges([]);setCursor(null);setWatch(false);try{const raw=localStorage.getItem(key);if(raw!==null&&/^\d+$/.test(raw)){setWatch(true);setCursor(Number(raw));}}catch{}},[key]);
 useEffect(()=>{if(!watch||cursor===null)return;let live=true;
  async function refresh(){try{const r=await api<{revision:number;changes:Change[]}>(root+'/changes?after='+cursor);if(live){setChanges(r.changes.filter(c=>c.actorId!==userId));setSeenThrough(Math.max(cursor??0,...r.changes.map(c=>c.revision)));}}catch{}}
  void refresh();const timer=setInterval(refresh,3000);return()=>{live=false;clearInterval(timer);};
 },[root,watch,cursor,userId,revision]);
 function toggle(){if(watch){setWatch(false);setChanges([]);setCursor(null);try{localStorage.removeItem(key);}catch{}}else{setWatch(true);setCursor(revision);try{localStorage.setItem(key,String(revision));}catch{}}}
 function read(){const last=Math.max(cursor??0,seenThrough);setCursor(last);setChanges([]);try{localStorage.setItem(key,String(last));}catch{}}
 return <section aria-label="Thông báo thay đổi tài liệu"><button type="button" className="button secondary small" aria-pressed={watch} onClick={toggle}>{watch?'Tắt theo dõi thay đổi':'Theo dõi thay đổi'}</button>{watch&&<><button type="button" className="button secondary small" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>Thay đổi mới ({changes.length})</button>{expanded&&<div className="field">{changes.length?changes.map(c=><div key={c.revision}>{c.actorName} · phiên bản {c.revision} · {new Date(c.createdAt).toLocaleString('vi-VN')}</div>):<p>Không có thay đổi mới.</p>}<button type="button" className="button secondary small" onClick={read}>Đánh dấu đã đọc</button></div>}</>}</section>;
}
