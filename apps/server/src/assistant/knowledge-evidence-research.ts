import {createHash} from 'node:crypto';
// Curated snapshots only; a matching quote establishes provenance, not entailment.
export type Evidence={id:string;url:string;title:string;version:string;retrieved:string;quote:string;aliases:string[];sha256:string};
export type KnowledgeLabel='SUPPORTED'|'CONTRADICTED'|'INSUFFICIENT';
export type KnowledgeDecision={label:KnowledgeLabel|null;sourceId:string|null;reason:string;verifiedQuote:string|null;autoApply:false;semanticProof:false};
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const norm=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').trim();
export function sealEvidence(x:Omit<Evidence,'sha256'>):Evidence{return{...x,sha256:hash(JSON.stringify([x.id,x.url,x.title,x.version,x.retrieved,x.quote,x.aliases]))};}
export function validateCatalog(entries:readonly Evidence[]){
 const ids=new Set<string>();
 for(const e of entries){
  const u=new URL(e.url);
  if(u.protocol!=='https:'||u.username||u.password||!['www.rfc-editor.org','www.postgresql.org','developer.mozilla.org','docs.yjs.dev','git-scm.com','docs.python.org'].includes(u.hostname)||!e.id||ids.has(e.id)||!e.quote.trim()||!e.version||!e.retrieved||!e.aliases.length||e.aliases.some(a=>!a.trim())||sealEvidence(e).sha256!==e.sha256)throw Error('INVALID_EVIDENCE_CATALOG');
  ids.add(e.id);
 }
}
export function retrieveEvidence(claim:string,entries:readonly Evidence[]){
 validateCatalog(entries);const s=norm(claim);
 // Topic matching only; no semantic support inferred from lexical overlap.
 return entries.map(e=>({e,score:e.aliases.filter(a=>s.includes(norm(a))).length})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.e.id.localeCompare(b.e.id)).slice(0,3).map(x=>x.e);
}
export function checkKnowledgeDecision(raw:unknown,id:string,evidence:readonly Evidence[]):KnowledgeDecision{
 const out=(label:KnowledgeLabel|null,reason:string,sourceId:string|null=null,verifiedQuote:string|null=null):KnowledgeDecision=>({label,reason,sourceId,verifiedQuote,autoApply:false,semanticProof:false});
 if(!evidence.length)return out('INSUFFICIENT','NO_RETRIEVED_EVIDENCE');
 validateCatalog(evidence);
 if(!raw||typeof raw!=='object')return out(null,'INVALID_OUTPUT');
 const r=raw as Record<string,unknown>;
 if(r.id!==id||!['SUPPORTED','CONTRADICTED','INSUFFICIENT'].includes(String(r.label)))return out(null,'INVALID_OUTPUT');
 if(r.label==='INSUFFICIENT')return out('INSUFFICIENT','MODEL_REPORTS_INSUFFICIENT');
 const e=evidence.find(e=>e.id===r.sourceId);
 if(!e||typeof r.quote!=='string'||r.quote.trim().length<8||!e.quote.includes(r.quote))return out(null,'INVALID_SOURCE_OR_QUOTE');
 return out(r.label as KnowledgeLabel,'SOURCE_BOUND_MODEL_HYPOTHESIS',e.id,r.quote);
}
