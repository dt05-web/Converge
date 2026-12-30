import {gateResearchRelationV2} from './semantic-relation-gate-v2-research.js';
import {compareTimedStatus} from './semantic-timed-status-research.js';
import type {Relation} from './semantic-structured-research.js';
export function gateResearchRelationV3(a:string,b:string,hypothesis:Relation|null){
 const base=gateResearchRelationV2(a,b,hypothesis);
 if(base.semanticProof||base.source==='INVALID_INPUT'||base.source==='EXPLICIT_REFERENCE_WARNING')return base;
 const label=compareTimedStatus(a,b);
 return label?{label,source:'BOUNDED_SAME_CUTOFF_STATUS',semanticProof:true,autoApply:false as const}:base;
}
