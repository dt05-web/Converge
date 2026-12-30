import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { CandidateQuality } from '@converge/shared';
import { deepFeatures,DEEP_FEATURE_VERSION } from '../../../../../experiments/arsm-deep/features.js';
import { deepFeatures as v2Features,DEEP_FEATURE_VERSION as V2_FEATURE_VERSION } from '../../../../../experiments/arsm-deep/v2/features.js';
import { predictLogit,sigmoid,type Logistic } from '../../../../../experiments/arsm/learning.js';
import { hardGate } from '../../../../../experiments/arsm-v3/features.js';
type Model={version:string;status:string;task:string;round:1|2|3;featureVersion:string;featureNames:string[];datasetHash:string;pairwise:Logistic;risk:Logistic;temperature:number;threshold:number;autoApply:false;productionPromotion:false;humanReviewed:0};
let cached:{hash:string;model:Model}|undefined;
export async function scoreDeepResearch(repo:string,candidates:CandidateQuality[],enabled=false,version:'v1'|'v2'|'v2.1'=process.env.ARSM_DEEP_RESEARCH_VERSION==='v2.1'?'v2.1':process.env.ARSM_DEEP_RESEARCH_VERSION==='v2'?'v2':'v1'){
 const unavailable=(reason:string)=>({status:'UNAVAILABLE' as const,reason,modelHash:null,scores:[],autoApply:false as const,scope:'synthetic-exact-operation-contracts; not production semantic safety'});
 if(!enabled)return unavailable('Chưa bật model nghiên cứu ARSM chuyên sâu.');
 const directory=version!=='v1'?'experiments/arsm-deep/v2':'experiments/arsm-deep',features=version!=='v1'?v2Features:deepFeatures;
 try{const latest=JSON.parse(await readFile(resolve(repo,directory,version==='v2.1'?'latest-refinement.json':'latest.json'),'utf8'));if(!/^[0-9TZ-]+$/u.test(latest.run)||![1,2,3].includes(latest.modelRound)||!/^[a-f0-9]{64}$/u.test(latest.modelHash))return unavailable('Metadata model không hợp lệ.');
  if(cached?.hash!==latest.modelHash){const model=JSON.parse(await readFile(resolve(repo,`${directory}/${version==='v2.1'?'runs-refinement':'runs'}/${latest.run}/model-round-${latest.modelRound}.json`),'utf8')) as Model,hash=createHash('sha256').update(JSON.stringify(model)).digest('hex');if(hash!==latest.modelHash||model.version!==`arsm-deep-research-${version}`||model.featureVersion!==(version!=='v1'?V2_FEATURE_VERSION:DEEP_FEATURE_VERSION)||model.status!=='synthetic-contract-research-only'||model.task!=='merge-quality'||model.round!==latest.modelRound||model.productionPromotion!==false||model.autoApply!==false||model.temperature<=0||!Number.isFinite(model.temperature))return unavailable('Model không đúng hash/version/phạm vi nghiên cứu.');const size=features(candidates[0]!,model.round).length;if([model.pairwise,model.risk].some(head=>head.featureCount!==size||head.weights.length!==size+1||head.weights.some(w=>!Number.isFinite(w))))return unavailable('Feature model không tương thích.');cached={hash,model};}
  const model=cached!.model;return{status:'READY' as const,reason:'Model CPU fit trên hợp đồng thao tác tổng hợp; chỉ hỗ trợ xếp hạng nghiên cứu, không xác nhận đúng ngữ nghĩa.',modelHash:latest.modelHash,version,datasetHash:model.datasetHash,round:model.round,scores:candidates.filter(c=>c.result!==null).map(candidate=>{const x=features(candidate,model.round),blocked=hardGate(candidate);return{candidateId:candidate.id,rankScore:predictLogit(model.pairwise,x),riskEstimate:blocked?1:sigmoid(predictLogit(model.risk,x)/model.temperature),hardBlocked:blocked};}),autoApply:false as const,scope:'synthetic-exact-operation-contracts; not production semantic safety'};
 }catch{return unavailable('Không nạp được model nghiên cứu phù hợp; dùng policy/rule-based.');}
}
