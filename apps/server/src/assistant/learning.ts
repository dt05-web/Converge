import type {FastifyInstance,FastifyRequest} from 'fastify';
import {createHash,randomUUID} from 'node:crypto';
import {chooseReviewedExample,reviewedQuestionCore} from './reviewed-answer-retrieval.js';
import {summarizeFeedbackSignals} from './learning-diagnostics.js';
import {providerOutputSchema,type AssistantProvider} from './provider.js';
import {prepareResearchExample} from './reviewed-example-guidance.js';
import {z} from 'zod';
import type {Database,Queryable} from '../database.js';
import {currentUser,HttpError} from '../security.js';
import {memoryQuestion,extractMemory,isMemorySummary} from './user-memory.js';
import {fitReviewedDialogue,inspectReviewedDialogue,type ReviewedDialogueSample} from '../../../../experiments/assistant-learning/dialogue-routing-v1.js';

const root='/api/assistant-learning';
const reasons=['helpful','intent','context','fact','writing','format','other'] as const;
const labels=['GENERAL','CONTINUE','DOCUMENT','CLARIFY'] as const;
const sampleSchema=z.object({request:z.string().trim().min(3).max(600),previous:z.string().trim().max(600),prior:z.enum(['none','general','document']),desired:z.string().trim().min(3).max(800),reuseOwnAnswer:z.literal(true).optional(),reuseVariants:z.literal(true).optional(),useLocalCorrection:z.literal(true).optional()}).strict();
const submission=z.object({conversationId:z.uuid(),turnId:z.uuid(),rating:z.enum(['up','down']),reason:z.enum(reasons),consent:z.literal(true),sample:sampleSchema.optional()}).strict();
const reviewSchema=z.discriminatedUnion('decision',[z.object({decision:z.literal('reject')}).strict(),z.object({decision:z.literal('approve'),label:z.enum(labels),confirmedAnonymous:z.literal(true),confirmedAnswerCorrect:z.literal(true).optional(),confirmedVariants:z.literal(true).optional(),confirmedLocalCorrection:z.literal(true).optional()}).strict()]);
type Sample=z.infer<typeof sampleSchema>;
type Feedback={id:string;user_id:string;conversation_id:string;turn_id:string;rating:'up'|'down';reason:string;sample:Sample|null;status:'signal'|'pending'|'approved'|'rejected';reviewer_id:string|null;review:{label:typeof labels[number];answerCorrect?:true;variantsCorrect?:true;localCorrectionCorrect?:true}|null;created_at:string;expires_at:string};
const norm=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
export function validateAnonymousSample(sample:Sample){
 // Heuristic only. Contributors must supply an edited anonymous example,
 // and an independent reviewer must check it again. Never copy raw chats.
 const all=[sample.request,sample.previous,sample.desired].join('\n');
 if(/[^\s@]+@[^\s@]+\.[^\s@]+|(?:\+?84|0)(?:[ .-]?\d){9,10}\b|\b(?:sk-[A-Za-z0-9_-]{10,}|AKIA[A-Z0-9]{16}|Bearer\s+\S+)|https?:\/\/|\b(?:password|passwd|api[_ -]?key|mat khau|ma otp|so cccd)\s*[:=]\s*\S+/iu.test(norm(all)))throw new HttpError(400,'Mẫu có dấu hiệu chứa thông tin cá nhân, đường dẫn hoặc bí mật. Hãy viết lại bằng dữ liệu giả lập.');
 if(sample.prior==='none'&&sample.previous)throw new HttpError(400,'Không có ngữ cảnh trước thì để trống nội dung trước.');
 if(sample.prior!=='none'&&!sample.previous)throw new HttpError(400,'Cần mô tả ngữ cảnh trước bằng ví dụ ẩn danh.');
}
const allowedReviewer=(id:string)=>new Set((process.env.ASSISTANT_LEARNING_REVIEWER_IDS??'').split(',').map(x=>x.trim()).filter(Boolean)).has(id);
// Owner-only, explicit preview. Never send donated text to the LLM.
export async function findOwnReviewedMatch(db:Queryable,userId:string,request:string,allowVariant=false){
 const q=request.normalize('NFC').trim();
 if(q.length<3||q.length>600||memoryQuestion(q)||isMemorySummary(q)||extractMemory(q).length)return null;
 const rows=(await db.query<Feedback>("SELECT * FROM assistant_learning_feedback WHERE user_id=$1 AND status='approved' AND expires_at>now() AND reviewer_id IS NOT NULL AND reviewer_id<>user_id AND sample IS NOT NULL ORDER BY id LIMIT 100",[userId])).rows;
 const eligible=rows.filter(r=>allowedReviewer(r.reviewer_id!)&&r.review?.label==='GENERAL'&&r.review.answerCorrect===true&&r.sample?.reuseOwnAnswer===true&&r.sample.prior==='none'&&!r.sample.previous);
 try{for(const r of eligible)validateAnonymousSample(r.sample!);}catch{return null;}
 return chooseReviewedExample(q,eligible.map(r=>({request:r.sample!.request,answer:r.sample!.desired,allowVariant:r.sample!.reuseVariants===true&&r.review?.variantsCorrect===true})),allowVariant);
}
export async function findOwnReviewedAnswer(db:Queryable,userId:string,request:string){
 return (await findOwnReviewedMatch(db,userId,request))?.answer??null;
}
const safeFeedback=(r:Feedback)=>({id:r.id,conversationId:r.conversation_id,turnId:r.turn_id,rating:r.rating,reason:r.reason,sample:r.sample,status:r.status,review:r.review,createdAt:r.created_at,expiresAt:r.expires_at});
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const protocolVersion='reviewed-dialogue-v2';
async function eligible(tx:Queryable){
 const rows=(await tx.query<Feedback>("SELECT * FROM assistant_learning_feedback WHERE status='approved' AND expires_at>now() AND reviewer_id IS NOT NULL AND reviewer_id<>user_id AND sample IS NOT NULL ORDER BY id LIMIT 200")).rows;
 return rows.filter(r=>allowedReviewer(r.reviewer_id!)&&r.review&&labels.includes(r.review.label));
}
function reviewedSamples(rows:Feedback[]):ReviewedDialogueSample[]{return rows.map(r=>({request:r.sample!.request,previous:r.sample!.previous,prior:r.sample!.prior,label:r.review!.label}));}
function digest(rows:Feedback[]){return hash([protocolVersion,rows.map(r=>[r.id,r.sample,r.review,r.reviewer_id])]);}
async function invalidate(tx:Queryable){await tx.query('UPDATE assistant_learning_run SET candidate=NULL WHERE candidate IS NOT NULL');}
export async function runFeedbackLearning(db:Database){
 // No training in the request path. A bounded local research fit at most
 // once per Vietnam calendar day, only on independently reviewed donations.
 return db.transaction(async tx=>{
  await tx.query('DELETE FROM assistant_learning_feedback WHERE expires_at<=now()');
  const rows=await eligible(tx),dataHash=digest(rows),today=day(),id='daily:'+today;
  await tx.query('UPDATE assistant_learning_run SET candidate=NULL WHERE candidate IS NOT NULL AND data_hash<>$1',[dataHash]);
  const prior=(await tx.query<{report:{state:string};data_hash:string}>('SELECT report,data_hash FROM assistant_learning_run WHERE id=$1',[id])).rows[0];
  // An insufficient-data check is not a fit. Recheck within the same day
  // only if the approved corpus changes. Once a fit is done, keep its report.
  if(prior&&(prior.report.state!=='INSUFFICIENT_DATA'||prior.data_hash===dataHash))return prior.report;
  // Avoid spending CPU refitting an unchanged corpus on the next day.
  // The previous report is evidence of the last run, not a new fit.
  const unchanged=(await tx.query<{report:object}>("SELECT report FROM assistant_learning_run WHERE data_hash=$1 AND report->>'state'<>'INSUFFICIENT_DATA' ORDER BY created_at DESC LIMIT 1",[dataHash])).rows[0];
  if(unchanged)return unchanged.report;
  const samples=reviewedSamples(rows),started=performance.now();
  const result=fitReviewedDialogue(samples);
  const report={day:today,state:result.state,approvedCount:rows.length,usableCount:result.reviewedRows,labelCounts:result.counts,dataQuality:inspectReviewedDialogue(samples),metrics:result.report,trainingTrack:'dialogue-routing',protocolVersion,fitPerformed:result.state!=='INSUFFICIENT_DATA',fitMs:result.state==='INSUFFICIENT_DATA'?null:Math.round(performance.now()-started),candidateHash:result.model?hash(result.model):null,qwenFineTuned:false,productionPromotion:false,createdAt:new Date().toISOString()};
  // Only weights on a fixed synthetic vocabulary are stored, never donated
  // prompts or corrections. Candidate is research-only and never loaded by runtime.
  await tx.query('INSERT INTO assistant_learning_run(id,day,data_hash,report,candidate) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET data_hash=excluded.data_hash,report=excluded.report,candidate=excluded.candidate,created_at=now() WHERE assistant_learning_run.report->>\'state\'=\'INSUFFICIENT_DATA\'',[id,today,dataHash,JSON.stringify(report),result.model?JSON.stringify(result.model):null]);
  await tx.query('DELETE FROM assistant_learning_run WHERE created_at<now()-interval \'30 days\'');
  return report;
 });
}
function localCorrectionAvailable(provider?:AssistantProvider){
 if(process.env.ASSISTANT_LOCAL_CORRECTION_PREVIEW!=='1'||!provider||provider.remote||provider.config.name!=='local'||provider.config.runtime!=='ollama')return false;
 try{return ['127.0.0.1','localhost','[::1]'].includes(new URL(provider.config.endpoint).hostname);}catch{return false;}
}
export function registerAssistantLearning(app:FastifyInstance,db:Database,provider?:AssistantProvider){
 let running:Promise<void>|null=null;
 const tick=()=>{if(running)return running;running=runFeedbackLearning(db).then(()=>{}).catch(error=>{app.log.error({err:error},'assistant learning daily run failed');}).finally(()=>{running=null;});return running;};
 const timer=setInterval(()=>void tick(),15*60_000);timer.unref();
 // Startup must not block the serving process or create a training run
 // in ordinary regression tests. In production require explicit operator opt-in.
 const enabled=process.env.ASSISTANT_FEEDBACK_DAILY_LEARNING==='1';
 if(!enabled)clearInterval(timer);else app.addHook('onReady',async()=>{void tick();});
 app.addHook('onClose',async()=>{clearInterval(timer);await running;});
 app.get(root,async request=>{
  const u=await currentUser(db,request);
  const rows=(await db.query<Feedback>('SELECT * FROM assistant_learning_feedback WHERE user_id=$1 AND expires_at>now() ORDER BY created_at DESC LIMIT 100',[u.id])).rows;
  return {feedback:rows.map(safeFeedback),diagnostics:summarizeFeedbackSignals(rows),reviewer:allowedReviewer(u.id),dailyEnabled:enabled,retentionDays:7,trainingUse:'reviewed-scope-classifier-only',trainingPolicy:{minimumReviewed:20,minimumPerLabel:3,checkIntervalMinutes:15,maximumFitsPerDay:1,learnsDesiredAnswer:false,ownAnswerPreviewAvailable:true,politeVariantPreviewAvailable:true,localCorrectionPreviewAvailable:localCorrectionAvailable(provider),qwenFineTuned:false,productionPromotion:false}};
 });
 app.post(root+'/reuse-preview',{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async request=>{
  const u=await currentUser(db,request),{request:question,allowVariant}=z.object({request:z.string().trim().min(3).max(600),allowVariant:z.boolean().default(false)}).strict().parse(request.body);
  const match=await findOwnReviewedMatch(db,u.id,question,allowVariant);
  return {answer:match?.answer??null,source:match?'own-reviewed-example':null,match:match?.match??null,qwenFineTuned:false};
 });
 // Explicit, owner-only inference experiment; no persistence, fine-tuning,
 // automatic prompt injection, or reuse by another account.
 app.post(root+'/correction-preview',{config:{rateLimit:{max:3,timeWindow:'1 minute'}}},async request=>{
  const u=await currentUser(db,request),{id}=z.object({id:z.uuid()}).strict().parse(request.body);
  if(!localCorrectionAvailable(provider)||!provider)throw new HttpError(503,'Thử nghiệm câu trả lời đã sửa bằng model cục bộ chưa được bật.');
  const load=async()=> (await db.query<Feedback>("SELECT * FROM assistant_learning_feedback WHERE id=$1 AND user_id=$2 AND status='approved' AND expires_at>now() AND reviewer_id IS NOT NULL AND reviewer_id<>user_id AND sample IS NOT NULL",[id,u.id])).rows[0];
  const row=await load();
  const permitted=(r:Feedback|undefined)=>Boolean(r&&allowedReviewer(r.reviewer_id!)&&r.review?.label==='GENERAL'&&r.review.answerCorrect&&r.review.localCorrectionCorrect&&r.sample?.reuseOwnAnswer&&r.sample.useLocalCorrection&&r.sample.prior==='none'&&!r.sample.previous);
  if(!row||!permitted(row))throw new HttpError(404,'Không có mẫu còn hiệu lực và được duyệt cho thử nghiệm cục bộ.');
  const sample=row.sample!;validateAnonymousSample(sample);
  const input={request:sample.request,tasks:['GENERAL_QUESTION' as const],regions:[],history:[]};
  const example=prepareResearchExample(input,{question:sample.request,correctedAnswer:sample.desired},true);
  if(!example)throw new HttpError(400,'Mẫu không phù hợp giới hạn thử nghiệm cục bộ.');
  const signal=AbortSignal.timeout(Math.min(provider.config.timeoutMs??45000,45000));
  const result=providerOutputSchema.parse((await provider.generate({...input,researchExample:example},signal)).output);
  const latest=await load();
  if(!latest||!permitted(latest)||hash([latest.sample,latest.review,latest.reviewer_id,latest.expires_at])!==hash([row.sample,row.review,row.reviewer_id,row.expires_at]))throw new HttpError(409,'Mẫu đã thay đổi hoặc bị thu hồi trong khi thử nghiệm.');
  if(result.proposedText!==null||result.citations.length||result.regionEdits?.length||result.sourceWarnings?.length)throw new HttpError(502,'Model trả nội dung ngoài phạm vi thử nghiệm.');
  return {answer:result.answer,source:'owner-reviewed-correction-preview',qwenFineTuned:false,productionPromotion:false,qualityStatus:'UNVERIFIED'};
 });
 app.post(root+'/feedback',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>{
  const u=await currentUser(db,request),body=submission.parse(request.body);
  if(body.sample){validateAnonymousSample(body.sample);if(body.sample.useLocalCorrection&&(!body.sample.reuseOwnAnswer||body.sample.prior!=='none'||body.sample.request.length>450||body.sample.desired.length>600))throw new HttpError(400,'Thử nghiệm cục bộ cần mẫu độc lập, có đồng ý dùng lại, yêu cầu tối đa 450 và câu trả lời tối đa 600 ký tự.');if(body.sample.reuseVariants&&(!body.sample.reuseOwnAnswer||reviewedQuestionCore(body.sample.request)===null))throw new HttpError(400,'Chỉ cho phép biến thể lịch sự của câu hỏi giải thích, định nghĩa hoặc mô tả độc lập.');if(body.sample.reuseOwnAnswer&&body.sample.prior!=='none')throw new HttpError(400,'Chỉ tái sử dụng câu trả lời độc lập, không có ngữ cảnh trước.');}
  if(body.rating==='up'&&body.reason!=='helpful'||body.rating==='down'&&body.reason==='helpful')throw new HttpError(400,'Lý do chưa khớp với đánh giá.');
  return db.transaction(async tx=>{
   const conv=(await tx.query<{turns:{id:string;kind:string}[]}>('SELECT turns FROM workspace_assistant_conversations WHERE user_id=$1 AND id=$2 AND expires_at>now() FOR UPDATE',[u.id,body.conversationId])).rows[0];
   if(!conv?.turns.some(t=>t.id===body.turnId))throw new HttpError(404,'Không tìm thấy lượt trả lời trong tài khoản.');
   if(body.sample&&!conv.turns.some(t=>t.id===body.turnId&&t.kind==='chat'))throw new HttpError(400,'Chỉ nhận mẫu hội thoại chung đã được viết lại ẩn danh.');
   const old=(await tx.query<Feedback>('SELECT * FROM assistant_learning_feedback WHERE user_id=$1 AND conversation_id=$2 AND turn_id=$3',[u.id,body.conversationId,body.turnId])).rows[0];
   if(!old&&(await tx.query('SELECT id FROM assistant_learning_feedback WHERE user_id=$1 AND expires_at>now() LIMIT 100',[u.id])).rows.length>=100)throw new HttpError(429,'Tối đa 100 phản hồi còn hiệu lực mỗi tài khoản.');
   const row=(await tx.query<Feedback>("INSERT INTO assistant_learning_feedback(id,user_id,conversation_id,turn_id,rating,reason,sample,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(user_id,conversation_id,turn_id) DO UPDATE SET rating=excluded.rating,reason=excluded.reason,sample=excluded.sample,status=excluded.status,reviewer_id=NULL,review=NULL,updated_at=now(),expires_at=now()+interval '7 days' RETURNING *",[randomUUID(),u.id,body.conversationId,body.turnId,body.rating,body.reason,body.sample?JSON.stringify(body.sample):null,body.sample?'pending':'signal'])).rows[0]!;
   if(old?.status==='approved')await invalidate(tx);
   return {feedback:safeFeedback(row)};
  });
 });
 app.delete(root+'/feedback/:id',async(request,reply)=>{
  const u=await currentUser(db,request),{id}=z.object({id:z.uuid()}).parse(request.params);
  await db.transaction(async tx=>{const deleted=await tx.query('DELETE FROM assistant_learning_feedback WHERE id=$1 AND user_id=$2 RETURNING id',[id,u.id]);if(deleted.rows.length)await invalidate(tx);});
  return reply.code(204).send();
 });
 async function reviewer(request:FastifyRequest){const u=await currentUser(db,request);if(!allowedReviewer(u.id))throw new HttpError(403,'Chưa được phân quyền reviewer.');return u;}
 app.get(root+'/review',async request=>{
  const u=await reviewer(request),rows=(await db.query<Feedback>("SELECT * FROM assistant_learning_feedback WHERE user_id<>$1 AND status='pending' AND expires_at>now() ORDER BY created_at LIMIT 100",[u.id])).rows;
  // No owner ID, raw conversation, title, or original answer is returned.
  const approved=await eligible(db);
  return {queue:rows.map(r=>({id:r.id,reason:r.reason,sample:r.sample,createdAt:r.created_at})),dataQuality:inspectReviewedDialogue(reviewedSamples(approved)),runs:(await db.query('SELECT report FROM assistant_learning_run ORDER BY created_at DESC LIMIT 14')).rows.map(r=>r.report)};
 });
 app.post(root+'/review/:id',async request=>{
  const u=await reviewer(request),{id}=z.object({id:z.uuid()}).parse(request.params),body=reviewSchema.parse(request.body);
  return db.transaction(async tx=>{
   const r=(await tx.query<Feedback>("SELECT * FROM assistant_learning_feedback WHERE id=$1 AND user_id<>$2 AND status='pending' AND expires_at>now() FOR UPDATE",[id,u.id])).rows[0];if(!r?.sample)throw new HttpError(404,'Không tìm thấy mẫu chờ duyệt.');
   if(body.decision==='approve'){validateAnonymousSample(r.sample);if(body.confirmedLocalCorrection&&(!body.confirmedAnswerCorrect||!r.sample.useLocalCorrection||r.sample.request.length>450||r.sample.desired.length>600))throw new HttpError(400,'Chưa đủ điều kiện duyệt dùng mẫu cho thử nghiệm Qwen cục bộ.');if(body.confirmedVariants&&(!body.confirmedAnswerCorrect||!r.sample.reuseVariants||reviewedQuestionCore(r.sample.request)===null))throw new HttpError(400,'Chưa đủ điều kiện duyệt biến thể câu hỏi.');if(body.confirmedAnswerCorrect&&(!r.sample.reuseOwnAnswer||r.sample.prior!=='none'||body.label!=='GENERAL'))throw new HttpError(400,'Mẫu không đủ điều kiện duyệt tái sử dụng câu trả lời.');if(body.label==='CONTINUE'&&r.sample.prior!=='general')throw new HttpError(400,'Nhãn CONTINUE cần ngữ cảnh hội thoại chung.');}
   await tx.query('UPDATE assistant_learning_feedback SET status=$2,reviewer_id=$3,review=$4,updated_at=now() WHERE id=$1',[id,body.decision==='approve'?'approved':'rejected',u.id,body.decision==='approve'?JSON.stringify({label:body.label,...body.confirmedAnswerCorrect?{answerCorrect:true}:{},...body.confirmedVariants?{variantsCorrect:true}:{},...body.confirmedLocalCorrection?{localCorrectionCorrect:true}:{}}):null]);
   await invalidate(tx);return {ok:true};
  });
 });
}
