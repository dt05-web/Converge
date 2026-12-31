"use client";

import { useEffect,useRef,useState,type FormEvent } from 'react';
import { ArrowDownToLine,ArrowUpRight,BookOpen,Check,ChevronDown,Clipboard,LoaderCircle,PenLine,Plus,Redo2,RefreshCw,SendHorizontal,Settings2,ShieldCheck,Square,Sparkles,Undo2,X } from 'lucide-react';
import {editTasks,isStandaloneAssistantFollowup,routeTasks,isBroadReadTask,type AssistantCitation,type AssistantEditPlan,type AssistantResponse,type AssistantScope,type AssistantSelection,type AssistantStatus,type AssistantTask } from '@converge/shared';
import { api,ApiError,errorMessage } from '@/lib/api';
import { requestAssistant } from '@/lib/assistant-client';
import { trainingDiff } from '@/lib/training-diff';
import './assistant.css';
import { AssistantFeedback } from './feedback';
import {AssistantSavedHistory} from './saved-history';
import {AssistantMarkdown} from './assistant-markdown';

type Message={id:string;request:string;task?:AssistantTask;response?:AssistantResponse;error?:string;cancelled?:boolean};
type History={threads:Map<string,Message[]>;messages:Message[];conversationId?:string;expiresAt:number};
const histories=new Map<string,History>();
const scopeLabels:Record<AssistantScope,string>={selection:'Vùng văn bản đã chọn',paragraph:'Đoạn hiện tại',section:'Mục hiện tại',chapter:'Chương hiện tại',document:'Tài liệu đang mở',related:'Các vùng liên quan'};
const prompts:{title:string;request:string;task:AssistantTask}[]=[
 {title:'Tóm tắt tài liệu',request:'Tóm tắt tài liệu này.',task:'SUMMARIZATION'},
 {title:'Viết lại đoạn văn',request:'Viết lại đoạn văn đã bôi đen rõ ràng, tự nhiên và giữ nguyên ý nghĩa.',task:'REWRITE'},
 {title:'Tạo bản nháp',request:'Tạo bản nháp dựa trên nội dung tài liệu.',task:'DRAFT'},
 {title:'Kiểm tra nội dung',request:'Kiểm tra lỗi và mâu thuẫn trong tài liệu, chỉ rõ căn cứ.',task:'CONSISTENCY_CHECK'}
];


export type AssistantPanelProps={readOnlyTabs?:boolean;userId:string;documentId:string;branchId:string;online:boolean;canEdit:boolean;getContext:(kind:'general'|'document'|'selection'|'read-document')=>Promise<{revision:number;selection?:AssistantSelection;savedSnapshot?:boolean}>;onNavigateCitation:(citation:AssistantCitation)=>void|Promise<void>;onApply:(plan:AssistantEditPlan,mode:'replace'|'insert',editedText?:string)=>Promise<void>;onUndo?:()=>Promise<void>;onRedo?:()=>Promise<void>;canUndo?:boolean;canRedo?:boolean;onClose:()=>void;initialRequest?:string;initialTask?:AssistantTask;requestKey?:number};

function EditPreview({plan,canEdit,online,onApply,onReject}:{plan:AssistantEditPlan;canEdit:boolean;online:boolean;onApply:AssistantPanelProps['onApply'];onReject:()=>void}){
 const[text,setText]=useState(plan.proposedText),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false),[acknowledged,setAcknowledged]=useState(false);
 const changed=text!==plan.proposedText,blocked=plan.verification==='FAIL'&&!changed||!canEdit||!online||!text.trim()||!acknowledged||done;
 async function apply(mode:'replace'|'insert'){setBusy(true);setError('');try{await onApply(plan,mode,text);setDone(true);}catch(failure){setError(errorMessage(failure));}finally{setBusy(false);}}
 return <section className="assistant-edit" aria-label="Xem trước chỉnh sửa AI"><div className="assistant-edit-heading"><PenLine size={15}/><strong>Đề xuất chỉnh sửa</strong><span className={`assistant-proof ${plan.verification.toLowerCase()}`}>{plan.verification==='PASS'?'Đã qua kiểm tra hẹp':plan.verification==='FAIL'?'Có lỗi cần xử lý':'Cần người dùng kiểm tra'}</span></div>
 <details><summary>Nội dung gốc và khác biệt</summary><p className="assistant-original">{plan.originalText||'Vị trí chèn nội dung mới'}</p><div className="assistant-diff" aria-label="Khác biệt đề xuất">{trainingDiff(plan.originalText,text).map((part,i)=>part.kind==='added'?<mark key={i}>{part.text}</mark>:part.kind==='removed'?<del key={i}>{part.text}</del>:<span key={i}>{part.text}</span>)}</div></details>
 <label className="assistant-field">Chỉnh lại đề xuất<textarea aria-label="Nội dung đề xuất AI" value={text} onChange={event=>{setText(event.target.value);setAcknowledged(false);}} disabled={busy||done} maxLength={6000}/></label>
 {changed&&<p className="assistant-note">Bạn đã sửa bản đề xuất; nội dung được kiểm tra lại khi áp dụng.</p>}
 {!!plan.preservedFacts.length&&<details><summary>Dữ kiện cần bảo toàn</summary><ul>{plan.preservedFacts.map((fact,index)=><li key={index}>{fact}</li>)}</ul></details>}
 {!!plan.warnings.length&&<div className="assistant-warnings">{plan.warnings.map((warning,index)=><p key={index}>{warning}</p>)}</div>}
 {!!plan.verificationEvidence?.length&&<details><summary>Đối chiếu ngữ nghĩa độc lập</summary>{plan.verificationEvidence.map((e,i)=><p key={i}>{e.method.toUpperCase()}: {e.status} · {e.relation??'chưa có dự đoán'}{e.truncated?' · ngữ cảnh bị cắt':''}. Tín hiệu model chưa phải nhãn được xác nhận.</p>)}</details>}
 {!!plan.assumptions.length&&<details><summary>Giả định cần xác nhận</summary><ul>{plan.assumptions.map((assumption,index)=><li key={index}>{assumption}</li>)}</ul></details>}
 {!done&&<label className="assistant-confirm"><input type="checkbox" checked={acknowledged} disabled={busy||plan.verification==='FAIL'&&!changed} onChange={event=>setAcknowledged(event.target.checked)}/><span>Tôi đã đọc đề xuất và đồng ý sửa đúng vùng này.</span></label>}
 {error&&<p className="assistant-error" role="alert">{error}</p>}{done&&<p className="assistant-success" role="status"><Check size={15}/> Đã áp dụng đề xuất được chọn.</p>}
 <div className="assistant-actions"><button type="button" disabled={busy||blocked||plan.action==='INSERT'} onClick={()=>void apply('replace')}><PenLine size={14}/>{busy?'Đang kiểm tra…':'Thay thế vùng chọn'}</button><button type="button" disabled={busy||blocked||Boolean(plan.structure)} onClick={()=>void apply('insert')}><ArrowDownToLine size={14}/>Chèn bên dưới</button><button type="button" disabled={busy} onClick={()=>void navigator.clipboard.writeText(text).catch(()=>setError('Trình duyệt chưa cho phép sao chép. Hãy chọn văn bản để sao chép.'))}><Clipboard size={14}/>Sao chép đề xuất</button><button type="button" disabled={busy} onClick={onReject}><X size={14}/>Bỏ đề xuất</button></div>
 {!canEdit&&<p className="assistant-note">Quyền hiện tại cho phép đọc; chỉnh sửa cần quyền Editor hoặc Owner.</p>}
 </section>;
}

export function AssistantPanel({readOnlyTabs=false,userId,documentId,branchId,online,canEdit,getContext,onNavigateCitation,onApply,onUndo,onRedo,canUndo,canRedo,onClose,initialRequest,initialTask,requestKey}:AssistantPanelProps){
 const key=`${userId}:${documentId}:${branchId}`,[status,setStatus]=useState<AssistantStatus|null>(null),[messages,setMessages]=useState<Message[]>([]),[conversationId,setConversationId]=useState<string>(),[request,setRequest]=useState(initialRequest??''),[task,setTask]=useState<AssistantTask|undefined>(initialTask),[provider,setProvider]=useState<'local'|'configured'>('local'),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[progress,setProgress]=useState(''),[delta,setDelta]=useState(''),[copied,setCopied]=useState<string>(),[rejected,setRejected]=useState<Set<string>>(new Set()),[historyBusy,setHistoryBusy]=useState(false);
 const [threads,setThreads]=useState(new Map<string,Message[]>());
 const controller=useRef<AbortController|null>(null),generation=useRef(0),messagesEnd=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),loaded=useRef(false),lastRequest=useRef<{request:string;task?:AssistantTask}|null>(null),scopeKey=useRef(key);
 useEffect(()=>{let active=true;loaded.current=false;scopeKey.current=key;generation.current++;controller.current?.abort();setMessages([]);setThreads(new Map());setConversationId(undefined);setStatus(null);setError('');setConsent(false);setProvider('local');setRejected(new Set());setBusy(false);
  const history=histories.get(key);if(history&&history.expiresAt>Date.now()){setThreads(history.threads);setMessages(history.messages.map(message=>message.response||message.error||message.cancelled?message:{...message,cancelled:true}));setConversationId(history.conversationId);}else histories.delete(key);
  if(online)void api<AssistantStatus>(`/documents/${documentId}/branches/${branchId}/assistant/status`).then(value=>{if(!active)return;setStatus(value);if(value.available&&(!value.provider.remote||value.provider.model==='qwen3:4b-instruct'))setProvider('configured');loaded.current=true;}).catch(failure=>{if(active){histories.delete(key);setError(errorMessage(failure));}});
  return()=>{active=false;generation.current++;controller.current?.abort();};
 },[key,documentId,branchId,online]);
 useEffect(()=>{if(!loaded.current||scopeKey.current!==key)return;histories.delete(key);histories.set(key,{threads,messages:messages.slice(-30),conversationId,expiresAt:Date.now()+15*60_000});while(histories.size>12)histories.delete(histories.keys().next().value!);},[key,messages,conversationId,threads]);
 useEffect(()=>{if(!online){generation.current++;controller.current?.abort();setBusy(false);setConsent(false);setProgress('');setDelta('');}},[online]);
 useEffect(()=>{if(initialRequest!==undefined)setRequest(initialRequest);if(initialTask){setTask(initialTask);setConsent(false);}},[initialRequest,initialTask,requestKey]);
 useEffect(()=>{const scroller=messagesEnd.current?.parentElement;if(!scroller)return;const response=!busy?scroller.querySelector<HTMLElement>('.assistant-turn:last-child .assistant-response'):null;const top=response?response.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop-8:scroller.scrollHeight;scroller.scrollTo({top,behavior:'smooth'});},[messages.length,busy]);
 const remote=provider==='configured'&&Boolean(status?.provider.remote),canSend=online&&!busy&&request.trim().length>0&&(!remote||consent),maximum=status?.limits.requestCharacters??4000;
 function resolveRequest(text:string,explicit?:AssistantTask){
  const previous=messages.at(-1);
  const response=previous?.response;
  const followup=conversationId&&response?.conversationId===conversationId&&response.mode!=='unavailable'&&response.tasks[0]==='GENERAL_QUESTION'&&isStandaloneAssistantFollowup(text,previous?.request);
  const lookup=/\blà gì[?! .]*$/iu.test(text.trim())&&!/^(?:bạn|trợ lý|converge ai) (?:tên |có tên )?là gì/iu.test(text.trim())&&!/kiến thức chung|không dùng tài liệu/iu.test(text);
  const task=explicit??(followup?'GENERAL_QUESTION':lookup?'QUESTION_ANSWERING':undefined);
  const tasks=routeTasks(text,task);
  const general=tasks.length===1&&tasks[0]==='GENERAL_QUESTION';
  return {task:task??(general?'GENERAL_QUESTION':undefined),general,editing:tasks.some(t=>editTasks.has(t)),broadRead:isBroadReadTask(tasks)};
 }
 function choose(prompt:typeof prompts[number]){setRequest(prompt.request);setTask(prompt.task);setConsent(false);setError('');input.current?.focus();}
 async function send(value:{request:string;task?:AssistantTask}={request,task}){
  if(!online||busy||!value.request.trim()||remote&&!consent)return;const run=++generation.current,control=new AbortController();controller.current?.abort();controller.current=control;setBusy(true);setError('');setProgress('Đang kiểm tra quyền truy cập…');setDelta('');lastRequest.current=value;const id=crypto.randomUUID();setMessages(current=>[...current.slice(-29),{id,request:value.request.trim(),task:value.task}]);setRequest('');setTask(undefined);
  try{
   const {task:routedTask,general,editing,broadRead}=resolveRequest(value.request,value.task);
   const effectiveScope=general?'related':editing?'selection':'document';
   const context=await getContext(general?'general':editing?'selection':broadRead?'read-document':'document');
   if(run!==generation.current)return;
   if(editing&&!context.selection?.text.trim())throw new Error('Hãy bôi đen đoạn cần chỉnh sửa trong tài liệu rồi gửi lại yêu cầu.');
   setProgress(remote?'Đang gửi phạm vi đã cho phép tới model…':'Đang phân tích nội dung được phép truy cập…');const result=await requestAssistant(documentId,branchId,{request:value.request.trim(),expectedRevision:context.revision,scope:effectiveScope,task:routedTask,selection:editing?context.selection:undefined,...broadRead&&!context.selection?{readSavedSnapshot:true}: {},conversationId,provider,consent:remote&&consent},{signal:control.signal,onUpdate:update=>{if(run!==generation.current)return;if(update.kind==='delta')setDelta(current=>(current+update.text).slice(-24000));else{if(update.kind==='reset')setDelta('');setProgress(update.text);}}});if(run!==generation.current)return;if(result.documentId!==documentId||result.branchId!==branchId)throw new Error('Phản hồi không khớp tài liệu hoặc nhánh đang mở.');setMessages(current=>current.map(message=>message.id===id?{...message,task:routedTask,response:context.savedSnapshot?{...result,warnings:[...result.warnings,'AI đang dùng bản đã lưu trên máy chủ; có thể chưa gồm thay đổi đang đồng bộ.']}:result}:message));setConversationId(result.conversationId);
  }catch(failure){if(run!==generation.current)return;const cancelled=control.signal.aborted;setMessages(current=>current.map(message=>message.id===id?{...message,...cancelled?{cancelled:true}:{error:errorMessage(failure)}}:message));if(!cancelled&&failure instanceof ApiError&&[401,403,404].includes(failure.status)){histories.delete(key);setMessages(current=>current.filter(message=>message.id===id));}}
  finally{if(run===generation.current){setBusy(false);setConsent(false);setProgress('');setDelta('');}}
 }
 function stop(){controller.current?.abort();setProgress('Đang dừng yêu cầu…');}
 function openConversation(id?:string){
  if(busy)return;
  const archive=new Map(visibleThreads);
  while(archive.size>30)archive.delete(archive.keys().next().value!);
  setThreads(archive);
  generation.current++;
  controller.current?.abort();
  setMessages(id?archive.get(id)??[]:[]);
  setConversationId(id);
  setError('');
  setRequest('');
  setTask(undefined);
  setConsent(false);
  setDelta('');
  setProgress('');
  lastRequest.current=null;
 }
 const visibleThreads=new Map(threads);
 if(conversationId&&messages.length){
  visibleThreads.delete(conversationId);
  visibleThreads.set(conversationId,messages);
 }
 const threadList=[...visibleThreads].reverse().map(([id,items])=>({id,title:items[0]!.request,count:items.length}));
 async function copy(text:string,id:string){try{await navigator.clipboard.writeText(text);setCopied(id);setTimeout(()=>setCopied(undefined),2000);}catch{setError('Trình duyệt chưa cho phép sao chép. Bạn có thể chọn nội dung phản hồi để sao chép.');}}
 async function navigate(citation:AssistantCitation){setError('');try{await onNavigateCitation(citation);}catch(failure){setError(errorMessage(failure));}}
 async function historyAction(action:(()=>Promise<void>)|undefined){if(!action)return;setHistoryBusy(true);setError('');try{await action();}catch(failure){setError(errorMessage(failure));}finally{setHistoryBusy(false);}}
 function submit(event:FormEvent){event.preventDefault();if(canSend)void send();}
 return <aside className="converge-assistant" aria-label="Trợ lý Converge AI"><header className="assistant-heading"><div className="assistant-brand-icon"><Sparkles size={20}/></div><div><h2>Converge AI</h2><p>Đọc, viết và kiểm tra cùng bạn</p></div><button type="button" className="assistant-icon" title="Cuộc trò chuyện mới" aria-label="Cuộc trò chuyện AI mới" disabled={busy} onClick={()=>openConversation()}><Plus size={18}/></button><button type="button" className="assistant-icon" aria-label="Đóng trợ lý AI" onClick={()=>{controller.current?.abort();onClose();}}><X size={18}/></button></header>
 <AssistantSavedHistory key={key} documentId={documentId} branchId={branchId} online={online} busy={busy}
  threads={threadList} selected={conversationId} onSelect={openConversation}
  onRestore={rows=>{
   const saved=new Map<string,Message[]>();
   for(const row of rows){
    const {request,response}=row.payload;
    if(!response.conversationId||response.documentId!==documentId||response.branchId!==branchId)continue;
    const items=saved.get(response.conversationId)??[];
    items.push({id:row.id,request,response});
    saved.set(response.conversationId,items);
   }
   setThreads(current=>new Map([...saved,...current]));
   const latest=[...saved].at(-1);
   if(latest&&!messages.length&&!conversationId&&!busy&&(!histories.has(key)||!histories.get(key)?.messages.length)){
    setConversationId(latest[0]);
    setMessages(latest[1]);
   }
  }}
  onClear={()=>{histories.delete(key);setThreads(new Map());setMessages([]);setConversationId(undefined);}}/>
 <details className="assistant-context-settings"><summary aria-label="Cài đặt AI" title="Cài đặt AI"><Settings2 size={18}/></summary><div className="assistant-settings-body">
 <div className="assistant-settings-title">Cài đặt AI</div>
 {status&&<details className="assistant-provider"><summary><span className={`assistant-status-dot ${status.available?'ready':''}`}/>{provider==='local'?'Trích xuất và kiểm tra cục bộ':status.provider.model??status.provider.name}</summary><p>{status.message}</p><label className="assistant-field">Cách xử lý<select aria-label="Provider trợ lý AI" value={provider} disabled={busy} onChange={event=>{setProvider(event.target.value as 'local'|'configured');setConsent(false);}}><option value="local">Cục bộ — trích xuất và kiểm tra quy tắc</option><option value="configured" disabled={!status.available}>Model được máy chủ cấu hình{status.provider.remote?' · dịch vụ ngoài':''}</option></select></label>{!status.available&&<p>Tác vụ sinh văn bản cần một model được cấu hình và khả dụng. Chức năng cục bộ vẫn có thể tìm các đoạn căn cứ và cảnh báo xác định.</p>}</details>}
 </div></details>
 {readOnlyTabs&&<p className="assistant-note" role="status">AI đọc nội dung các tab trong nhánh hiện tại. Chỉnh sửa trực tiếp chỉ hỗ trợ tài liệu một tab.</p>}
 {error&&<p className="assistant-error" role="alert">{error}</p>}
 {!online&&<p className="assistant-note assistant-availability" role="status">Bạn đang ngoại tuyến. AI tạm dừng.</p>}{online&&status&&!status.available&&<p className="assistant-note assistant-availability" role="status">Đang dùng bản đã lưu của tài liệu này để tóm tắt và tra cứu. Mô hình tạo sinh chưa kết nối.</p>}
 <div id="assistant-content" className="assistant-content" role="region" aria-label="Hội thoại AI">
 {!messages.length&&<div className="assistant-empty"><div><Sparkles size={27}/></div><h3>Tôi có thể giúp gì cho bạn?</h3><p>Hỏi về nội dung tài liệu đang mở.</p><div className="assistant-prompt-grid">{prompts.filter(prompt=>!readOnlyTabs||!editTasks.has(prompt.task)).map(prompt=><button type="button" key={prompt.title} onClick={()=>choose(prompt)} disabled={busy}><span>{prompt.title}</span><ArrowUpRight size={13}/></button>)}</div></div>}
 <div className="assistant-conversation" aria-label="Lịch sử hội thoại AI">{messages.map(message=><article className="assistant-turn" key={message.id}><div className="assistant-user-message"><span>Bạn</span><p>{message.request}</p></div>{message.error?<div className="assistant-error" role="alert"><p>{message.error}</p>{!busy&&lastRequest.current&&<button type="button" onClick={()=>void send({request:message.request,task:message.task})} disabled={!online||remote&&!consent}><RefreshCw size={13}/>Thử lại yêu cầu</button>}</div>:message.cancelled?<p className="assistant-note">Đã dừng yêu cầu. Chưa có kết quả được áp dụng.</p>:message.response?<div className="assistant-response"><div className="assistant-response-heading"><Sparkles size={14}/><strong>{message.response.tasks.includes('GENERAL_QUESTION')&&message.response.mode!=='unavailable'?'Converge AI':message.response.mode==='provider'?'Converge AI':message.response.mode==='unavailable'?'AI chưa thể trả lời':'Trích xuất từ tài liệu'}</strong></div>{message.response.provenance==='controlled-draft'&&<p className="assistant-note" role="note">Bản nháp có kiểm soát — cần đối chiếu trước khi dùng.</p>}<AssistantMarkdown text={message.response.answer}/>{message.response.warnings.filter(warning=>warning.startsWith('AI đang dùng bản đã lưu')||warning.startsWith('Tài liệu đã thay đổi trong lúc AI')).map(warning=><p className="assistant-note" role="status" key={warning}>{warning}</p>)}{message.response.usage.contextCoverage&&!message.response.usage.contextCoverage.selectedScopeComplete&&<p className="assistant-note">Đã dùng {message.response.usage.contextCoverage.selectedRegions}/{message.response.usage.contextCoverage.eligibleRegions} vùng trong phạm vi; chưa rà soát toàn bộ nội dung.</p>}{message.response.sourceWarnings?.length? <section className="assistant-source-warnings" aria-label="Nội dung đầu vào cần rà soát"><strong>Trích để cảnh báo — chưa xác minh nguồn</strong>{message.response.sourceWarnings.map((item,i)=><div key={i}><blockquote>{item.source.quote}</blockquote><p>AI đề nghị rà soát: {item.explanation}</p><button type="button" onClick={()=>void navigate(item.source)}>Xem vùng được trích</button></div>)}</section>:null}{message.response.grounding?.length?<details className="assistant-grounding"><summary>Đối chiếu phát biểu và bằng chứng</summary>{message.response.grounding.map((item,i)=><p key={i}><strong>{item.status==='LITERAL'?'Khớp nguyên văn hoặc dữ kiện đã phân tích':item.status==='MODEL_SUPPORTED'?'Model kiểm chứng dự đoán có căn cứ':'Chưa đủ kiểm chứng ý nghĩa'}</strong>: {item.claim}</p>)}</details>:null}{message.response.citations.length>0&&<section className="assistant-sources" aria-label="Nguồn căn cứ"><h4><BookOpen size={13}/>Vùng căn cứ</h4>{message.response.citations.map((citation,index)=><button type="button" key={`${citation.regionId}-${index}`} onClick={()=>void navigate(citation)}><span>{String.fromCharCode(65+index)}</span><div><strong>{citation.headingPath.join(' › ')||`Đoạn ${citation.blockIndex+1}`}</strong><q>{citation.quote}</q></div><ArrowUpRight size={14}/></button>)}</section>}{message.response.findings.length>0&&<section className="assistant-findings" aria-label="Phát hiện trong tài liệu">{message.response.findings.map(finding=><article className={`assistant-finding ${finding.severity}`} key={finding.id}><strong>{finding.status==='objective'?'Kiểm tra xác định':'Cần xác minh'}</strong><p>{finding.explanation}</p>{finding.evidence.map((quote,index)=><blockquote key={index}>{quote}</blockquote>)}<p className="assistant-note">{finding.suggestion}</p></article>)}</section>}{message.response.warnings.length>0&&<details className="assistant-warnings"><summary>Lưu ý khi sử dụng kết quả</summary>{message.response.warnings.map((warning,index)=><p key={index}>{warning}</p>)}</details>}{message.response.previewText&&<section className="assistant-edit" aria-label="Bản nháp chỉ xem trước"><strong>Bản nháp chỉ xem trước</strong><p className="assistant-answer">{message.response.previewText}</p><button type="button" onClick={()=>void copy(message.response!.previewText!,message.id+'-preview')}><Clipboard size={13}/>Sao chép bản nháp</button><p className="assistant-note">Cấu trúc này cần chỉnh thủ công; chưa có phương án được cấp quyền áp dụng.</p></section>}<AssistantFeedback documentId={documentId} branchId={branchId} responseId={message.response.id}/>{message.response.editPlan&&!rejected.has(message.response.editPlan.id)&&<EditPreview key={message.response.editPlan.id} plan={message.response.editPlan} online={online} canEdit={canEdit&&Boolean(status?.editable)} onApply={onApply} onReject={()=>setRejected(current=>new Set([...current,message.response!.editPlan!.id]))}/>}
 <div className="assistant-result-actions"><button type="button" disabled={busy||!online||remote&&!consent} onClick={()=>void send({request:message.request,task:message.response!.tasks.length===1?message.response!.tasks[0]:undefined})}><RefreshCw size={13}/>Sinh lại</button><button type="button" onClick={()=>void copy(message.response!.answer,message.id)}>{copied===message.id?<Check size={13}/>:<Clipboard size={13}/>} {copied===message.id?'Đã sao chép':'Sao chép'}</button><details><summary>Thông tin phản hồi</summary><p>{message.response.usage.contextRegions} vùng · {message.response.usage.contextCharacters.toLocaleString('vi-VN')} ký tự ngữ cảnh · {Math.round(message.response.usage.totalMs)} ms</p><p>{message.response.usage.cacheHit?'Index đúng phiên bản từ cache':'Index theo phiên bản tài liệu'} · {message.response.tasks.includes('GENERAL_QUESTION')?'Hỏi đáp chung':scopeLabels[message.response.scope]}</p>{message.response.usage.inputTokens!==null&&<p>Token vào/ra: {message.response.usage.inputTokens}/{message.response.usage.outputTokens??'chưa biết'}</p>}{message.response.usage.timeToFirstTokenMs!==null&&<p>Token đầu: {Math.round(message.response.usage.timeToFirstTokenMs)} ms</p>}<p>{message.response.tasks.includes('GENERAL_QUESTION')&&message.response.mode!=='unavailable'?'Converge AI':message.response.mode==='provider'?'Nội dung do model sinh, cần người dùng kiểm chứng.':'Kết quả dùng trích xuất/quy tắc; không phải sinh văn bản bằng LLM.'}</p></details></div></div>:busy&&messages.at(-1)?.id===message.id?<div className="assistant-working" role="status"><LoaderCircle size={16} className="spin"/>{progress||'Đang xử lý…'}{delta&&<p className="assistant-answer">{delta}</p>}</div>:null}</article>)}</div><div ref={messagesEnd}/></div>
 {(canUndo||canRedo)&&<div className="assistant-history-actions"><button type="button" disabled={!canUndo||historyBusy||busy||!online||!canEdit} onClick={()=>void historyAction(onUndo)}><Undo2 size={14}/>Hoàn tác AI</button><button type="button" disabled={!canRedo||historyBusy||busy||!online||!canEdit} onClick={()=>void historyAction(onRedo)}><Redo2 size={14}/>Làm lại AI</button></div>}
 <form className="assistant-composer" onSubmit={submit}>{remote&&<label className="assistant-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={event=>setConsent(event.target.checked)}/><span>{resolveRequest(request,task).general?<>Tôi đồng ý gửi yêu cầu và lịch sử hỏi đáp chung liên quan tới {status?.provider.model==='qwen3:4b-instruct'?'máy chạy Ollama của Converge':status?.provider.name}; không gửi nội dung tài liệu.</>:<>Tôi đồng ý gửi yêu cầu và tối đa 12.000 ký tự từ tài liệu đang mở tới {status?.provider.model==='qwen3:4b-instruct'?'máy chạy Ollama của Converge':status?.provider.name} cho lần này, gồm lịch sử cùng phạm vi nếu có. Khi chỉnh sửa, máy chủ chỉ dùng vùng chọn.</>}</span></label>}<label className="assistant-input-label" htmlFor="assistant-request">Yêu cầu dành cho AI</label><textarea ref={input} id="assistant-request" aria-label="Yêu cầu dành cho AI" value={request} maxLength={maximum} disabled={busy} onChange={event=>{setRequest(event.target.value);setTask(undefined);setConsent(false);}} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing&&event.keyCode!==229){event.preventDefault();if(canSend)void send();}}} placeholder="Nhắn cho Converge AI…"/><div className="assistant-composer-footer"><span><ShieldCheck size={12}/>Bạn quyết định mọi chỉnh sửa</span>{busy?<button type="button" className="assistant-stop" onClick={stop}><Square size={13}/>Dừng</button>:<button type="submit" className="assistant-send" disabled={!canSend} aria-label="Gửi yêu cầu AI"><SendHorizontal size={15}/><span>Gửi</span></button>}</div></form>
 </aside>;
}
