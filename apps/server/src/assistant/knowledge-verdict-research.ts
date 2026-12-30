import type {KnowledgeLabel} from './knowledge-evidence-research.js';
// Research protocol: model selects a supplied excerpt; it cannot invent a quote.
// The stored full excerpt is provenance, not a proof of entailment.
export type KnowledgeExcerpt={id:string;quote:string;url:string};
export function validateIndexedVerdict(raw:unknown,id:string,sources:readonly KnowledgeExcerpt[]){
 const out=(label:KnowledgeLabel|null,reason:string,source:KnowledgeExcerpt|null=null)=>({label,reason,source,semanticProof:false as const,autoApply:false as const});
 if(new Set(sources.map(s=>s.id)).size!==sources.length||sources.some(s=>!s.id||!s.quote.trim()||!s.url.startsWith('https://')))return out(null,'INVALID_SOURCE_CATALOG');
 if(!sources.length)return out('INSUFFICIENT','NO_SOURCE');
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return out(null,'INVALID_OUTPUT');
 const v=raw as Record<string,unknown>;
 if(v.id!==id||typeof v.entails!=='boolean'||typeof v.refutes!=='boolean'||!Number.isInteger(v.sourceIndex))return out(null,'INVALID_FIELDS');
 if(v.entails&&v.refutes)return out(null,'CONFLICTING_VERDICT');
 // An unused reference is discarded, not trusted or displayed.
 if(!v.entails&&!v.refutes)return out('INSUFFICIENT',v.sourceIndex===0?'NEITHER':'NEITHER_DISCARDED_REFERENCE');
 const index=Number(v.sourceIndex);
 if(index<1||index>sources.length)return out(null,'INVALID_SOURCE_INDEX');
 return out(v.entails?'SUPPORTED':'CONTRADICTED','SOURCE_SELECTED_HYPOTHESIS',sources[index-1]!);
}
