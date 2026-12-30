// Research only: source-grounded frame validation and five-way relation audit.
// A substring witness proves provenance, not semantic correctness. No auto-apply.
export const relationLabels=['EQUIVALENT','NEAR','DIFFERENT','CONTRADICTION','UNKNOWN'] as const;
export type Relation=typeof relationLabels[number];
export type Frame={actor:string;predicate:string;object:string;recipient:string;quantity:string;scope:string;condition:string;modality:string;evidence:string};
export type Extraction={id:string;complete:boolean;unresolved:boolean;claims:Frame[]};
export type Pair={id:string;a:string;b:string};
export type Verdict={id:string;ab:'YES'|'NO'|'UNKNOWN';ba:'YES'|'NO'|'UNKNOWN';contradiction:boolean;unresolved:boolean;witnessA:string;witnessB:string};
const fields=['actor','predicate','object','recipient','quantity','scope','condition','modality','evidence'] as const;
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('INVALID_OBJECT');return v as Record<string,unknown>;}
export function validateExtraction(raw:unknown,inputs:readonly {id:string;text:string}[]):Map<string,Extraction>{
 const root=obj(raw);if(!Array.isArray(root.items))throw Error('INVALID_ITEMS');const result=new Map<string,Extraction>();
 for(const item of root.items){const x=obj(item),input=inputs.find(i=>i.id===x.id);if(!input||result.has(input.id)||typeof x.complete!=='boolean'||typeof x.unresolved!=='boolean'||!Array.isArray(x.claims)||x.claims.length>8)throw Error('INVALID_EXTRACTION');
  const claims=x.claims.map(c=>{const y=obj(c);if(fields.some(k=>typeof y[k]!=='string'))throw Error('INVALID_FIELD');const f=y as Frame;
   if(!f.evidence.trim()||!input.text.includes(f.evidence)||!f.predicate.trim())throw Error('UNANCHORED_CLAIM');
   // All nonempty slots must be copied verbatim from the source. They may
   // appear outside the contiguous evidence clause (e.g. a time prefix).
   if(fields.some(k=>f[k]!==''&&(!f[k].trim()||!input.text.includes(f[k]))))throw Error('UNANCHORED_SLOT');
   return f;});
  result.set(input.id,{id:input.id,complete:x.complete,unresolved:x.unresolved,claims});
 }
 return result;
}
export function validateVerdict(raw:unknown,pair:Pair):Verdict{
 const v=obj(raw);if(v.id!==pair.id||!['YES','NO','UNKNOWN'].includes(String(v.ab))||!['YES','NO','UNKNOWN'].includes(String(v.ba))||typeof v.contradiction!=='boolean'||typeof v.unresolved!=='boolean'||typeof v.witnessA!=='string'||typeof v.witnessB!=='string')throw Error('INVALID_VERDICT');
 if(!v.witnessA.trim()||!v.witnessB.trim()||!pair.a.includes(v.witnessA)||!pair.b.includes(v.witnessB))throw Error('INVALID_WITNESS');
 return v as unknown as Verdict;
}
export function relationFromVerdict(v:Verdict,a?:Extraction,b?:Extraction):{label:Relation;abstained:boolean;reason:string;autoApply:false}{
 const result=(label:Relation,abstained:boolean,reason:string)=>({label,abstained,reason,autoApply:false as const});
 if(!a||!b||!a.complete||!b.complete||!a.claims.length||!b.claims.length)return result('UNKNOWN',true,'INCOMPLETE_EXTRACTION');
 if(a.unresolved||b.unresolved||v.unresolved)return result('UNKNOWN',false,'UNRESOLVED_REFERENCE');
 if(v.ab==='UNKNOWN'||v.ba==='UNKNOWN')return result('UNKNOWN',true,'UNCERTAIN_ENTAILMENT');
 if(v.contradiction){if(v.ab==='YES'||v.ba==='YES')return result('UNKNOWN',true,'INCONSISTENT_VERDICT');return result('CONTRADICTION',false,'BOTH_DIRECTIONS_REJECTED_WITH_CONFLICT');}
 if(v.ab==='YES'&&v.ba==='YES')return result('EQUIVALENT',false,'MUTUAL_ENTAILMENT_HYPOTHESIS');
 if(v.ab==='YES'||v.ba==='YES')return result('NEAR',false,'ONE_WAY_ENTAILMENT_HYPOTHESIS');
 return result('DIFFERENT',false,'NEITHER_DIRECTION_ENTAILS');
}
