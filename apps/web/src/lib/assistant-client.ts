import type { AssistantRequest, AssistantResponse } from '@converge/shared';
import { ApiError } from './api';

export type AssistantStreamUpdate = { kind:'delta'; text:string } | { kind:'status'; text:string } | {kind:'reset';text:string};

function responseValue(value:unknown):AssistantResponse {
  const response=value as Partial<AssistantResponse>|null;
  if(!response||typeof response.id!=='string'||typeof response.conversationId!=='string'||typeof response.documentId!=='string'||typeof response.branchId!=='string'||!Number.isSafeInteger(response.revision)||typeof response.answer!=='string'||!['extractive','provider','unavailable'].includes(response.mode??'')||!Array.isArray(response.citations)||!Array.isArray(response.findings)||!Array.isArray(response.warnings)||!Array.isArray(response.tasks)||!response.usage||!response.provider)throw new Error('Phản hồi trợ lý không đúng định dạng. Hãy thử phân tích lại.');
  if(response.citations.some(c=>!c||c.documentId!==response.documentId||c.branchId!==response.branchId||c.revision!==response.revision||typeof c.regionId!=='string'||typeof c.quote!=='string'||!Array.isArray(c.headingPath)||!Number.isSafeInteger(c.blockIndex)||!Number.isSafeInteger(c.from)||!Number.isSafeInteger(c.to)))throw new Error('Nguồn căn cứ không khớp phạm vi phản hồi.');
  if(response.editPlan&&(response.editPlan.documentId!==response.documentId||response.editPlan.branchId!==response.branchId||response.editPlan.expectedRevision!==response.revision||response.editPlan.requiresConfirmation!==true))throw new Error('Đề xuất chỉnh sửa không khớp tài liệu hoặc phiên bản.');
  return response as AssistantResponse;
}

/** Reads actual provider/server events. Never simulates token generation. */
export async function readAssistantEvents<T=AssistantResponse>(stream:ReadableStream<Uint8Array>,onUpdate?:(update:AssistantStreamUpdate)=>void,parse:(value:unknown)=>T=responseValue as (value:unknown)=>T):Promise<T>{
  const reader=stream.getReader(),decoder=new TextDecoder();let buffer='',received=0,result:T|undefined;
  function consume(frame:string){
    const lines=frame.split('\n'),event=lines.find(line=>line.startsWith('event:'))?.slice(6).trim()??'message',data=lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
    if(!data||data==='[DONE]')return;
    const value=JSON.parse(data) as Record<string,unknown>;
    if(event==='error')throw new Error((typeof value.message==='string'?value.message:'Trợ lý chưa hoàn tất phản hồi.')+(typeof value.code==='string'&&/^PROVIDER_[A-Z_]+$/u.test(value.code)?' ('+value.code+')':''));
    if(event==='reset'){onUpdate?.({kind:'reset',text:String(value.message??'Đang sinh lại bản nháp sau kiểm tra.')} );}
    else if(event==='delta'||typeof value.delta==='string'){const text=typeof value.text==='string'?value.text:typeof value.delta==='string'?value.delta:'';if(text)onUpdate?.({kind:'delta',text});}
    else if(event==='status'){if(typeof value.message==='string'||typeof value.text==='string')onUpdate?.({kind:'status',text:String(value.message??value.text)});}
    else if(event==='result'||event==='response'||value.answer!==undefined)result=parse(value.response??value.result??value);
  }
  try{
    while(true){const chunk=await reader.read();if(chunk.done)break;received+=chunk.value.byteLength;if(received>1_000_000)throw new Error('Phản hồi vượt giới hạn hiển thị.');buffer=(buffer+decoder.decode(chunk.value,{stream:true})).replaceAll('\r\n','\n');let end:number;while((end=buffer.indexOf('\n\n'))>=0){consume(buffer.slice(0,end));buffer=buffer.slice(end+2);}}
    buffer+=decoder.decode();if(buffer.trim())consume(buffer);if(!result)throw new Error('Kết nối kết thúc trước khi có phản hồi hoàn chỉnh.');return result;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

export async function requestAssistant(documentId:string,branchId:string,request:AssistantRequest,{signal,onUpdate}:{signal:AbortSignal;onUpdate?:(update:AssistantStreamUpdate)=>void}):Promise<AssistantResponse>{
  const response=await fetch(`/api/documents/${encodeURIComponent(documentId)}/branches/${encodeURIComponent(branchId)}/assistant/query`,{method:'POST',credentials:'same-origin',signal,headers:{'Content-Type':'application/json',Accept:'text/event-stream, application/json'},body:JSON.stringify(request)});
  if(!response.ok){const value=await response.json().catch(()=>({})) as Record<string,unknown>;throw new ApiError(typeof value.message==='string'?value.message:typeof value.error==='string'?value.error:'Trợ lý chưa thể xử lý yêu cầu này.',response.status);}
  if(response.headers.get('content-type')?.includes('text/event-stream')){if(!response.body)throw new Error('Chưa có luồng phản hồi từ trợ lý.');return readAssistantEvents(response.body,onUpdate);}
  const text=await response.text();if(text.length>1_000_000)throw new Error('Phản hồi vượt giới hạn hiển thị.');return responseValue(JSON.parse(text));
}

