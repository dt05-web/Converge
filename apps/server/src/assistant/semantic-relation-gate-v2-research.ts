import {gateResearchRelation} from './semantic-relation-gate-research.js';
import {compareCausalTransfer} from './semantic-causal-transfer-research.js';
import type {Relation} from './semantic-structured-research.js';
export function gateResearchRelationV2(a:string,b:string,hypothesis:Relation|null){
 const baseline=gateResearchRelation(a,b,hypothesis);
 if(baseline.source==='INVALID_INPUT'||baseline.source==='EXPLICIT_REFERENCE_WARNING'||baseline.semanticProof)return baseline;
 const frame=compareCausalTransfer(a,b);
 return frame?{label:frame.relation,source:frame.source,semanticProof:true,autoApply:false as const}:baseline;
}
