"use client";
import {useCallback,useEffect,useState} from 'react';
import {api,errorMessage,roleLabel,type Member,type Role} from '@/lib/api';
import {Notice} from './ui';
type GrantRole=Exclude<Role,'owner'>;
type AccessRequest={id:string;userId:string;name:string;email:string;role:GrantRole;message:string};
type Policy={download:boolean;print:boolean;copy:boolean;editorsCanShare:boolean};
type Sharing={linkRole:GrantRole|null;publicRead:boolean;requests:AccessRequest[];policy:Policy};
const roles:GrantRole[]=['viewer','commenter','editor'];
export function RequestAccess({id,onGranted}:{id:string;onGranted:()=>void}){
  const [role,setRole]=useState<GrantRole>('viewer'),[message,setMessage]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  async function submit(event:React.FormEvent){
    event.preventDefault();setBusy(true);setNotice('');
    try{await api('/documents/'+id+'/access-requests',{method:'POST',body:JSON.stringify({role,message})});setNotice('Đã gửi yêu cầu nếu tài liệu tồn tại. Chủ tài liệu có thể cấp quyền.');}
    catch(error){setNotice(errorMessage(error));}finally{setBusy(false);}
  }
  return <form onSubmit={submit} className="field"><label>Quyền yêu cầu<select aria-label="Quyền yêu cầu" value={role} onChange={e=>setRole(e.target.value as GrantRole)}>{roles.map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select></label><label>Lời nhắn<textarea aria-label="Lời nhắn yêu cầu quyền" maxLength={500} value={message} onChange={e=>setMessage(e.target.value)}/></label><button className="button primary" disabled={busy}>Yêu cầu quyền truy cập</button><button type="button" className="button secondary" onClick={onGranted}>Kiểm tra quyền lại</button>{notice&&<Notice tone="info">{notice}</Notice>}</form>;
}
export function SharingControls({id,owner,members,userId,onChanged}:{id:string;owner:boolean;members:Member[];userId:string;onChanged:()=>Promise<void>}){
  const [sharing,setSharing]=useState<Sharing|null>(null),[mode,setMode]=useState<GrantRole|'restricted'|'public'>('restricted'),[token,setToken]=useState(''),[publicToken,setPublicToken]=useState(false);
  const [pending,setPending]=useState<string|null>(null),[recipient,setRecipient]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [policy,setPolicy]=useState<Policy|null>(null);
  const root='/documents/'+id;
  const refresh=useCallback(async()=>{
    try{
      const transfer=await api<{pending:string|null}>(root+'/ownership-transfer');setPending(transfer.pending);
      if(owner){const state=await api<Sharing>(root+'/sharing');setSharing(state);setMode(state.publicRead?'public':state.linkRole??'restricted');setPolicy(state.policy);}
    }catch(e){setError(errorMessage(e));}
  },[root,owner]);
  useEffect(()=>{void refresh();},[refresh]);
  async function run(action:()=>Promise<void>){setBusy(true);setError('');setNotice('');try{await action();await refresh();await onChanged();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
  const url=token?window.location.origin+(publicToken?'/public/':'/documents/')+id+'#share='+token:'';
  async function changeLink(){await run(async()=>{
    const result=await api<{token:string|null}>(root+'/sharing/link',{method:'PUT',body:JSON.stringify({linkRole:mode==='restricted'?null:mode==='public'?'viewer':mode,publicRead:mode==='public'})});setPublicToken(mode==='public');setToken(result.token??'');setNotice(mode==='restricted'?'Đã giới hạn quyền truy cập và thu hồi quyền cấp từ liên kết.':'Đã tạo liên kết mới. Liên kết cũ và các quyền cấp từ đó đã hết hiệu lực.');
  });}
  async function copy(){try{await navigator.clipboard.writeText(url);setNotice('Đã sao chép liên kết.');}catch{setNotice('Không thể sao chép tự động; hãy sao chép từ ô liên kết.');}}
  return <section className="sharing-controls" aria-label="Cài đặt quyền chia sẻ">
    {error&&<Notice>{error}</Notice>}{notice&&<Notice tone="info">{notice}</Notice>}
    {owner&&sharing&&<>
      <section className="share-general"><h3>Quyền truy cập chung</h3>
      <p>Hiện tại: {sharing.publicRead?'Công khai chỉ xem (không cần đăng nhập)':sharing.linkRole?roleLabel(sharing.linkRole)+' qua liên kết (cần đăng nhập)':'Bị giới hạn — chỉ người được mời'}</p>
      <label className="share-stacked-label">Quyền qua liên kết<select aria-label="Quyền qua liên kết" value={mode} onChange={e=>setMode(e.target.value as typeof mode)} disabled={busy}><option value="restricted">Bị giới hạn</option><option value="public">Công khai chỉ xem (không cần đăng nhập)</option>{roles.map(r=><option key={r} value={r}>{roleLabel(r)} qua liên kết</option>)}</select></label>
      <p className="review-hint">Tạo lại hoặc giới hạn sẽ thu hồi các quyền chỉ được cấp từ liên kết cũ. Quyền mời trực tiếp không đổi.</p>
      <button type="button" className="button secondary" disabled={busy} onClick={()=>void changeLink()}>{mode==='restricted'?'Áp dụng giới hạn':'Tạo liên kết mới'}</button>
      {url&&<div className="field"><input readOnly aria-label="Liên kết chia sẻ" value={url}/><button type="button" className="button secondary" onClick={()=>void copy()}>Sao chép liên kết chia sẻ</button></div>}
      </section>
      <details className="share-advanced"><summary>Quyền sử dụng tài liệu</summary>
      {policy&&<><div className="share-permissions">{([['download','Cho phép tải xuống'],['print','Cho phép in'],['copy','Cho phép sao chép'],['editorsCanShare','Cho Editor mời thêm người']] as const).map(([key,label])=><label className="share-check" key={key}><input type="checkbox" checked={policy[key]} onChange={e=>setPolicy({...policy,[key]:e.target.checked})}/>{label}</label>)}</div><p className="review-hint">Áp dụng cho thành viên không phải Owner. Không thể thu hồi nội dung đã tải xuống hoặc ngăn chụp màn hình.</p><button type="button" className="button secondary" disabled={busy} onClick={()=>void run(async()=>{await api(root+'/sharing/policy',{method:'PUT',body:JSON.stringify(policy)});setNotice('Đã lưu quyền sử dụng tài liệu.');})}>Lưu quyền sử dụng</button></>}
      </details>
      <details className="share-advanced" open={sharing.requests.length?true:undefined}><summary>Yêu cầu truy cập ({sharing.requests.length})</summary>
      {!sharing.requests.length&&<p>Không có yêu cầu đang chờ.</p>}
      {sharing.requests.map(r=><AccessRow key={r.id} request={r} busy={busy} decide={(action,role)=>void run(async()=>{await api(root+'/access-requests/'+r.id+'/decide',{method:'POST',body:JSON.stringify(action==='approve'?{action,role}:{action})});})}/>)}
      </details>
      <details className="share-advanced"><summary>Chuyển quyền sở hữu</summary>
      {pending?<><p>Đang chờ {members.find(m=>m.userId===pending)?.name??'người nhận'} xác nhận.</p><button type="button" className="button secondary" disabled={busy} onClick={()=>void run(async()=>{await api(root+'/ownership-transfer',{method:'DELETE'});})}>Hủy lời mời chuyển quyền</button></>:<>
      <label className="share-stacked-label">Người nhận quyền sở hữu<select aria-label="Người nhận quyền sở hữu" value={recipient} onChange={e=>setRecipient(e.target.value)}><option value="">Chọn Editor</option>{members.filter(m=>m.role==='editor').map(m=><option value={m.userId} key={m.userId}>{m.name}</option>)}</select></label>
      <p className="review-hint">Bạn sẽ trở thành Editor sau khi người nhận đồng ý.</p><button type="button" className="button secondary" disabled={busy||!recipient} onClick={()=>void run(async()=>{await api(root+'/ownership-transfer',{method:'POST',body:JSON.stringify({userId:recipient})});})}>Mời chuyển quyền sở hữu</button></>}
      </details>
    </>}
    {!owner&&pending===userId&&<><Notice tone="info">Bạn được mời trở thành chủ tài liệu.</Notice><button type="button" className="button primary" disabled={busy} onClick={()=>void run(async()=>{await api(root+'/ownership-transfer/decide',{method:'POST',body:JSON.stringify({accept:true})});})}>Chấp nhận quyền sở hữu</button><button type="button" className="button secondary" disabled={busy} onClick={()=>void run(async()=>{await api(root+'/ownership-transfer/decide',{method:'POST',body:JSON.stringify({accept:false})});})}>Từ chối quyền sở hữu</button></>}
  </section>;
}
export function ExpiryControl({member,disabled,onSave}:{member:Member;disabled:boolean;onSave:(value:string)=>void}){
 const local=(value?:string|null)=>{if(!value)return '';const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
 const [value,setValue]=useState(()=>local(member.expiresAt));useEffect(()=>setValue(local(member.expiresAt)),[member.expiresAt]);
 return <details className="share-member-expiry"><summary>{member.expiresAt?"Đổi hoặc bỏ thời hạn":"Đặt thời hạn"}</summary><div className="share-expiry-fields"><input type="datetime-local" aria-label={'Thời hạn của '+member.name} value={value} onChange={e=>setValue(e.target.value)} disabled={disabled}/><button type="button" className="button secondary small" disabled={disabled} onClick={()=>onSave(value)}>Lưu thời hạn</button></div></details>;
}
function AccessRow({request,busy,decide}:{request:AccessRequest;busy:boolean;decide:(action:'approve'|'deny',role:GrantRole)=>void}){
  const [role,setRole]=useState(request.role);
  return <article className="field"><strong>{request.name} · {request.email}</strong><p>{request.message}</p><select aria-label={'Cấp quyền cho '+request.name} value={role} onChange={e=>setRole(e.target.value as GrantRole)}>{roles.map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select><div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>decide('deny',role)}>Từ chối</button><button type="button" className="button primary" disabled={busy} onClick={()=>decide('approve',role)}>Cấp quyền</button></div></article>;
}
