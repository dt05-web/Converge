"use client";
import { useState } from 'react';
import { api,errorMessage } from '@/lib/api';
export function AssistantFeedback({documentId,branchId,responseId}:{documentId:string;branchId:string;responseId:string}){
 const[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 async function send(signal:string){setBusy(true);try{await api(`/documents/${documentId}/branches/${branchId}/assistant/feedback`,{method:'POST',body:JSON.stringify({responseId,signal,consent:true})});setMessage('Đã ghi nhận tín hiệu phản hồi. Không thu nội dung tài liệu hoặc tự coi là nhãn đúng/sai.');}catch(error){setMessage(errorMessage(error));}finally{setBusy(false);}}
 return <details className="assistant-warnings"><summary>Phản hồi tự nguyện</summary><p>Chỉ lưu loại phản hồi cho lần trả lời này; nội dung riêng tư không được dùng huấn luyện.</p><div className="assistant-actions">{[['accepted','Phù hợp'],['rejected','Không phù hợp'],['edited','Tôi đã chỉnh lại'],['wrong-answer','Trả lời sai'],['information-loss','Thiếu nội dung'],['numeric-error','Sai số liệu'],['style-mismatch','Văn phong chưa phù hợp']].map(([value,label])=><button type="button" key={value} disabled={busy} onClick={()=>void send(value!)}>{label}</button>)}</div>{message&&<p role="status">{message}</p>}</details>;
}
