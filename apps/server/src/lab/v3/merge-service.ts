import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { contentToText,type DocumentContent,type RichMergeInput,type RuntimeMergeResult } from '@converge/shared';
import type { Database } from '../../database.js';
import type { Config } from '../../config.js';
import { currentUser,documentRole,requireOwner,HttpError } from '../../security.js';
import { planMerge,snapshotMergeState } from '../../merge/section-plan.js';
import { RuntimeSemanticService } from './runtime.js';
import { generateQualityCandidates } from './generator.js';
import { findResearchRoot } from '../service.js';
import { learnedScores } from './model-registry.js';
export function registerSemanticV3(app:FastifyInstance,db:Database,config:Config){
 const runtime=new RuntimeSemanticService({enabled:Boolean(config.semanticV3?.enabled),python:config.semanticV3?.python??'python',repoDir:config.semanticV3?.enabled?findResearchRoot():process.cwd()});app.addHook('onClose',async()=>runtime.close());
 app.post('/api/documents/:id/merge-requests/:requestId/semantic-v3',{config:{rateLimit:{max:6,timeWindow:'1 minute'}}},async(request,reply)=>{
  const user=await currentUser(db,request),{id,requestId}=z.object({id:z.uuid(),requestId:z.uuid()}).parse(request.params);requireOwner(await documentRole(db,id,user.id));if(!config.semanticV3?.enabled)throw new HttpError(404,'Runtime semantic thử nghiệm chưa bật.');
  const body=z.object({expectedSourceRevision:z.number().int().nonnegative(),expectedTargetRevision:z.number().int().nonnegative(),changeId:z.string().min(1).max(200)}).strict().parse(request.body),params=[id,requestId,body.expectedSourceRevision,body.expectedTargetRevision];
  const scope=`FROM merge_requests m JOIN branches s ON s.id=m.source_branch_id JOIN branches t ON t.id=m.target_branch_id WHERE m.document_id=$1 AND m.id=$2 AND m.status='open' AND s.revision=$3 AND t.revision=$4`;
  const row=(await db.query<{base:Uint8Array;source:Uint8Array;target:Uint8Array}>(`SELECT m.base_state AS base,s.state AS source,t.state AS target ${scope}`,params)).rows[0];if(!row)throw new HttpError(409,'Phiên bản đã đổi; tải lại bản so sánh.');
  const base=snapshotMergeState(row.base),source=snapshotMergeState(row.source),target=snapshotMergeState(row.target),plan=planMerge(base,source,target),change=plan.changes.find(c=>c.id===body.changeId);
  if(plan.mode!=='sections'||!change)throw new HttpError(400,'Vùng không có mapping cấu trúc đủ chắc chắn; tiếp tục duyệt thủ công.');
  const region=(doc:DocumentContent,index:number|undefined):DocumentContent=>({type:'doc',content:index===undefined?[{type:'paragraph'}]:[structuredClone(doc.content?.[index]??{type:'paragraph'})]});
  const input:RichMergeInput={base:region(base.content,change.baseIndex),source:region(source.content,change.sourceIndex),target:region(target.content,change.targetIndex),revisions:{source:body.expectedSourceRevision,target:body.expectedTargetRevision},scenarioId:requestId,family:id,regionId:change.id,contextComplete:[base,source,target].every(s=>(s.content.content?.length??0)<=1)};
  if([input.base,input.source,input.target].some(n=>contentToText(n).length>6000))throw new HttpError(413,'Vùng vượt 6.000 ký tự; chưa thể phân tích runtime, vẫn duyệt thủ công được.');
  const control=new AbortController(),abort=()=>control.abort();request.raw.once('aborted',abort);reply.raw.once('close',()=>{if(!reply.raw.writableEnded)abort();});
  try{
   const observed=await runtime.infer({base:contentToText(input.base),source:contentToText(input.source),target:contentToText(input.target)},{signal:control.signal,contextComplete:input.contextComplete}),candidates=generateQualityCandidates(input,observed.observations);
   const learned=await learnedScores(findResearchRoot(),user.id,candidates);if(learned.ranker==='READY')candidates.sort((a,b)=>{const sa=learned.scores.find(s=>s.candidateId===a.id),sb=learned.scores.find(s=>s.candidateId===b.id);return Number(Boolean(sa?.hardBlocked))-Number(Boolean(sb?.hardBlocked))||(sb?.rankScore??b.policyScore)-(sa?.rankScore??a.policyScore);});
   await currentUser(db,request);requireOwner(await documentRole(db,id,user.id));if(!(await db.query(`SELECT m.id ${scope}`,params)).rows.length)throw new HttpError(409,'Bản rà soát đã đổi khi AI đang chạy; kết quả không được dùng.');
   const result:RuntimeMergeResult={version:'runtime-semantic-v3',regionId:change.id,inputRevisions:input.revisions,contextComplete:input.contextComplete,runtime:observed,candidates,learned,autoApply:false};return result;
  }finally{request.raw.removeListener('aborted',abort);}
 });
 return runtime;
}
