import {concurrentEditExplanation,knowledgeExample} from './knowledge-guide.js';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import * as Y from 'yjs';
import {contentToText,readContent} from '@converge/shared';
import {binary,type Database} from '../database.js';
import {currentUser,HttpError} from '../security.js';
import {chatHistory,chatIntent} from './chat-policy.js';
import {checkPreviousWordCount,proseWordTarget,MAX_PROSE_WORDS,proseTimeout} from './word-count.js';
import {ProviderVerificationFailure,type AssistantProvider} from './provider.js';
import {generateCheckedWorkspaceAnswer} from './constraint-verification.js';
import {historyRetrievalEnabled,recallExplicitConversationGoal} from './history-retrieval.js';
import {recallExplicitConstraints,requestedConstraintApplication} from './constraint-memory.js';
import {recallFactEvidence} from './fact-memory.js';
import {projectId} from './project-key.js';
import {answerMemory,answerProjectField,changeMemory,containsCredential,extractMemory,isMemorySummary,isProfileUpdate,lockMemory,memoryContext,memoryLabels,memoryQuestion,memoryReply,memoryState,projectContext,saveMemory,sensitiveMessage,summarizeMemory,summarizeProjects} from './user-memory.js';
import {planIndependentTasks,executeIndependentTasks,planSequentialTasks,executeSequentialTasks} from './independent-tasks.js';
type Paper={doi:string;title:string;authors:string;year:number|null;venue:string};
type Turn={id:string;request:string;answer:string;memoryRevision?:number;complete?:boolean;kind:'chat'|'search'|'research';documentIds:string[];papers?:Paper[];warnings?:string[];provenance?:'controlled-draft';at:string};
type Conversation={id:string;title:string;turns:Turn[];updatedAt:string;expiresAt:string};
type Doc={id:string;title:string;updatedAt:string;canCopy:boolean};
const route='/api/workspace-assistant',limit=200;
const fold=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/[^a-z0-9]+/gu,' ').trim();
function localChatAnswer(request:string,modelAvailable:boolean):string|null{
 const text=fold(request);
 if(/^(?:(?:xin )?chao(?: ban| tro ly| converge ai| buoi sang| buoi chieu| buoi toi)?|hi(?: there)?|hello(?: ban)?)(?: nhe| nha| a| oi)?$/u.test(text)){
  return 'Chào bạn! Mình là Converge AI. Bạn muốn tìm tài liệu, xem thông tin đã ghi nhớ hay lập dàn ý khóa luận?';
 }
 if(/^(?:cam on(?: ban| nhe| ban nhe)?|thanks|thank you)$/u.test(text))return 'Rất vui được giúp bạn!';
 if(/^(?:ban la ai|ban ten gi|ban co the lam gi|ban lam duoc gi|converge ai la gi)$/u.test(text)){
  return 'Mình là Converge AI. Bạn có thể tìm tài liệu theo tên hoặc nội dung, xem bộ nhớ cá nhân và tra cứu nghiên cứu qua Crossref. Để hỏi về một tài liệu cụ thể, hãy mở tài liệu đó và chọn AI.';
 }
 if(/^(?:(?:hay |ban )?giai thich (?:ve )?crdt(?: mot cach de hieu| de hieu| cho toi)?|crdt (?:la gi|hoat dong nhu the nao))(?: (?:giai thich )?bang (?:mot )?vi du(?: thuc te| hai nguoi cung sua mot tai lieu)?)?$/u.test(text)){
  return 'CRDT là cấu trúc dữ liệu giúp các bản sao đạt cùng trạng thái sau khi nhận đủ các cập nhật. Ví dụ, hai người cùng sửa 10 thành 15. Nếu hệ thống gộp hai thao tác chèn chữ số 5, cả hai có thể cùng thấy 155. Khi đó bản sao đã đồng bộ nhưng kết quả sai ý định. Cần cảnh báo để người dùng kiểm tra và quyết định cách sửa.';
 }
 const example=concurrentEditExplanation(request)??knowledgeExample(request);
 if(example)return example;
 if(modelAvailable)return null;
 if(/^(?:hay )?(?:goi y|lap|tao|viet|cho toi) (?:mot )?dan y (?:bao cao )?(?:khoa luan|do an)(?: tot nghiep)?$/u.test(text)){
  return 'Bạn có thể chia báo cáo khóa luận thành 5 phần.\n\n1. **Mở đầu** – Nêu vấn đề, mục tiêu và phạm vi.\n2. **Cơ sở lý thuyết** – Trình bày công nghệ và các công trình liên quan.\n3. **Phân tích và thiết kế** – Mô tả yêu cầu, kiến trúc và dữ liệu.\n4. **Triển khai và đánh giá** – Nêu cách thực hiện, kịch bản kiểm thử và kết quả đo.\n5. **Kết luận** – Tổng kết kết quả, hạn chế và hướng phát triển.\n\nCuối báo cáo, bổ sung tài liệu tham khảo và phụ lục theo mẫu của trường.';
 }
 return null;
}
export function searchIntent(request:string):string|null{
 const text=fold(request);
 const english=/^(?:please )?(?:find|search for|list|show me|open) (?:my |the )?(?:documents|files|reports)(?: (?:about|on|containing|named) (.+))?$/u.exec(text);
 if(english)return english[1]??'';
 const match=/^(?:hay |ban |giup toi |giup minh )?(?:tim(?: kiem)?|tra cuu|liet ke|hien thi|mo|cho (?:toi|minh) xem)(?: (?:cho|giup) (?:toi|minh))? (?:cac |nhung |mot )?(?:tai lieu|tep|file|bao cao|ban thao)(?: (.*))?$/u.exec(text);
 if(match)return (match[1]??'').replace(/^(?:ve|co noi dung|chua|lien quan den|ten la|co ten|cua toi)\s*/u,'').replace(/\s+(?:cho toi|giup toi|giup minh|trong converge|cua toi)$/u,'').trim();
 if(/^(?:cac )?tai lieu (?:gan day|moi nhat|cua toi)$/u.test(text))return '';
 return null;
}
const stop=new Set(['tai','lieu','tep','file','ve','cac','nhung','mot','cua','toi','minh','cho','co','noi','dung','lien','quan','den','tim','kiem','giup','bao','cao']);
const tokens=(query:string)=>fold(query).split(' ').filter(w=>w.length>1&&!stop.has(w));
const accessSQL=`WITH RECURSIVE hidden(id) AS (
 SELECT id FROM personal_folders WHERE user_id=$1 AND trashed_at IS NOT NULL
 UNION SELECT f.id FROM personal_folders f JOIN hidden h ON f.parent_id=h.id WHERE f.user_id=$1
) SELECT d.id,d.title,d.updated_at AS "updatedAt",(m.role='owner' OR d.allow_copy) AS "canCopy"
 FROM documents d JOIN document_members m ON m.document_id=d.id
 WHERE m.user_id=$1 AND (m.access_expires_at IS NULL OR m.access_expires_at>now())
 AND m.trashed_at IS NULL AND d.shared_trashed_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM hidden h WHERE h.id=m.folder_id)`;
async function accessible(db:Database,userId:string,ids?:string[]){
 if(ids&&!ids.length)return [];
 return (await db.query<Doc>(accessSQL+(ids?' AND d.id=ANY($2::text[])':'')+' ORDER BY d.updated_at DESC LIMIT '+(limit+1),ids?[userId,ids]:[userId])).rows;
}
async function findDocuments(db:Database,userId:string,query:string){
 const rows=await accessible(db,userId),docs=rows.slice(0,limit),terms=tokens(query),q=fold(query);
 const scores:{id:string;score:number}[]=[];let skipped=0;
 for(const d of docs){
  const title=fold(d.title);
  let score=!q?1:title.includes(q)?20:terms.length&&terms.every(t=>title.includes(t))?12:0;
  if(!score&&terms.length&&d.canCopy){
   // Read only the currently authorized committed main branch, never send it to the model.
   const row=(await db.query<{state:Uint8Array}>(`SELECT b.state FROM branches b JOIN documents d ON d.id=b.document_id JOIN document_members m ON m.document_id=d.id WHERE b.is_main=true AND d.id=$1 AND m.user_id=$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) AND (m.role='owner' OR d.allow_copy) AND m.trashed_at IS NULL AND d.shared_trashed_at IS NULL`,[d.id,userId])).rows[0];
   if(row){if(row.state.byteLength>4_000_000){skipped++;continue;}const y=new Y.Doc();try{Y.applyUpdate(y,binary(row.state));const content=fold(contentToText(readContent(y)).slice(0,250000));if(content.includes(q))score=8;else if(terms.every(t=>content.includes(t)))score=4;}catch{skipped++;}finally{y.destroy();}}
  }
  if(score)scores.push({id:d.id,score});
 }
 scores.sort((a,b)=>b.score-a.score);
 return {ids:scores.slice(0,10).map(x=>x.id),total:scores.length,limited:rows.length>limit||skipped>0};
}
/** Public bibliographic metadata only. Never include private document content,
 * account metadata or conversation history in the outgoing request. */
export async function searchPublicResearch(query:string,signal:AbortSignal):Promise<Paper[]>{
 const url=new URL('https://api.crossref.org/works');url.searchParams.set('query.bibliographic',query.slice(0,300));url.searchParams.set('rows','6');url.searchParams.set('select','DOI,title,author,published,container-title');
 const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'Converge-Research/1.0'},signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),redirect:'error'});
 if(!response.ok)throw new HttpError(502,'Nguồn Crossref chưa phản hồi. Hãy thử lại sau.');
 const data=await response.json() as {message?:{items?:unknown[]}};
 if(!Array.isArray(data.message?.items))throw new HttpError(502,'Nguồn nghiên cứu trả dữ liệu không hợp lệ.');
 const text=(v:unknown)=>typeof v==='string'?v.replace(/<[^>]*>/gu,'').replace(/\s+/gu,' ').trim().slice(0,450):'';
 return data.message.items.slice(0,6).flatMap((raw):Paper[]=>{
  if(!raw||typeof raw!=='object')return [];const r=raw as Record<string,unknown>,doi=text(r.DOI),title=Array.isArray(r.title)?text(r.title[0]):'';
  if(!/^10\.\d{4,9}\/[\x21-\x7e]+$/u.test(doi)||!title)return [];
  const authors=Array.isArray(r.author)?r.author.slice(0,5).map(a=>a&&typeof a==='object'?[text(a.given),text(a.family)].filter(Boolean).join(' '):'').filter(Boolean).join(', '):'';
  const date=(r.published as {'date-parts'?:number[][]}|undefined)?.['date-parts']?.[0]?.[0];
  return [{doi,title,authors:authors.slice(0,450),year:Number.isInteger(date)&&date!>=1000&&date!<=2100?date!:null,venue:Array.isArray(r['container-title'])?text(r['container-title'][0]):''}];
 });
}
const cols='id,title,turns,updated_at AS "updatedAt",expires_at AS "expiresAt"';
async function hydrate(db:Database,userId:string,c:Conversation){
 const ids=[...new Set(c.turns.flatMap(t=>t.documentIds))],docs=await accessible(db,userId,ids),byId=new Map(docs.map(d=>[d.id,d]));
 return {...c,turns:c.turns.map(({documentIds,...t})=>({...t,documents:documentIds.flatMap(id=>{const d=byId.get(id);return d?[{id:d.id,title:d.title,updatedAt:d.updatedAt}]:[]})}))};
}
const querySchema=z.object({request:z.string().trim().min(1).max(4000),conversationId:z.uuid().optional(),consent:z.boolean().default(false),research:z.boolean().default(false),
 temporary:z.boolean().default(false),temporaryHistory:z.array(z.object({request:z.string().max(4000),answer:z.string().max(20000)}).strict()).max(4).optional()
}).strict().refine(body=>body.temporary?!body.conversationId:!body.temporaryHistory);
const idSchema=z.object({id:z.uuid()});
export function registerWorkspaceAssistant(app:FastifyInstance,db:Database,provider?:AssistantProvider){
 const active=new Set<string>();
 // The session is authoritative. A tab bound to a previous account must
 // never read or mutate the account that replaced its session cookie.
 const workspaceUser=async(request:FastifyRequest)=>{
  const user=await currentUser(db,request);
  const expected=request.headers['x-converge-account'];
  if(expected!==undefined&&expected!==user.id)throw new HttpError(409,'Tài khoản đã thay đổi. Hãy tải lại trang.');
  return user;
 };
 app.get(route+'/memory',async(request,reply)=>{
  const user=await workspaceUser(request);
  reply.header('Cache-Control','private, no-store');
  return memoryState(db,user.id);
 });
 app.post(route+'/memory',async request=>{
  const user=await workspaceUser(request);
  if(active.has(user.id))throw new HttpError(409,'Đợi yêu cầu đang xử lý kết thúc trước khi đổi bộ nhớ.');
  return changeMemory(db,user.id,request.body);
 });
 const cleanup=setInterval(()=>{void db.query('DELETE FROM workspace_assistant_conversations WHERE expires_at<=now()').catch(()=>{});},60000);cleanup.unref();
 app.addHook('onClose',async()=>{clearInterval(cleanup);});
 const get=async(userId:string,id:string)=>(await db.query<Conversation>('SELECT '+cols+' FROM workspace_assistant_conversations WHERE user_id=$1 AND id=$2 AND expires_at>now()',[userId,id])).rows[0];
 app.get(route+'/status',async request=>{await workspaceUser(request);return {available:provider?.available?.()??Boolean(provider),remote:Boolean(provider?.remote&&provider.available?.()!==false),model:provider?.config.model??null,retentionDays:7};});
 app.get(route+'/conversations',async request=>{const user=await workspaceUser(request);return {conversations:(await db.query('SELECT id,title,updated_at AS "updatedAt",expires_at AS "expiresAt" FROM workspace_assistant_conversations WHERE user_id=$1 AND expires_at>now() ORDER BY updated_at DESC LIMIT 50',[user.id])).rows};});
 app.get(route+'/conversations/:id',async request=>{const user=await workspaceUser(request),{id}=idSchema.parse(request.params),c=await get(user.id,id);if(!c)throw new HttpError(404,'Không tìm thấy cuộc trò chuyện.');return {conversation:await hydrate(db,user.id,c)};});
 app.delete(route+'/conversations/:id',async(request,reply)=>{const user=await workspaceUser(request),{id}=idSchema.parse(request.params);if(active.has(user.id))throw new HttpError(409,'Đợi yêu cầu đang xử lý kết thúc trước khi xóa.');await db.transaction(async tx=>{await tx.query('DELETE FROM workspace_assistant_conversations WHERE user_id=$1 AND id=$2',[user.id,id]);await tx.query('UPDATE assistant_learning_run SET candidate=NULL WHERE candidate IS NOT NULL');});return reply.code(204).send();});
 app.post(route+'/query',async(request,reply)=>{
  const user=await workspaceUser(request),body=querySchema.parse(request.body);
  if(active.has(user.id)||active.size>=4)throw new HttpError(429,'AI đang xử lý yêu cầu khác. Vui lòng thử lại.');
  active.add(user.id);const control=new AbortController(),timer=setTimeout(()=>control.abort(),proseTimeout(body.request,provider?.config.timeoutMs??120000,provider?.config.name==='local'&&!body.research));
  const onClose=()=>{if(!reply.raw.writableEnded)control.abort();};reply.raw.once('close',onClose);
  let streaming=false;
  const start=performance.now();
  const metrics={requestId:request.id,conversationId:body.conversationId,model:provider?.config.model,intent:'general',inputTokens:null as number|null,outputTokens:null as number|null,retries:0,documents:0,finishReason:'error',complete:false};
  const emit=(event:string,value:unknown)=>{
   if(!reply.raw.destroyed)reply.raw.write('event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n');
  };
  try{
   const prior=body.conversationId?await get(user.id,body.conversationId):undefined;
   if(body.conversationId&&!prior)throw new HttpError(404,'Cuộc trò chuyện không còn tồn tại.');
   if(prior&&prior.turns.length>=60)throw new HttpError(409,'Cuộc trò chuyện đã đạt 60 lượt. Hãy tạo cuộc trò chuyện mới.');
   const providerNotes:string[]=[];let controlledDraft=false;const query=searchIntent(body.request);let answer:string,kind:Turn['kind'],documentIds:string[]=[],papers:Paper[]|undefined;
   const personal=!body.research&&query===null;
   const state=personal&&!body.temporary?await memoryState(db,user.id).catch(()=>null):null;
   const changes=personal?extractMemory(body.request):[];
   const requestedRemoval=changes.find(c=>c.value===null&&c.scope);
   const missingRemoval=state&&requestedRemoval&&!state.memories.some(m=>m.key===requestedRemoval.key&&m.scope===projectId(requestedRemoval.scope!));
   const key=personal?memoryQuestion(body.request):null;
   const profile=personal&&isMemorySummary(body.request);
   let usedMemory=false;
   if(personal&&!body.temporary&&!state){
    if(changes.length||key||profile)throw new HttpError(503,'Bộ nhớ chưa khả dụng. Vui lòng thử lại.');
    providerNotes.push('Bộ nhớ chưa khả dụng cho lượt này.');
   }
   if(containsCredential(body.request))throw new HttpError(400,'Hãy bỏ thông tin bí mật trước khi gửi.');
   metrics.intent=body.research?'research':query!==null?'document-search':chatIntent(body.request);
   if(body.research){kind='research';const topic=(query||body.request).trim();papers=await searchPublicResearch(topic,control.signal);answer=papers.length?'Tìm thấy '+papers.length+' kết quả thư mục từ Crossref theo độ liên quan. Mở DOI để đọc và kiểm tra bài gốc; AI chưa đọc toàn văn.':'Crossref chưa trả kết quả phù hợp. Hãy thử tên hoặc từ khóa tiếng Anh.';
   }else if(query!==null){
    const found=await findDocuments(db,user.id,query);kind='search';documentIds=found.ids;
    answer=found.total?'Tìm thấy '+found.total+' tài liệu phù hợp trong phạm vi đã tìm'+(found.total>10?'; hiển thị tối đa 10 tài liệu.':'.'):'Chưa tìm thấy tài liệu phù hợp trong phạm vi đã tìm. Hãy thử tên hoặc từ khóa khác.';
    if(found.limited)answer+=' Phạm vi tìm kiếm có giới hạn, có thể còn tài liệu chưa được kiểm tra.';
    answer+=' Kết quả từ tài khoản Converge của bạn, không phải tìm trên Internet.';
   }else{
    kind='chat';
    const recent=body.temporary?body.temporaryHistory??[]:(prior?.turns??[]).filter(t=>t.kind==='chat');
    const localFacts=new Map<keyof typeof memoryLabels,string>();
    // null marks a forgotten or missing reference. undefined means no project was mentioned.
    let lastProject:string|null|undefined;
    for(const t of recent){
     // A disabled account may use declarations made in this chat since
     // disabling. Older turns can contain forgotten or superseded facts.
     if(!body.temporary&&(!state||state.enabled||!('memoryRevision' in t)||t.memoryRevision!==state.revision))continue;
     for(const c of extractMemory(t.request)){
      if(c.scope)continue;
      if(c.value===null)localFacts.delete(c.key);else localFacts.set(c.key,c.value);
     }
    }
    if(state?.enabled)for(const t of recent){
     const declared=extractMemory(t.request).find(c=>c.key==='project'||c.scope);
     if(declared)lastProject=declared.key==='project'?declared.value:declared.scope;
     else if('memoryRevision' in t&&t.memoryRevision===state.revision){
      const focus=projectContext(t.request,state,lastProject);
      if(focus.active)lastProject=focus.missing?null:focus.selected?.value;
     }
    }
    const project=state?.enabled?projectContext(body.request,state,lastProject):null;
    const projectRequest=body.request.normalize('NFC');
    const summary=state?.enabled&&/^(?:hãy )?(?:tóm tắt|tổng hợp|tổng kết) (?:tất cả )?(?:các|những) dự án(?: (?:của tôi|của mình|đã ghi nhớ))?[.!?]*$/iu.test(projectRequest);
    const projectQuestion=project?.active&&/\?|(?:gì|nào|nhắc lại)/iu.test(projectRequest)&&!/^(?:hãy )?(?:viết|giới thiệu|soạn|phân tích|đề xuất)/iu.test(projectRequest);
    const projectField=/công nghệ|dùng gì|sử dụng gì/iu.test(projectRequest)?'technology':/mục tiêu/iu.test(projectRequest)?'goal':/quyết định|đã chốt/iu.test(projectRequest)?'decision':key;
    const listProjects=projectQuestion&&/các dự án|những dự án|dự án nào|bao nhiêu dự án/iu.test(projectRequest);
    if(project?.active||key||profile||changes.length)usedMemory=true;
    // Historical declarations and their replies are never replayed as current facts.
    const chatTurns=recent.filter(t=>!extractMemory(t.request).length&&!memoryQuestion(t.request)&&!isMemorySummary(t.request)&&!sensitiveMessage(t.request)&&!containsCredential(t.answer)&&
     (!project?.active||!('memoryRevision' in t)||projectContext(t.request,state!,lastProject).selected?.value===project.selected?.value)&&
     (!('memoryRevision' in t)||state?.enabled&&t.memoryRevision===state.revision));
    const localAnswer=localChatAnswer(body.request,provider?.available?.()??Boolean(provider));
    const counted=checkPreviousWordCount(body.request,chatTurns);
    const latest=recent.at(-1);
    const staleSource=latest&&'memoryRevision' in latest&&(!state?.enabled||latest.memoryRevision!==state.revision);
    const dependent=['continue','rewrite','translate','summarize','followup'].includes(metrics.intent)&&!/(?:[:：]\s*\S|["“][^"”]+["”]|\n\S)/u.test(body.request);
    if(missingRemoval)answer=project?.spellingMismatch?'Bạn kiểm tra lại dấu trong tên dự án nhé. Mình chưa xóa mục nào.':'Mình không tìm thấy mục này trong bộ nhớ.';
    else if(changes.length)answer=state?.enabled||state&&changes.every(c=>c.value===null)?memoryReply(changes):changes.some(c=>c.value===null)?'Thông tin này sẽ không được dùng trong cuộc trò chuyện tạm thời.':'Mình sẽ dùng thông tin này trong cuộc trò chuyện hiện tại.';
    else if(isProfileUpdate(body.request)&&!key)answer='Mình chưa lưu được thông tin. Bạn hãy ghi rõ từng mục, ví dụ “Tôi tên An, sinh viên năm 4, trường Đại học X”.';
    else if(!changes.length&&/^(?:hãy |vui lòng )?quên (?:đi )?[^?]*dự án/iu.test(body.request))answer='Bạn hãy ghi rõ tên dự án cần quên. Mình chưa xóa mục nào.';
    else if(profile)answer=summarizeMemory(state,localFacts);
    else if(summary&&state)answer=summarizeProjects(state);
    else if(listProjects&&project?.projects.length)answer='Các dự án đã ghi nhớ gồm '+project.projects.map(m=>m.value).join(', ')+'.';
    else if(project?.spellingMismatch)answer='Mình chưa có thông tin về dự án này. Bạn kiểm tra lại dấu trong tên dự án nhé.';
    else if(project?.missing)answer='Mình chưa có thông tin về dự án này.';
    else if(project?.ambiguous)answer='Bạn đang hỏi về dự án nào?';
    else if(project?.selected&&projectField&&projectField!=='project'&&(projectQuestion||!project.items.some(m=>m.key===projectField))){
     answer=answerProjectField(project.selected.value,projectField,project.items.find(m=>m.key===projectField)?.value);
    }
    else if(projectQuestion&&project?.selected)answer='Dự án '+project.selected.value+'.';
    else if(key)answer=answerMemory(key,state?.enabled?state.memories.find(m=>m.key===key&&!m.scope)?.value:localFacts.get(key));
    else if(counted!==null)answer=counted;
    else if(dependent&&staleSource){
     usedMemory=true;
     answer='Thông tin trong bộ nhớ đã thay đổi. Bạn gửi lại đoạn muốn xử lý nhé.';
    }
    else if(localAnswer!==null){
     answer=localAnswer;
     metrics.finishReason='local';
     metrics.complete=true;
    }else{
    if(provider?.available?.()===false)throw new HttpError(503,'Máy chạy Ollama đang ngắt kết nối. Bạn có thể dùng các gợi ý có sẵn hoặc thử lại sau.');
    if(!provider)throw new HttpError(503,'Câu hỏi này cần mô hình tạo sinh. Hiện bạn có thể tìm tài liệu, hỏi về bộ nhớ, tra cứu Crossref hoặc dùng các gợi ý có sẵn.');
    if(provider.remote&&!body.consent)throw new HttpError(403,'Cần đồng ý gửi yêu cầu và ngữ cảnh trò chuyện đến dịch vụ AI bên ngoài.');
    // Do not pass search results, document text or links to any model. Explicit
    // remote consent applies to the general conversation only.
    const history=chatHistory(body.request,chatTurns,provider.remote);
    const facts=state&&!provider.remote?memoryContext(body.request,state,lastProject):[];
    if(!provider.remote&&!state?.enabled&&localFacts.size){
     const memories=[...localFacts].map(([key,value])=>({key,value,updatedAt:'',sourceConversationId:null,sourceMessageId:null}));
     facts.push(...memoryContext(body.request,{enabled:true,revision:0,memories}));
    }
    while(facts.length&&history.length&&JSON.stringify({request:body.request,history,facts}).length>4900)history.shift();
    if(JSON.stringify({request:body.request,facts}).length>4900)facts.length=0;
    usedMemory=usedMemory||Boolean(state?.enabled&&(facts.length||chatTurns.some(t=>'memoryRevision' in t)));
    const goalAnswer=historyRetrievalEnabled(provider.remote)&&process.env.ASSISTANT_HISTORY_GOALS==='1'?recallExplicitConversationGoal(body.request,chatTurns):null;
    const constraintAnswer=historyRetrievalEnabled(provider.remote)&&process.env.ASSISTANT_HISTORY_CONSTRAINTS==='1'?recallExplicitConstraints(body.request,chatTurns):null;
    const application=historyRetrievalEnabled(provider.remote)&&process.env.ASSISTANT_HISTORY_CONSTRAINTS==='1'?requestedConstraintApplication(body.request,chatTurns):null;
    const factAnswer=historyRetrievalEnabled(provider.remote)&&process.env.ASSISTANT_HISTORY_FACTS==='1'?recallFactEvidence(body.request,chatTurns):null;
    const sequential=historyRetrievalEnabled(provider.remote)&&process.env.ASSISTANT_SEQUENTIAL_TASKS==='1'?planSequentialTasks(body.request):null;
    const independent=historyRetrievalEnabled(provider.remote)&&process.env.ASSISTANT_INDEPENDENT_TASKS==='1'?planIndependentTasks(body.request):null;
    if(goalAnswer!==null||constraintAnswer!==null||factAnswer!==null){answer=goalAnswer??constraintAnswer??factAnswer!;}else if(sequential&&!application){answer=await executeSequentialTasks(provider,sequential,control.signal);}else if(independent&&!application){answer=await executeIndependentTasks(provider,independent,control.signal);}else if(application&&!application.entries.some(e=>e.value!==null)){answer='Chưa có yêu cầu còn hiệu lực được khai báo rõ cho đối tượng này. Bạn muốn áp dụng những yêu cầu nào?';}else{
    // Reserve the existing context budget for explicitly requested constraints.
    if(application){while(history.length&&JSON.stringify({request:body.request,history,application}).length>4900)history.shift();if(JSON.stringify({request:body.request,history,application}).length>4900)throw new HttpError(400,'Yêu cầu và ràng buộc quá dài. Hãy rút gọn yêu cầu.');}
    const target=proseWordTarget(body.request);
    if(target&&target>MAX_PROSE_WORDS)throw new HttpError(400,'Mỗi lượt viết hỗ trợ tối đa '+MAX_PROSE_WORDS+' từ. Hãy chia bài thành các phần.');
    const longEdit=history.length===1&&history[0]!.answer.length>4000&&['translate','rewrite','summarize'].includes(metrics.intent);
    if(!application&&(target||longEdit)&&request.headers.accept?.includes('text/event-stream')){
     reply.hijack();
     streaming=true;
     reply.raw.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','Content-Encoding':'identity','X-Accel-Buffering':'no'});
     emit('status',{message:target?'Đang viết bài '+target+' từ…':'Đang xử lý văn bản theo từng phần…'});
    }
    answer=await generateCheckedWorkspaceAnswer(provider,{onWritingCheck:event=>request.log.info({requestId:request.id,...event},'workspace.assistant.writing'),request:application?.task??body.request,tasks:['GENERAL_QUESTION'],regions:[],history,...facts.length?{memoryFacts:facts}:{},...application?{userDeclaredConstraints:{subject:application.subject,entries:application.entries}}:{}},control.signal,process.env.ASSISTANT_CONSTRAINT_REPAIR==='1',false,(notes,provenance)=>{providerNotes.push(...notes);controlledDraft=provenance==='controlled-draft';},streaming?text=>emit('delta',{text}):undefined,result=>{
     metrics.inputTokens=result.inputTokens;
     metrics.outputTokens=result.outputTokens;
     metrics.retries=result.repairAttempts??0;
     metrics.complete=result.complete!==false;
     metrics.finishReason=result.finishReason??'stop';
    });
    }
    }
   }
   if(control.signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
   const still=await workspaceUser(request);if(still.id!==user.id)throw new HttpError(403,'Phiên đăng nhập đã thay đổi.');
   const turn:Turn={id:randomUUID(),request:body.request,answer,kind,documentIds,...metrics.finishReason!=='error'?{complete:metrics.complete}:{},...papers?{papers}:{},...controlledDraft?{provenance:'controlled-draft' as const}:{},...providerNotes.length?{warnings:[...new Set(providerNotes)].slice(0,10)}:{},at:new Date().toISOString()},id=prior?.id??randomUUID(),title=prior?.title??body.request.replace(/\s+/gu,' ').slice(0,90),turns=[...(prior?.turns??[]),turn];
   if(usedMemory&&state)turn.memoryRevision=state.revision;
   const c=body.temporary?{id,title,turns,updatedAt:turn.at,expiresAt:turn.at}:await db.transaction(async tx=>{
    if(state){
     const current=await lockMemory(tx,user.id);
     if(current.revision!==state.revision)throw new HttpError(409,'Bộ nhớ đã thay đổi. Vui lòng gửi lại yêu cầu.');
     if(!missingRemoval&&changes.length&&(current.enabled||changes.every(c=>c.value===null)))await saveMemory(tx,user.id,changes,{conversation:id,message:turn.id});
    }
    await tx.query('DELETE FROM workspace_assistant_conversations WHERE user_id=$1 AND expires_at<=now()',[user.id]);
    const rows=prior?await tx.query<Conversation>('UPDATE workspace_assistant_conversations SET turns=$3,updated_at=now(),expires_at=now()+interval \'7 days\' WHERE user_id=$1 AND id=$2 AND expires_at>now() RETURNING '+cols,[user.id,id,JSON.stringify(turns)]):await tx.query<Conversation>('INSERT INTO workspace_assistant_conversations(user_id,id,title,turns,expires_at) VALUES($1,$2,$3,$4,now()+interval \'7 days\') RETURNING '+cols,[user.id,id,title,JSON.stringify(turns)]);
    if(!rows.rows[0])throw new HttpError(409,'Cuộc trò chuyện đã hết hạn hoặc bị xóa.');
    await tx.query('DELETE FROM workspace_assistant_conversations WHERE user_id=$1 AND id NOT IN (SELECT id FROM workspace_assistant_conversations WHERE user_id=$1 ORDER BY updated_at DESC,id DESC LIMIT 50)',[user.id]);
    return rows.rows[0];
   });
   const result={conversation:await hydrate(db,user.id,c)};
   metrics.conversationId=id;
   metrics.documents=documentIds.length;
   if(metrics.finishReason==='error'){metrics.complete=true;metrics.finishReason='local';}
   if(streaming){
    emit('result',result);
    reply.raw.end();
    return reply;
   }
   return result;
  }catch(e){
   metrics.complete=false;
   metrics.finishReason=control.signal.aborted?'timeout_or_cancel':e instanceof Error&&/^(?:PROVIDER_[A-Z_]+|LOCAL_[A-Z_]+|PREVIOUS_ANSWER_TOO_LONG)$/u.test(e.message)?e.message:'error';
   if(metrics.finishReason==='PREVIOUS_ANSWER_TOO_LONG')throw new HttpError(400,'Câu trả lời trước vượt giới hạn ngữ cảnh. Hãy chọn phần cần xử lý.');
   if(streaming){
    emit('error',{message:control.signal.aborted?'AI đã hết thời gian xử lý.':e instanceof HttpError?e.message:'AI chưa tạo được phần văn bản hoàn chỉnh. Hãy thử lại.',code:metrics.finishReason});
    reply.raw.end();
    return reply;
   }
   if(control.signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
   if(e instanceof ProviderVerificationFailure){
    const message=e.message==='WRITING_STRUCTURE_MISMATCH'?'AI chưa tạo được bản viết đáp ứng đủ độ dài và cấu trúc yêu cầu. Chưa lưu câu trả lời này; bạn có thể thử lại.':e.message==='DRAFT_UNSUPPORTED_ASSURANCE'?'Bản nháp có lời bảo đảm chưa đủ căn cứ nên đã bị từ chối. Chưa lưu câu trả lời này; bạn có thể làm rõ các điều kiện hoặc cung cấp nguồn.':e.message==='EDIT_PRESERVATION_MISMATCH'?'Bản chỉnh sửa chưa vượt qua kiểm tra bảo toàn dữ kiện nguồn nên đã bị từ chối. Chưa lưu câu trả lời này.':'Phản hồi AI chưa vượt qua kiểm tra nội dung. Chưa lưu câu trả lời này.';
    throw new HttpError(502,message);
   }
   if(e instanceof HttpError||e instanceof z.ZodError)throw e;
   throw new HttpError(502,'Không thể hoàn tất yêu cầu AI. Hãy thử lại.');
  }
  finally{request.log.info({...metrics,streaming,elapsedMs:Math.round(performance.now()-start)},'workspace.assistant');clearTimeout(timer);reply.raw.removeListener('close',onClose);active.delete(user.id);}
 });
}
