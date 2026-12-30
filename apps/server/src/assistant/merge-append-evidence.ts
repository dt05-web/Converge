import {additiveContract,checkAdditiveCandidate,type AdditiveContract} from '../merge/ai/additive-synthesis.js';

/** Reuse the existing literal append verifier. These are snapshot hypotheses,
 * not semantic labels, author intent, or permission to apply a merge. */
export function mergeAppendEvidence(group:unknown,allowedIds:readonly string[]=[]){
 const contracts=new Map<string,AdditiveContract>(),hints:{regionId:string;draft:string;semanticStatus:'UNKNOWN';requiresReview:true}[]=[];
 if(!group||typeof group!=='object'||!Array.isArray((group as {regions?:unknown}).regions))return{contracts,hints};
 const regions=(group as {regions:unknown[]}).regions;
 if(regions.length>12)return{contracts,hints};
 const seen=new Set<string>();let characters=0;
 for(const raw of regions){
  if(!raw||typeof raw!=='object')continue;
  const region=raw as Record<string,unknown>,id=region.regionId;
  if(typeof id!=='string'||!allowedIds.includes(id)||seen.has(id))return{contracts:new Map<string,AdditiveContract>(),hints:[]};
  seen.add(id);
  // Scoped merge already supplies its own synthesis evidence and repair budget.
  if(region.additiveEvidence||region.coordinatedEvidence||region.independentComposition)continue;
  const v=(region.versions&&typeof region.versions==='object'?region.versions:region) as Record<string,unknown>;
  if(typeof v.base!=='string'||typeof v.source!=='string'||typeof v.target!=='string'||[v.base,v.source,v.target].some(t=>t.length>3000))continue;
  const contract=additiveContract(v.base,v.source,v.target);if(!contract||contract.conflicts.length)continue;
  const draft=contract.base+' '+contract.evidence.map(e=>e.text).join(' ');
  if(!checkAdditiveCandidate(contract,draft).ok||characters+draft.length>1800)continue;
  characters+=draft.length;contracts.set(id,contract);hints.push({regionId:id,draft,semanticStatus:'UNKNOWN',requiresReview:true});
 }
 return{contracts,hints};
}

export function validAppendEdits(contracts:ReturnType<typeof mergeAppendEvidence>['contracts'],edits:readonly {regionId:string;text:string}[]){
 return [...contracts.keys()].every(id=>edits.some(edit=>edit.regionId===id))&&edits.every(edit=>{const contract=contracts.get(edit.regionId);return !contract||checkAdditiveCandidate(contract,edit.text).ok;});
}
