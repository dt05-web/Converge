import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { contentToText,type RichMergeInput } from '@converge/shared';
import type { Database } from '../../database.js';
import { currentUser,documentRole,requireOwner,HttpError } from '../../security.js';
import { snapshotMergeState } from '../../merge/section-plan.js';
import { findResearchRoot } from '../service.js';
import type { RuntimeSemanticService } from '../v3/runtime.js';
import { generateQualityCandidates } from '../v3/generator.js';
import { generateOperationCandidates } from './candidates.js';
import { scoreDeepResearch } from './research-model.js';
import type { AssistantProvider } from '../../assistant/provider.js';
import { generateLocalSemanticCandidate } from './llm-candidates.js';
export function registerOperationMerge(app:FastifyInstance,db:Database,runtime:RuntimeSemanticService,enabled:boolean,provider?:AssistantProvider){
 app.post('/api/documents/:id/merge-requests/:requestId/operation-candidates',{config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(request,reply)=>{
  const user=await currentUser(db,request),{id,requestId}=z.object({id:z.uuid(),requestId:z.uuid()}).parse(request.params);requireOwner(await documentRole(db,id,user.id));if(!enabled)throw new HttpError(404,'Chế độ nghiên cứu hợp nhất chưa bật.');
  const body=z.object({expectedSourceRevision:z.number().int().nonnegative(),expectedTargetRevision:z.number().int().nonnegative(),includeLLM:z.boolean().default(false)}).strict().parse(request.body),params=[id,requestId,body.expectedSourceRevision,body.expectedTargetRevision],scope=`FROM merge_requests m JOIN branches s ON s.id=m.source_branch_id JOIN branches t ON t.id=m.target_branch_id WHERE m.id=$2 AND m.document_id=$1 AND m.status='open' AND s.revision=$3 AND t.revision=$4`;
  const row=(await db.query<{base:Uint8Array;source:Uint8Array;target:Uint8Array}>(`SELECT m.base_state AS base,s.state AS source,t.state AS target ${scope}`,params)).rows[0];if(!row)throw new HttpError(409,'Bản hợp nhất đã đổi. Hãy tải lại.');
  const input:RichMergeInput={base:snapshotMergeState(row.base).content,source:snapshotMergeState(row.source).content,target:snapshotMergeState(row.target).content,scenarioId:requestId,family:id,regionId:'bounded-document-operation-group',revisions:{source:body.expectedSourceRevision,target:body.expectedTargetRevision},contextComplete:true};
  const texts={base:contentToText(input.base),source:contentToText(input.source),target:contentToText(input.target)};if(Object.values(texts).some(text=>text.length>6000))throw new HttpError(413,'Nhóm thao tác vượt 6.000 ký tự. Hãy dùng duyệt theo vùng.');
  const controller=new AbortController();request.raw.once('aborted',()=>controller.abort());reply.raw.once('close',()=>{if(!reply.raw.writableEnded)controller.abort();});const observation=await runtime.infer(texts,{signal:controller.signal,contextComplete:true});
  let candidates;try{const native=generateQualityCandidates(input,observation.observations);for(const candidate of generateOperationCandidates(input,observation.observations))if(!native.some(old=>old.id===candidate.id))native.push(candidate);candidates=native;}catch{throw new HttpError(413,'Ngữ cảnh quá phức tạp cho bộ phân tích có giới hạn. Hãy duyệt theo vùng.');}
  const llm=body.includeLLM?await generateLocalSemanticCandidate(input,provider,controller.signal,observation.observations):{status:'NOT_REQUESTED',candidate:null};const duplicate=llm.candidate?candidates.find(c=>c.id===llm.candidate!.id):undefined;if(llm.candidate){if(duplicate){duplicate.provenance.push(...llm.candidate.provenance);duplicate.assumptions.push('LLM cục bộ độc lập sinh cùng nội dung; sự đồng thuận này không phải kiểm chứng ngữ nghĩa.');}else candidates.push(llm.candidate);}
  const neuralComparisons:unknown[]=[];
  if(observation.status==='READY'){
   for(const[from,to]of[['base','source'],['base','target']] as const){const compared=await runtime.infer({base:texts.base,source:texts[from],target:texts[to]},{signal:controller.signal,contextComplete:true});neuralComparisons.push({from,to,status:compared.status,observations:compared.observations,truncated:compared.truncated});}
   // Bounded candidate probes provide evidence only. They never turn a narrow
   // entailment result into semantic approval or override an independent FAIL.
   for(const candidate of candidates.filter(c=>c.result!==null&&c.verification.status!=='FAIL').slice(0,3))for(const side of['source','target'] as const){const compared=await runtime.infer({base:texts.base,source:texts[side],target:candidate.text!},{signal:controller.signal,contextComplete:true});neuralComparisons.push({from:side,to:candidate.id,status:compared.status,observations:compared.observations,truncated:compared.truncated});candidate.semanticFindings.push({type:'INFORMATION_LOSS',status:'UNKNOWN',scope:`nli-${side}-candidate`,reason:`Tín hiệu NLI ${compared.status}: ${compared.observations.find(o=>o.source==='nli-normalized')?.relation??'UNKNOWN'}; chỉ là giả thuyết, không xác nhận bảo toàn ý định.`,evidence:[]});}
  }
  const learned=await scoreDeepResearch(findResearchRoot(),candidates,process.env.ARSM_DEEP_RESEARCH_RANKER_ENABLED==='1');
  if(learned.status==='READY')candidates.sort((a,b)=>{const x=learned.scores.find(score=>score.candidateId===a.id),y=learned.scores.find(score=>score.candidateId===b.id);return Number(Boolean(x?.hardBlocked))-Number(Boolean(y?.hardBlocked))||(y?.rankScore??b.policyScore)-(x?.rankScore??a.policyScore);});
  await currentUser(db,request);requireOwner(await documentRole(db,id,user.id));if(!(await db.query(`SELECT m.id ${scope}`,params)).rows.length)throw new HttpError(409,'Tài liệu đã đổi trong khi phân tích; kết quả không được áp dụng.');
  return{version:'operation-merge-research-v2',inputRevisions:input.revisions,candidates,runtime:observation,neuralComparisons,learned,llm:{...llm,candidate:undefined,candidateId:llm.candidate?.id??null,text:llm.candidate?.text??null,duplicateCandidateId:duplicate?.id??null,origin:'llm-assisted',humanReviewed:false},autoApply:false,requiresConfirmation:true,scope:'Bounded complete snapshots; literal mapping hypothesis, not inferred CRDT history'};
 });
}
