import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { CandidateQuality } from '@converge/shared';
import { FEATURE_VERSION,qualityFeatures,hardGate } from '../../../../../experiments/arsm-v3/features.js';
import { modelScore,type LearnedArtifact } from '../../../../../experiments/arsm-v3/learning.js';
export async function learnedScores(repo:string,ownerId:string,candidates:CandidateQuality[]){
 let registry:any;try{registry=JSON.parse(await readFile(resolve(repo,'experiments/arsm-v3/models/registry.json'),'utf8'));if(!Array.isArray(registry.models))throw Error('Invalid registry');}catch{return{ranker:'UNAVAILABLE' as const,risk:'UNAVAILABLE' as const,reason:'Chưa có registry/model hợp lệ từ đủ nhãn xác nhận.',scores:[]};}
 let ranker:LearnedArtifact|undefined,risk:LearnedArtifact|undefined;
 for(const entry of (registry.models??[]).slice().reverse()){
  if(!entry.ownerIds?.includes(ownerId)||entry.status!=='experimental-not-promoted'||!/^[a-f0-9]{64}$/u.test(entry.hash))continue;
  try{const bytes=await readFile(resolve(repo,`experiments/arsm-v3/models/${entry.hash}.json`),'utf8');if(createHash('sha256').update(bytes).digest('hex')!==entry.hash)continue;
  const model=JSON.parse(bytes) as LearnedArtifact;if(model.version!=='arsm3-learned-v1'||model.featureVersion!==FEATURE_VERSION||model.status==='fixture-only')continue;
  const heads=[model.pointwise,model.pairwise,model.risk,...Object.values(model.intentHeads??{})].filter(Boolean);if(model.kind!==entry.kind||heads.some(head=>head!.featureCount!==qualityFeatures(candidates[0]!).length||head!.weights.length!==head!.featureCount+1||head!.weights.some(w=>!Number.isFinite(w)))||model.temperature!==undefined&&(!Number.isFinite(model.temperature)||model.temperature<=0))continue;
  if(!candidates.length||!model.featureRanges||model.featureRanges.length!==qualityFeatures(candidates[0]!).length)continue;
  if(model.kind==='ranker'&&!ranker&&model.pairwise)ranker=model;if(model.kind==='risk'&&!risk&&model.risk)risk=model;
  }catch{continue;}
 }
 return{ranker:ranker?'READY' as const:'UNAVAILABLE' as const,risk:risk?'READY' as const:'UNAVAILABLE' as const,reason:ranker&&risk?'Model thử nghiệm theo phạm vi chủ đợt; chưa nghiệm thu production.':'Một hoặc nhiều model chưa đủ điều kiện/đúng quyền để inference.',scores:candidates.filter(c=>c.result!==null).map(c=>{const x=qualityFeatures(c),ranges=risk?.featureRanges??ranker?.featureRanges,ood=Boolean(ranges&&x.some((v,i)=>v<ranges[i]!.min-.05||v>ranges[i]!.max+.05));return{candidateId:c.id,rankScore:ranker?modelScore(ranker,c):undefined,riskEstimate:risk?modelScore(risk,c):undefined,hardBlocked:hardGate(c),outOfDistribution:ood,calibrationScope:'experimental-group-calibration; not production guarantee'};})};
}
