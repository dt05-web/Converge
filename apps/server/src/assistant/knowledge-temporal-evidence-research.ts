import type {KnowledgeLabel} from './knowledge-evidence-research.js';
import {createHash} from 'node:crypto';
export type EmpiricalRecord={id:string;experiment:string;runtime:string;scope:string;metric:string;value:number;unit:string;observedAt:string;artifactHash:string;sha256:string};
export type EmpiricalQuery=Pick<EmpiricalRecord,'experiment'|'runtime'|'scope'|'metric'|'unit'> & {value:number};
const digest=(x:string)=>createHash('sha256').update(x).digest('hex');
const body=(r:Omit<EmpiricalRecord,'sha256'>)=>JSON.stringify([r.id,r.experiment,r.runtime,r.scope,r.metric,r.value,r.unit,r.observedAt,r.artifactHash]);
export function sealEmpirical(r:Omit<EmpiricalRecord,'sha256'>):EmpiricalRecord{return{...r,sha256:digest(body(r))};}
export function retrieveEmpirical(query:EmpiricalQuery,records:readonly EmpiricalRecord[]){
 const result=(label:KnowledgeLabel,reason:string,evidence:EmpiricalRecord|null=null)=>({label,reason,evidence,autoApply:false as const});
 const keys=['experiment','runtime','scope','metric','unit'] as const;
 if(!Number.isFinite(query.value)||keys.some(k=>typeof query[k]!=='string'||!query[k].trim()))return result('INSUFFICIENT','INVALID_QUERY');
 if(records.some(r=>!Number.isFinite(r.value)||!r.id||!r.observedAt||!/^[a-f0-9]{64}$/.test(r.artifactHash)||sealEmpirical(r).sha256!==r.sha256)||new Set(records.map(r=>r.id)).size!==records.length)return result('INSUFFICIENT','INVALID_CATALOG');
 const matches=records.filter(r=>keys.every(k=>r[k]===query[k]));
 if(!matches.length)return result('INSUFFICIENT','NO_MATCHING_RECORD');
 if(new Set(matches.map(r=>r.value)).size!==1)return result('INSUFFICIENT','CONFLICTING_RECORDS');
 const evidence=matches[0]!;
 return result(evidence.value===query.value?'SUPPORTED':'CONTRADICTED','EXACT_SCOPED_MEASUREMENT',evidence);
}
// Narrow documentation entailment for default-expression evaluation, not
// mutable default object contents, repeated definitions, or arbitrary Python.
export function defaultExpressionTiming(claim:string){
 const text=claim.normalize('NFC').trim().replace(/[.!?]$/u,'');
 const head=/^(?:Trong )?Python 3\.12\s+/iu;
 if(!head.test(text))return null;
 const rest=text.replace(head,'');
 const target='(?:giá trị (?:đối số )?mặc định|biểu thức (?:đối số )?mặc định)';
 const wrong=new RegExp('^(?:tái tính|tính lại|đánh giá lại) '+target+' (?:ở |sau )?mỗi lần gọi hàm$','iu');
 const right=new RegExp('^(?:tính|đánh giá) '+target+' (?:chỉ )?một lần khi định nghĩa hàm$','iu');
 const label=wrong.test(rest)?'CONTRADICTED':right.test(rest)?'SUPPORTED':null;
 if(!label)return null;
 return{label,sourceUrl:'https://docs.python.org/3.12/reference/compound_stmts.html',reason:'BOUNDED_DEFAULT_EXPRESSION_TIMING',autoApply:false as const};
}
