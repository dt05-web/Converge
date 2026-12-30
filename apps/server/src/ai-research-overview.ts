import { readFile,readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Database } from './database.js';
import { currentUser } from './security.js';
import { findResearchRoot } from './lab/service.js';
export function registerAIResearchOverview(app:FastifyInstance,db:Database){
 app.get('/api/lab/ai-research',{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async request=>{
  const user=await currentUser(db,request),root=findResearchRoot(),read=async(path:string)=>JSON.parse(await readFile(resolve(root,path),'utf8'));let merge=null,assistant=null;
  try{const latest=await read('experiments/arsm-deep/latest.json');if(/^[0-9TZ-]+$/u.test(latest.run)){const report=await read(`experiments/arsm-deep/runs/${latest.run}/report.json`);merge={run:latest.run,datasetHash:latest.datasetHash,modelHash:latest.modelHash,selectedRound:latest.modelRound,status:latest.status,support:report.support,selection:report.selection,rounds:report.rounds.map((r:any)=>({round:r.round,hypothesis:r.hypothesis,developmentNative:r.developmentNative,test:r.test})),humanReviewed:0,productionPromotion:false};}}catch{/* No packaged research artifact is an honest empty state. */}
  try{const runs=(await readdir(resolve(root,'experiments/assistant-learning/runs'))).filter(run=>/^[0-9TZ-]+$/u.test(run)).sort(),run=runs.at(-1);if(run){const report=await read(`experiments/assistant-learning/runs/${run}/report.json`);assistant={run,datasetHash:report.datasetHash,modelHash:report.modelHash,status:report.status,router:report.router.evaluation,retrieval:report.retrieval.evaluation,editQuality:report.editQuality.evaluation,limitations:report.limitations,humanReviewed:0,productionPromotion:false,decision:'Giữ rule router/BM25; các model mới chưa vượt baseline. Exact-edit chỉ là controlled pool.'};}}catch{/* Avoid inventing successful training. */}
  let mergeIteration=null;try{const latest=await read('experiments/arsm-deep/v2/latest-refinement.json');if(/^[0-9TZ-]+$/u.test(latest.run)){const report=await read(`experiments/arsm-deep/v2/runs-refinement/${latest.run}/report.json`);mergeIteration={version:report.version,run:latest.run,modelHash:latest.modelHash,datasetHash:latest.datasetHash,developmentIteration:report.developmentIteration,support:report.support,previousBaseline:report.previousBaseline,rounds:report.rounds.map((r:any)=>({round:r.round,test:r.test})),humanReviewed:0,productionPromotion:false,autoApply:false,limits:report.limits};}}catch{}
  const feedback=(await db.query<{count:number}>("SELECT count(*)::int AS count FROM sync_audit WHERE actor_id=$1 AND event_type='assistant.feedback'",[user.id])).rows[0]?.count??0;
  return{merge,mergeIteration,assistant,feedback:{metadataSignals:feedback,contentCollected:false,humanReviewed:false,trainingUse:false},officialV3EligibilityUnchanged:true};
 });
}
