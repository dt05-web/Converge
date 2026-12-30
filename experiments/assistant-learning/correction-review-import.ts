import {z} from 'zod';
import {digest,evaluateReviews,dimensions,type Pair,type Label} from './correction-quality-audit.js';
// Offline research import only. A claimed reviewer ID is not authentication.
// No labels created by this module. Never use this output to activate a model.
const grade=z.enum(['PASS','FAIL','UNCERTAIN']);
const rubric=z.object({correctness:z.string().trim().min(1).max(1000),preservation:z.string().trim().min(1).max(1000),instruction:z.string().trim().min(1).max(1000),naturalness:z.string().trim().min(1).max(1000)}).strict();
const item=z.object({id:z.string().min(1).max(100),question:z.string().min(1).max(5000),answer:z.string().min(1).max(10000),rubric}).strict();
const keySchema=z.object({pairs:z.array(z.object({baseline:item,example:item}).strict()).min(1).max(200)}).strict();
const grades=z.object({correctness:grade,preservation:grade,instruction:grade,naturalness:grade}).strict();
const response=z.object({itemId:z.string().min(1).max(100),itemHash:z.string().regex(/^[a-f0-9]{64}$/),grades,evidence:rubric}).strict();
const submission=z.object({reviewerId:z.string().min(1).max(100).refine(s=>s.trim()===s),batchHash:z.string().regex(/^[a-f0-9]{64}$/),responses:z.array(response).max(400)}).strict();
export function prepareReviewPacket(raw:unknown){
 const {pairs}=keySchema.parse(raw);
 const items=pairs.flatMap(p=>[p.baseline,p.example]).sort((a,b)=>a.id.localeCompare(b.id));
 if(new Set(items.map(i=>i.id)).size!==items.length)throw Error('Duplicate review item');
 // Hash is over the validated canonical content, not filesystem order.
 const batchHash=digest(items);
 return {pairs,packet:{batchHash,items:items.map(i=>({item:i,itemHash:digest(i)})),dimensions}};
}
export function importReviewSubmissions(rawKey:unknown,rawSubmissions:unknown,rawReviewerIds:unknown){
 const {pairs,packet}=prepareReviewPacket(rawKey);
 const reviewerIds=z.array(z.string().min(1).max(100).refine(s=>s.trim()===s)).length(2).parse(rawReviewerIds);
 if(new Set(reviewerIds).size!==2)throw Error('Two distinct externally assigned reviewer IDs required');
 const submissions=z.array(submission).max(2).parse(rawSubmissions);
 if(new Set(submissions.map(s=>s.reviewerId)).size!==submissions.length)throw Error('Duplicate reviewer submission');
 const labels:Label[]=submissions.flatMap(s=>{
  if(s.batchHash!==packet.batchHash||!reviewerIds.includes(s.reviewerId))throw Error('Incorrect batch or reviewer');
  return s.responses.map(r=>({...r,reviewerId:s.reviewerId}));
 });
 const evaluation=evaluateReviews(pairs as Pair[],labels,reviewerIds);
 return {batchHash:packet.batchHash,submissionCount:submissions.length,labelCount:labels.length,evaluation,identityVerification:'EXTERNAL_REQUIRED',productionPromotion:false};
}
