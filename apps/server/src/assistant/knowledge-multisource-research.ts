import {createHash} from 'node:crypto';
import type {KnowledgeLabel} from './knowledge-evidence-research.js';
// Research-only. Excerpts and publisher metadata are curated; hashes detect
// accidental edits, not authenticity. No remote fetch or user document writes.
export type Source={id:string;publisher:string;url:string;topic:string;version:string;quote:string;summaryVi:string;sha256:string};
export type Region={id:string;start:number;end:number;text:string;needsDecomposition:boolean};
export type Finding={sourceId:string;label:KnowledgeLabel;quote:string};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hosts:Record<string,string>={'docs.python.org':'Python','developer.mozilla.org':'MDN','ori.hhs.gov':'ORI','owl.purdue.edu':'Purdue','www.itl.nist.gov':'NIST','itl.nist.gov':'NIST','docs.yjs.dev':'Yjs'};
const payload=(s:Omit<Source,'sha256'>)=>JSON.stringify([s.id,s.publisher,s.url,s.topic,s.version,s.quote,s.summaryVi]);
export function sealSource(s:Omit<Source,'sha256'>):Source{return{...s,sha256:hash(payload(s))};}
export function validateSources(sources:readonly Source[]){
 const seen=new Set<string>();
 for(const s of sources){const u=new URL(s.url);if(u.protocol!=='https:'||u.username||u.password||u.port||hosts[u.hostname]!==s.publisher||!s.id||seen.has(s.id)||!s.quote.trim()||!s.topic||!s.version||!s.summaryVi.trim()||hash(payload(s))!==s.sha256)throw Error('INVALID_SOURCE');seen.add(s.id);}
}
export function segmentKnowledgeText(text:string):Region[]{
 if(!text.trim()||text.length>12000)throw Error('INPUT_BOUNDS');
 const out:Region[]=[];
 // Sentence segmentation preserves UTF-16 offsets and original scope.
 // No splitting on "and"/"if": a compound may have shared qualifiers.
 for(const part of new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)){
  const value=part.segment.trim();if(!value)continue;
  const start=part.index+part.segment.indexOf(value);
  out.push({id:'r'+(out.length+1),start,end:start+value.length,text:value,needsDecomposition:/[;]|\b(?:and|or)\b|(?:^|\s)(?:và|hoặc|nhưng|đồng thời|nếu|chỉ khi|trừ khi)(?=\s)/iu.test(value)});
 }
 if(out.length>40)throw Error('REGION_LIMIT');
 return out;
}
export function validateDecomposition(region:Region,raw:unknown){
 // Model proposes exact, nonoverlapping source excerpts, not paraphrases.
 // Coverage is structural only; it cannot prove atomicity or shared scope.
 if(!Array.isArray(raw)||raw.length<1||raw.length>8)return null;
 const out:{start:number;end:number;text:string}[]=[];let cursor=0;
 for(const part of raw){
  if(typeof part!=='string'||!part.trim()||part!==part.trim())return null;
  const i=region.text.indexOf(part,cursor);if(i<0||/[\p{L}\p{N}]/u.test(region.text.slice(cursor,i)))return null;
  out.push({start:region.start+i,end:region.start+i+part.length,text:part});cursor=i+part.length;
 }
 if(/[\p{L}\p{N}]/u.test(region.text.slice(cursor)))return null;
 // Shared conditions are never stripped into stand-alone propositions.
 if(out.length>1&&/(?:^|\s)(?:nếu|chỉ khi|trừ khi|khi|hoặc)(?=\s)/iu.test(region.text))return null;
 return out;
}
export function aggregateFindings(raw:unknown,sources:readonly Source[]){
 validateSources(sources);
 const result=(label:KnowledgeLabel|null,reason:string,findings:Finding[]=[])=>({label,reason,findings,independentPublishers:new Set(findings.filter(f=>f.label!=='INSUFFICIENT').map(f=>sources.find(s=>s.id===f.sourceId)!.publisher)).size,semanticProof:false as const,autoApply:false as const});
 if(!sources.length)return result('INSUFFICIENT','NO_SOURCE');
 if(!Array.isArray(raw)||raw.length!==sources.length)return result(null,'MISSING_SOURCE_DECISION');
 const findings:Finding[]=[];const seen=new Set<string>();
 for(const f of raw){
  if(!f||typeof f!=='object'||!['SUPPORTED','CONTRADICTED','INSUFFICIENT'].includes(f.label)||typeof f.quote!=='string')return result(null,'INVALID_DECISION');
  const s=sources.find(s=>s.id===f.sourceId);
  if(!s||seen.has(s.id))return result(null,'INVALID_SOURCE_ID');
  if(f.label!=='INSUFFICIENT'&&(f.quote.trim().length<8||!s.quote.includes(f.quote)))return result(null,'INVALID_QUOTE');
  if(f.label==='INSUFFICIENT'&&f.quote!=='')return result(null,'INVALID_INSUFFICIENT_QUOTE');
  seen.add(s.id);findings.push({sourceId:s.id,label:f.label,quote:f.quote});
 }
 const support=findings.some(f=>f.label==='SUPPORTED'),contra=findings.some(f=>f.label==='CONTRADICTED');
 if(support&&contra)return result('INSUFFICIENT','SOURCE_HYPOTHESES_DISAGREE',findings);
 return result(support?'SUPPORTED':contra?'CONTRADICTED':'INSUFFICIENT','SOURCE_BOUND_HYPOTHESIS',findings);
}
export function suggestCorrection(region:Region,decision:ReturnType<typeof aggregateFindings>,sources:readonly Source[]){
 if(decision.label!=='CONTRADICTED'||region.needsDecomposition)return null;
 const contradicted=decision.findings.filter(f=>f.label==='CONTRADICTED');
 const refs=sources.filter(s=>contradicted.some(f=>f.sourceId===s.id));
 if(!refs.length||new Set(refs.map(s=>s.summaryVi)).size!==1)return null;
 // Use an authored source summary, not unrestricted LLM-generated text.
 // It is a proposed replacement requiring separate verification and approval.
 return{start:region.start,end:region.end,original:region.text,replacement:refs[0]!.summaryVi,sourceIds:refs.map(s=>s.id),requiresReview:true,autoApply:false as const};
}
