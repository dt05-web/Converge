import {readAssistantEvents} from './assistant-client';
import {api,errorMessage} from './api';

export type Summary={id:string;title:string;updatedAt:string;expiresAt:string};
type Turn={id:string;request:string;answer:string;kind:'chat'|'search'|'research';warnings?:string[];provenance?:'controlled-draft';papers?:{doi:string;title:string;authors:string;year:number|null;venue:string}[];at:string;documents:{id:string;title:string;updatedAt:string}[]};
export type Conversation=Summary&{turns:Turn[]};
export function workspaceApi<T>(userId:string,path:string,options:RequestInit={}){
 return api<T>(path,{...options,cache:'no-store',headers:{'X-Converge-Account':userId}});
}
export async function queryConversation(userId:string,body:object,signal:AbortSignal,onDelta:(text:string)=>void){
 const response=await fetch('/api/workspace-assistant/query',{method:'POST',credentials:'same-origin',signal,
  headers:{'Content-Type':'application/json',Accept:'text/event-stream, application/json','X-Converge-Account':userId},body:JSON.stringify(body)});
 const parse=(value:unknown)=>{
  const result=value as {conversation?:Conversation};
  if(!result?.conversation?.id||!Array.isArray(result.conversation.turns))throw Error('Chưa nhận được cuộc trò chuyện hoàn chỉnh.');
  return result.conversation;
 };
 if(!response.ok){const problem=await response.json().catch(()=>null);throw Error(problem?.message??problem?.error??'Không thể hoàn tất yêu cầu AI. Hãy thử lại.');}
 if(!response.headers.get('content-type')?.includes('text/event-stream'))return parse(await response.json());
 if(!response.body)throw Error('Chưa nhận được phản hồi AI.');
 return readAssistantEvents(response.body,update=>{if(update.kind==='delta')onDelta(update.text);},parse);
}
type Snapshot={question:string;draft:string;conversationId?:string;conversation?:Conversation;error?:string;finished:boolean};
type Request={userId:string;controller:AbortController;state:Snapshot;listeners:Set<()=>void>};
let current:Request|undefined;

export function workspaceRequest(userId:string){
 return current?.userId===userId?current:undefined;
}

export function workspaceStatus(userId:string){
 const state=workspaceRequest(userId)?.state;
 if(!state)return '';
 return state.finished?state.conversationId?'AI đã trả lời':'Xem trạng thái AI':'AI đang trả lời…';
}

export function clearWorkspaceRequest(userId:string){
 const job=workspaceRequest(userId);
 if(!job)return;
 current=undefined;
 job.controller.abort();
}

export function startWorkspaceRequest(userId:string,question:string,body:object){
 if(current&&current.userId!==userId)clearWorkspaceRequest(current.userId);
 if(current&&!current.state.finished)throw Error('AI đang xử lý yêu cầu khác.');
 const job:Request={userId,controller:new AbortController(),state:{question,draft:'',finished:false},listeners:new Set()};
 current=job;
 const update=(patch:Partial<Snapshot>)=>{
  job.state={...job.state,...patch};
  job.listeners.forEach(listener=>listener());
 };
 void (async()=>{
  try{
   const conversation=await queryConversation(userId,body,job.controller.signal,text=>update({draft:job.state.draft+text}));
   update({conversationId:conversation.id,conversation:job.listeners.size&&location.pathname==='/assistant'?conversation:undefined,finished:true,draft:'',question:''});
  }catch(error){
   update({finished:true,draft:'',error:job.controller.signal.aborted?'':errorMessage(error)});
  }
 })();
 return job;
}
