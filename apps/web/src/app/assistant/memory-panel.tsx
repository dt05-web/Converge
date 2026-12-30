import {useEffect,useState} from 'react';
import {errorMessage,formatDate} from '@/lib/api';
import {workspaceApi} from '@/lib/workspace-ai-request';

type Entry={key:string;scope?:string;value:string;sourceConversationId:string|null;sourceMessageId:string|null;updatedAt:string};
type Memory={enabled:boolean;memories:Entry[]};
const labels:Record<string,string>={name:'Tên',address:'Cách xưng hô',major:'Ngành học',year:'Năm học',school:'Trường học',job:'Nghề nghiệp',hobby:'Sở thích',goal:'Mục tiêu',project:'Dự án',technology:'Công nghệ',habit:'Thói quen',preference:'Tùy chọn',decision:'Quyết định dự án'};
const path='/workspace-assistant/memory';

export function MemoryPanel({userId,close,openSource}:{userId:string;close:()=>void;openSource:(id:string)=>void}){
 const [memory,setMemory]=useState<Memory>();
 const [error,setError]=useState('');
 const [saving,setSaving]=useState(false);
 const [editing,setEditing]=useState<Entry|null>(null);
 const [confirmClear,setConfirmClear]=useState(false);
 const [attempt,setAttempt]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  setError('');
  workspaceApi<Memory>(userId,path,{signal:controller.signal}).then(result=>{
   if(!controller.signal.aborted)setMemory(result);
  }).catch(e=>{
   if(!controller.signal.aborted)setError(e instanceof TypeError?'Không thể kết nối với Converge để tải bộ nhớ.':errorMessage(e));
  });
  return ()=>controller.abort();
 },[attempt,userId]);
 async function save(body:object){
  setSaving(true);setError('');
  try{
   setMemory(await workspaceApi<Memory>(userId,path,{method:'POST',body:JSON.stringify(body)}));
   setEditing(null);setConfirmClear(false);
  }catch(e){setError(e instanceof TypeError?'Mất kết nối khi cập nhật. Hãy tải lại bộ nhớ để kiểm tra kết quả.':errorMessage(e));}finally{setSaving(false);}
 }
 return <div className="workspace-ai-dialog-backdrop">
  <section className="workspace-ai-dialog workspace-memory" role="dialog" aria-modal="true" aria-labelledby="memory-title">
   <h2 id="memory-title">Bộ nhớ Converge AI</h2>
   <p>Thông tin bạn khai báo có thể được dùng trong các cuộc trò chuyện mới. Tắt bộ nhớ sẽ dừng ghi và sử dụng thông tin đã lưu.</p>
   {error&&<><p role="alert">{error}</p><button type="button" className="button secondary" onClick={()=>{setMemory(undefined);setEditing(null);setConfirmClear(false);setAttempt(n=>n+1);}}>Thử lại</button></>}
   {!memory&&!error&&<p role="status">Đang tải bộ nhớ…</p>}
   {memory&&<>
    <label><input type="checkbox" checked={memory.enabled} disabled={saving} onChange={e=>void save({action:'toggle',enabled:e.target.checked})}/> Bộ nhớ dài hạn</label>
    {!memory.memories.length&&<p>Chưa có thông tin đã lưu.</p>}
    {memory.memories.map(entry=><article key={entry.key+':'+(entry.scope??'')}>
     <strong>{labels[entry.key]}{entry.scope&&entry.key!=='project'?' · '+memory.memories.find(p=>p.key==='project'&&p.scope===entry.scope)?.value:''}</strong>
     {editing?.key===entry.key&&editing.scope===entry.scope?<form onSubmit={e=>{e.preventDefault();void save({action:'edit',key:entry.key,scope:entry.scope,value:editing.value});}}>
      <input aria-label={labels[entry.key]} value={editing.value} maxLength={160} onChange={e=>setEditing({...editing,value:e.target.value})}/>
      <button className="button primary" disabled={saving||!editing.value.trim()}>Lưu</button>
      <button type="button" className="button secondary" onClick={()=>setEditing(null)}>Hủy</button>
     </form>:<p>{entry.value}</p>}
     <small>{formatDate(entry.updatedAt)}</small>
     <div>
      {entry.sourceConversationId&&<button className="button secondary" disabled={saving} onClick={()=>openSource(entry.sourceConversationId!)}>Cuộc trò chuyện nguồn</button>}
      <button className="button secondary" disabled={saving} onClick={()=>setEditing(entry)}>Sửa</button>
      <button className="button danger" disabled={saving} onClick={()=>void save({action:'remove',key:entry.key,scope:entry.scope})}>Xóa</button>
     </div>
    </article>)}
    {confirmClear&&<p> Xóa mọi thông tin đã ghi nhớ? Lịch sử trò chuyện vẫn được giữ.</p>}
   </>}
   <div>
    {!!memory?.memories.length&&<button className="button danger" disabled={saving} onClick={()=>confirmClear?void save({action:'clear'}):setConfirmClear(true)}>{confirmClear?'Xác nhận xóa':'Xóa toàn bộ'}</button>}
    <button className="button secondary" disabled={saving} onClick={close}>Đóng</button>
   </div>
  </section>
 </div>;
}
