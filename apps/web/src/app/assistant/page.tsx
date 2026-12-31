"use client";
import Link from 'next/link';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Globe,LockKeyhole,BookOpen,Sparkles,Plus,MessageSquare,Trash2,SendHorizontal,FileText,ArrowUpRight,LoaderCircle,History,Search,PanelLeftClose,PanelLeftOpen} from 'lucide-react';
import {Shell} from '@/components/shell';
import {Loading,Notice} from '@/components/ui';
import {useMediaQuery} from '@/lib/use-media-query';
import {useAuth} from '@/lib/use-auth';
import {api,errorMessage,formatDate} from '@/lib/api';
import {queryConversation,type Summary,type Conversation,workspaceApi,workspaceRequest,startWorkspaceRequest,clearWorkspaceRequest} from '@/lib/workspace-ai-request';
import {AssistantMarkdown} from '@/components/assistant/assistant-markdown';
import {LearningFeedback} from '@/components/assistant/learning-feedback';
import '@/components/assistant/learning.css';
import '@/components/assistant/assistant.css';
import './workspace-assistant.css';
import {MemoryPanel} from './memory-panel';
type Status={available:boolean;remote:boolean;model:string|null;retentionDays:number};
const root='/workspace-assistant';
export default function WorkspaceAssistantPage(){
 const {user,loading,error:authError}=useAuth(true);
 if(loading)return <Loading/>;
 if(!user)return authError?<main className="standalone-error"><Notice>{authError}</Notice><Link className="button secondary" href="/login">Đăng nhập</Link></main>:<Loading/>;
 return <Shell user={user} documentTitle="Converge AI">{process.env.NODE_ENV!=='production'&&process.env.NEXT_PUBLIC_CONVERGE_KNOWLEDGE_RESEARCH==='1'&&<Link className="button secondary" href="/assistant/evidence-research">Kiểm chứng bằng chứng — thử nghiệm</Link>}<WorkspaceChat key={user.id} userId={user.id}/></Shell>;
}
function WorkspaceChat({userId}:{userId:string}){
 const narrow=useMediaQuery('(max-width: 1000px)');
 const [historyOverride,setHistoryOpen]=useState<boolean|null>(null);
 const historyOpen=historyOverride??!narrow;
 const [job,setJob]=useState(()=>workspaceRequest(userId));
 const [memoryOpen,setMemoryOpen]=useState(false),[temporary,setTemporary]=useState(false);
 const [list,setList]=useState<Summary[]>([]),[chat,setChat]=useState<Conversation|null>(null),[request,setRequest]=useState(''),[status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[consent,setConsent]=useState(false),[research,setResearch]=useState(false),[pending,setPending]=useState(''),[deleteId,setDeleteId]=useState<string|null>(null),[reviewedExample,setReviewedExample]=useState<{question:string;answer:string|null;match?:'exact'|'polite-variant'|null}|null>(null);
 const bottom=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),alive=useRef(true),controller=useRef<AbortController|null>(null);
 const refresh=async()=>{const result=await workspaceApi<{conversations:Summary[]}>(userId,root+'/conversations');if(alive.current)setList(result.conversations);};
 useEffect(()=>{alive.current=true;const c=new AbortController();Promise.all([workspaceApi<{conversations:Summary[]}>(userId,root+'/conversations',{signal:c.signal}),workspaceApi<Status>(userId,root+'/status',{signal:c.signal})]).then(([history,provider])=>{if(!alive.current)return;setList(history.conversations);setStatus(provider);}).catch(e=>{if(alive.current&&!c.signal.aborted)setError(errorMessage(e));}).finally(()=>{if(alive.current)setLoading(false);});return()=>{alive.current=false;c.abort();if(controller.current!==workspaceRequest(userId)?.controller)controller.current?.abort();};},[]);
 const [draft,setDraft]=useState('');
 const follow=useRef(true);
 useEffect(()=>{
  if(!job)return;
  let mounted=true;
  const update=()=>{
   const state=job.state;
   setBusy(true);
   setPending(state.question);
   setDraft(state.draft);
   controller.current=job.controller;
   if(!state.finished)return;
   const finish=async()=>{
    try{
     if(state.conversationId){
      const data=state.conversation?{conversation:state.conversation}:await workspaceApi<{conversation:Conversation}>(userId,root+'/conversations/'+state.conversationId);
      if(!mounted)return;
      setChat(data.conversation);
      setConsent(false);
      setResearch(false);
      await refresh();
     }else{
      setRequest(state.question);
      setError(state.error??'');
     }
    }catch(e){if(mounted)setError(errorMessage(e));}
    finally{
     if(mounted){
      clearWorkspaceRequest(userId);
      setJob(undefined);
      controller.current=null;
      setPending('');
      setDraft('');
      setBusy(false);
      input.current?.focus();
     }
    }
   };
   void finish();
  };
  job.listeners.add(update);
  update();
  return()=>{mounted=false;job.listeners.delete(update);if(controller.current===job.controller)controller.current=null;};
 },[job,userId]);
 useEffect(()=>{follow.current=true;},[chat?.id,pending]);
 useEffect(()=>{if(follow.current)bottom.current?.scrollIntoView({block:'end'});},[chat?.turns.length,pending,draft]);
 function newChat(isTemporary?:boolean){
  if(busy)return;
  if(narrow)setHistoryOpen(false);
  setTemporary(isTemporary??false);
  setChat(null);
  setReviewedExample(null);
  setError('');
  setConsent(false);
  if(isTemporary===undefined){
   setRequest('');
   setResearch(false);
  }
  input.current?.focus();
 }
 async function openChat(id:string){if(busy)return;if(narrow)setHistoryOpen(false);setTemporary(false);setBusy(true);setError('');try{const data=await workspaceApi<{conversation:Conversation}>(userId,root+'/conversations/'+id);if(alive.current){setChat(data.conversation);setReviewedExample(null);setConsent(false);setRequest('');}}catch(e){if(alive.current)setError(errorMessage(e));}finally{if(alive.current)setBusy(false);}}
 async function remove(){if(!deleteId||busy)return;setBusy(true);setError('');try{await workspaceApi(userId,root+'/conversations/'+deleteId,{method:'DELETE'});if(!alive.current)return;if(chat?.id===deleteId)setChat(null);setDeleteId(null);setReviewedExample(null);await refresh();}catch(e){if(alive.current)setError(errorMessage(e));}finally{if(alive.current)setBusy(false);}}
 async function previewReviewedAnswer(){const question=request.trim();if(busy||question.length<3||question.length>600)return;setBusy(true);setError('');setReviewedExample(null);const c=new AbortController();controller.current=c;try{const r=await api<{answer:string|null;match?:'exact'|'polite-variant'|null}>('/assistant-learning/reuse-preview',{method:'POST',signal:c.signal,body:JSON.stringify({request:question,allowVariant:true})});if(alive.current)setReviewedExample({question,answer:r.answer,match:r.match});}catch(e){if(alive.current&&!c.signal.aborted)setError(errorMessage(e));}finally{if(alive.current)setBusy(false);if(controller.current===c)controller.current=null;}}
 async function send(text=request){const value=text.trim();if(!value||busy)return;setBusy(true);setError('');setPending(value);setReviewedExample(null);setRequest('');
  if(!temporary){
   try{setJob(startWorkspaceRequest(userId,value,{request:value,conversationId:chat?.id,consent,research}));}
   catch(e){setError(errorMessage(e));setBusy(false);setPending('');setRequest(value);}
   return;
  }
  const c=new AbortController();controller.current=c;try{
  const context={temporary:true,temporaryHistory:chat?.turns.filter(t=>t.kind==='chat').slice(-4).map(({request,answer})=>({request,answer}))};
  const result=await queryConversation(userId,{request:value,...context,consent,research},c.signal,text=>setDraft(previous=>previous+text));
  if(alive.current){setChat(chat?{...result,turns:[...chat.turns,...result.turns]}:result);setDraft('');setPending('');setConsent(false);setResearch(false);}
 }catch(e){if(alive.current){setRequest(value);if(!c.signal.aborted)setError(errorMessage(e));}}
 finally{if(alive.current){setDraft('');setPending('');setBusy(false);input.current?.focus();}if(controller.current===c)controller.current=null;}}
 const submit=(e:FormEvent)=>{e.preventDefault();void send();};
 return <main className="workspace-ai" aria-label="Converge AI trang chủ">
  {memoryOpen&&<MemoryPanel userId={userId} close={()=>setMemoryOpen(false)} openSource={id=>{setMemoryOpen(false);setTemporary(false);void openChat(id);}}/>}
  <div className="workspace-ai-frame">
   {historyOpen&&narrow&&<button type="button" aria-label="Đóng lịch sử" className="workspace-ai-shade" onClick={()=>setHistoryOpen(false)}/>}
   {historyOpen&&<aside className="workspace-ai-history" aria-label="Lịch sử trò chuyện">
    <div className="workspace-ai-history-head"><h2><History size={17}/>Lịch sử trò chuyện</h2><button type="button" className="icon-button" title="Ẩn lịch sử" aria-label="Ẩn lịch sử" onClick={()=>setHistoryOpen(false)}><PanelLeftClose size={18}/></button></div>
    <button className="button primary workspace-ai-new" disabled={busy} onClick={()=>newChat()}><Plus size={17}/>Cuộc trò chuyện mới</button>
    <button className="button secondary" disabled={busy} onClick={()=>setMemoryOpen(true)}>Quản lý bộ nhớ</button>
    <div className="workspace-ai-history-list">{loading?<p>Đang tải lịch sử…</p>:list.length===0?<p>Chưa có cuộc trò chuyện.</p>:list.map(item=><div className={'workspace-ai-history-row'+(chat?.id===item.id?' active':'')} key={item.id}><button type="button" className="workspace-ai-history-open" disabled={busy} onClick={()=>void openChat(item.id)} aria-current={chat?.id===item.id?'true':undefined}><MessageSquare size={16}/><span><strong>{item.title}</strong><small>{formatDate(item.updatedAt)}</small></span></button><button type="button" className="icon-button workspace-ai-delete" disabled={busy} aria-label={'Xóa cuộc trò chuyện '+item.title} title="Xóa cuộc trò chuyện" onClick={()=>setDeleteId(item.id)}><Trash2 size={15}/></button></div>)}</div>
    <Link className="button secondary" href="/lab/learning">Trung tâm học tập AI</Link><p className="workspace-ai-privacy">Lịch sử riêng tư theo tài khoản, lưu 7 ngày kể từ lần trò chuyện cuối, tối đa 50 cuộc. Không dùng để huấn luyện AI.</p>
   </aside>}
   <section className="workspace-ai-main">
    <header className="workspace-ai-header">{!historyOpen&&<button type="button" className="icon-button" aria-label="Hiện lịch sử" title="Hiện lịch sử" onClick={()=>setHistoryOpen(true)}>{narrow?<History size={20}/>:<PanelLeftOpen size={20}/>}</button>}<span className="workspace-ai-mark"><Sparkles size={21}/></span><div><h1>Converge AI</h1><p>{temporary?'Trò chuyện tạm thời':research?'Tìm nghiên cứu qua Crossref':'Hỏi đáp và tìm tài liệu của bạn'}</p></div><Link className="button secondary workspace-ai-back" href="/"><FileText size={16}/>Tài liệu</Link></header>
    <div className="workspace-ai-scroll" aria-label="Hội thoại AI" onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<90;}}>
     {error&&<div role="alert" className="assistant-error">{error}</div>}
     {!chat?.turns.length&&!pending&&<div className="workspace-ai-welcome"><span className="workspace-ai-mark big"><Sparkles size={28}/></span><h2>Hôm nay bạn cần hỗ trợ gì?</h2><p>Bạn có thể hỏi về một chủ đề hoặc tìm tài liệu trong tài khoản.</p><div className="workspace-ai-suggestions">{[{icon:Search,title:'Tìm tài liệu',request:'Tìm tài liệu về CRDT'},{icon:History,title:'Tài liệu gần đây',request:'Tài liệu gần đây'},{icon:Sparkles,title:'Hỏi kiến thức chung',request:'Giải thích CRDT một cách dễ hiểu'},{icon:FileText,title:'Hỗ trợ viết báo cáo',request:'Gợi ý dàn ý báo cáo khóa luận'}].map(({icon:Icon,title,request:prompt})=><button type="button" key={title} disabled={busy} onClick={()=>{setRequest(prompt);input.current?.focus();}}><Icon size={19}/><span>{title}</span><ArrowUpRight size={15}/></button>)}</div></div>}
     {chat?.turns.map(turn=><article className="workspace-ai-turn" key={turn.id}><div className="workspace-ai-user">{turn.request}</div><div className="workspace-ai-response"><div className="assistant-response-heading"><Sparkles size={16}/><strong>Converge AI</strong></div>{turn.provenance==='controlled-draft'&&<p className="assistant-note" role="note">Bản nháp có kiểm soát — cần đối chiếu trước khi dùng.</p>}<AssistantMarkdown text={turn.answer}/>{!!turn.warnings?.length&&<ul className="assistant-note" aria-label="Nội dung AI cần đối chiếu">{turn.warnings.map((note,i)=><li key={i}>{note}</li>)}</ul>}{turn.kind==='search'&&<div className="workspace-ai-docs">{turn.documents.map(d=><Link key={d.id} href={'/documents/'+encodeURIComponent(d.id)}><FileText size={20}/><span><strong>{d.title}</strong><small>{formatDate(d.updatedAt)}</small></span><ArrowUpRight size={16}/></Link>)}{!turn.documents.length&&<button type="button" className="button secondary" disabled={busy} onClick={()=>{setRequest(turn.request);setResearch(true);input.current?.focus();}}>Tìm nghiên cứu công khai trên Internet</button>}</div>}{turn.kind==='research'&&<div className="workspace-ai-docs">{turn.papers?.map(p=><a key={p.doi} href={'https://doi.org/'+encodeURIComponent(p.doi)} target="_blank" rel="noopener noreferrer"><FileText size={20}/><span><strong>{p.title}</strong><small>{[p.authors,p.year,p.venue].filter(Boolean).join(' · ')}</small><small>DOI: {p.doi}</small></span><ArrowUpRight size={16}/></a>)}</div>}{!temporary&&<LearningFeedback conversationId={chat.id} turnId={turn.id} kind={turn.kind}/>}</div></article>)}
     {pending&&<article className="workspace-ai-turn"><div className="workspace-ai-user">{pending}</div>{draft&&<div className="workspace-ai-response"><AssistantMarkdown text={draft}/></div>}<div className="workspace-ai-working" role="status"><LoaderCircle className="spin" size={18}/>{draft?'Đang viết tiếp · '+draft.trim().split(/\s+/u).length+' từ':'Đang xử lý yêu cầu…'}</div></article>}<div ref={bottom}/>
    </div>
    <form className="workspace-ai-composer" onSubmit={submit}>
      <div className="workspace-ai-tools">
      <label className="workspace-ai-option"><LockKeyhole size={15}/><input type="checkbox" checked={temporary} disabled={busy} onChange={e=>newChat(e.target.checked)}/> Trò chuyện tạm thời</label>
      <label className="workspace-ai-option"><Globe size={15}/><input type="checkbox" checked={research} disabled={busy} onChange={e=>setResearch(e.target.checked)}/> Crossref</label>
      {!temporary&&!research&&<button type="button" className="workspace-ai-option" title="Tra câu trả lời đã duyệt của tôi" aria-label="Tra câu trả lời đã duyệt của tôi" disabled={busy||request.trim().length<3||request.trim().length>600} onClick={()=>void previewReviewedAnswer()}><BookOpen size={15}/>Đã duyệt</button>}
      </div>
      {temporary&&<p className="workspace-ai-notice">Không lưu lịch sử hoặc dùng bộ nhớ dài hạn.</p>}
      {research&&<p className="workspace-ai-notice">Chỉ gửi từ khóa bạn nhập đến Crossref.</p>}
      {status?.remote&&<label className="workspace-ai-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy}/> Đồng ý gửi câu hỏi và các lượt trò chuyện chung gần đây đến {status.model==='qwen3:4b-instruct'?'máy chạy Ollama của Converge':'dịch vụ AI bên ngoài'} cho lần này. Không gửi nội dung tìm kiếm tài liệu.</label>}
      {reviewedExample&&<section className="learning-section" role="status"><strong>Ví dụ đã duyệt của bạn{reviewedExample.match==='polite-variant'?' · Gợi ý theo lời dẫn tương đương':''}</strong><p>{reviewedExample.question}</p><p>{reviewedExample.answer??'Chưa có ví dụ đúng câu hỏi và còn hiệu lực. Bạn có thể gửi câu hỏi cho AI như bình thường.'}</p><button type="button" className="button secondary" onClick={()=>setReviewedExample(null)}>Đóng</button></section>}
      <div className="workspace-ai-input"><textarea rows={2} ref={input} aria-label="Nhắn cho Converge AI" placeholder={research?"Nhập từ khóa nghiên cứu…":"Hỏi gì đó hoặc tìm tài liệu…"} maxLength={4000} value={request} disabled={busy} onChange={e=>setRequest(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>{busy?<button type="button" className="button secondary" onClick={()=>controller.current?.abort()} disabled={!pending}>Dừng</button>:<button type="submit" className="button primary" aria-label="Gửi câu hỏi AI" disabled={!request.trim()}><SendHorizontal size={18}/>Gửi</button>}</div>
      <p>{status?.available&&status.model==='qwen3:4b-instruct'?'Đã kết nối Ollama · Qwen3 4B. Hãy kiểm tra thông tin quan trọng.':status&&!status.available?'Chế độ cơ bản hỗ trợ tìm tài liệu, bộ nhớ và các gợi ý có sẵn. Hỏi đáp tự do cần mô hình tạo sinh.':'AI có thể sai. Hãy kiểm tra thông tin quan trọng.'}</p>
    </form>
   </section>
  </div>
  {deleteId&&<div className="workspace-ai-dialog-backdrop"><section className="workspace-ai-dialog" role="alertdialog" aria-modal="true" aria-labelledby="workspace-ai-delete-title"><h2 id="workspace-ai-delete-title">Xóa cuộc trò chuyện?</h2><p>Cuộc trò chuyện sẽ không còn trong lịch sử tài khoản.</p><div><button className="button secondary" disabled={busy} onClick={()=>setDeleteId(null)}>Hủy</button><button className="button danger" disabled={busy} onClick={()=>void remove()}>Xóa</button></div></section></div>}
 </main>;
}
