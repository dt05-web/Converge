"use client";
import {useEffect,useRef,useState} from 'react';
import type {AssistantResponse} from '@converge/shared';
import {api,errorMessage} from '@/lib/api';
import {History} from 'lucide-react';
type Saved={id:string;payload:{request:string;response:AssistantResponse}};
type Thread={id:string;title:string;count:number};
export function AssistantSavedHistory({documentId,branchId,online,busy,onRestore,onClear,threads,selected,onSelect}:{documentId:string;branchId:string;online:boolean;busy:boolean;onRestore:(rows:Saved[])=>void;onClear:()=>void;threads:Thread[];selected?:string;onSelect:(id:string)=>void}){
 const menu=useRef<HTMLDetailsElement>(null);
 const[enabled,setEnabled]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState(''),callbacks=useRef({onRestore,onClear}),version=useRef(0);callbacks.current={onRestore,onClear};const base=`/documents/${documentId}/branches/${branchId}/assistant`;
 useEffect(()=>{let active=true;const run=++version.current;setEnabled(false);setError('');if(online)void api<{policy:{enabled:boolean};responses:Saved[]}>(base+'/saved-history').then(result=>{if(active&&run===version.current){setEnabled(result.policy.enabled);if(result.policy.enabled)callbacks.current.onRestore(result.responses.reverse());}}).catch(failure=>{if(active&&run===version.current)setError(errorMessage(failure));});return()=>{active=false;version.current++;};},[base,online]);
 async function consent(value:boolean){const run=++version.current;setEnabled(value);setWorking(true);setError('');try{await api(base+'/history-consent',{method:'PUT',body:JSON.stringify({enabled:value})});if(run!==version.current)return;if(!value)callbacks.current.onClear();}catch(failure){if(run===version.current){setEnabled(!value);setError(errorMessage(failure));}}finally{if(run===version.current)setWorking(false);}}
 return <details ref={menu} className="assistant-context-settings assistant-chat-history" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}} onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}}}>
  <summary aria-label="Lịch sử trò chuyện AI" title="Lịch sử trò chuyện AI"><History size={18}/></summary>
  <div className="assistant-settings-body">
   <div className="assistant-settings-title">Lịch sử trò chuyện</div>
   <p>Riêng tư trên tài liệu và nhánh này</p>
   {threads.length===0&&<p>Chưa có cuộc trò chuyện.</p>}
   {threads.map(thread=><button className="assistant-thread" type="button" key={thread.id} disabled={busy||working} aria-current={selected===thread.id} onClick={()=>{onSelect(thread.id);if(menu.current)menu.current.open=false;}}>
    <span>{thread.title}</span><small>{thread.count} lượt</small>
   </button>)}
   <label className="assistant-consent"><input aria-label="Lưu lịch sử AI 7 ngày" type="checkbox" checked={enabled} disabled={!online||busy||working} onChange={event=>void consent(event.target.checked)}/><span>Lưu hội thoại, đề xuất và lịch sử áp dụng trên máy chủ tối đa 7 ngày từ lượt tiếp theo. Không dùng để huấn luyện.</span></label>
   {working&&<p role="status">Đang cập nhật lựa chọn lưu lịch sử…</p>}
   {!enabled&&<p>Chỉ giữ trong phiên. Tải lại trang sẽ xóa lịch sử chưa lưu.</p>}
   {enabled&&<button type="button" disabled={!online||busy||working} onClick={()=>void consent(false)}>Xóa bản lưu và ngừng lưu</button>}
   {error&&<p role="alert">{error}</p>}
  </div>
 </details>;
}
