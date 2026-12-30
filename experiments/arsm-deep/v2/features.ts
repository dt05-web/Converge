import type { CandidateQuality } from '@converge/shared';
import { deepFeatures as previousFeatures,featureNames as previousNames } from '../features.js';
import { composeSnapshotOperations,operationKey } from '../../../packages/shared/src/merge/operation-ai.js';
export const DEEP_FEATURE_VERSION='deep-structural-span-inference-v2';
const additions=['matches-unambiguous-composition','composition-node-overlap','composition-block-count-match','composition-ordered-nodes','composition-unsupported-node-fraction'];
export function deepFeatures(c:CandidateQuality,round:1|2|3=3){
 const base=previousFeatures(c,2);if(round===1)return base;
 const expected=composeSnapshotOperations(c.richInput.base,c.richInput.source,c.richInput.target).result,expectedNodes=expected?.content??[],actual=c.result?.content??[],keys=expectedNodes.map(operationKey),other=actual.map(operationKey),match=Number(expected!==null&&operationKey(expected)===operationKey(c.result)),overlap=keys.filter(k=>other.includes(k)).length/Math.max(1,keys.length),ordered=keys.filter((k,i)=>other[i]===k).length/Math.max(1,keys.length),unsupported=other.filter(k=>!keys.includes(k)).length/Math.max(1,other.length),signals=[match,expected?overlap:0,Number(expected!==null&&keys.length===other.length),expected?ordered:0,expected?unsupported:0];
 return round===2?[...base,...signals]:[...base,...signals,match*(1-c.riskFeatures.uncertainty),overlap*(1-unsupported),ordered*(1-c.riskFeatures.informationLoss)];
}
export function featureNames(round:1|2|3){return[...previousNames(2),...round>1?additions:[],...round===3?['composition-certainty-interaction','coverage-unsupported-interaction','ordered-operation-interaction']:[]];}
