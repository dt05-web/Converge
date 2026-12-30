import {canonicalQuantity} from '../lab/hybrid/facts.js';
import type {BoundExtraction,Span} from './semantic-span-research.js';
// Narrow assertion grammar: only independent, explicitly bound clauses.
// Quantities are never matched merely by their presence in the same document.
export type QuantityFact={subject:Span;predicate:Span;quantity:Span;scope:Span|null;condition:Span|null;value:string;unit:string;clause:Span};
const unit='nguời dùng|người dùng|người|hồ sơ|tài liệu|mẫu|phiếu|giây|phút|giờ|ngày|kg|gam|km|mét|lít|ml|%';
const numeric='\\d+(?:[.,]\\d{1,4})?';
const pattern=new RegExp('^(?:(Năm \\d{4}|Trong đợt khảo sát tháng \\d{1,2}|Trong phạm vi [^,;]+), )?(?:(Nếu [^,;]+), )?(.+?) (có|gồm|đạt|nặng|chứa|có hiệu lực trong|được lưu trong) ('+numeric+') ?('+unit+')$','du');
const allowedCount=new Set(['người dùng','người','hồ sơ','tài liệu','mẫu','phiếu']);
const unknown=/(?:^|\s)(?:họ|nó|ấy|đó|này|kia|hoặc|và|không|chưa|khoảng|ít nhất|tối đa|hơn|gần|theo|có thể|giả sử)(?:$|\s)/iu;
function makeSpan(s:string,start:number,end:number):Span{return{start,end,text:s.slice(start,end)};}
function qty(value:string,u:string){
 if(allowedCount.has(u)){if(!/^\d+$/u.test(value))return null;return{value:BigInt(value).toString(),unit:u};}
 return canonicalQuantity(value,u);
}
export function parseBoundQuantities(source:string):QuantityFact[]|null{
 if(!source.trim()||source.length>3000||/["“”!?]/u.test(source))return null;
 const facts:QuantityFact[]=[];
 // A decimal period is not a clause boundary. No shared-scope propagation.
 const chunks=source.matchAll(/(?:\d\.\d|[^.;\r\n]|\.(?=\d))+(?:[.;]|$)/gu);
 let consumed=0;
 for(const c of chunks){
  const start=c.index!,raw=c[0];
  if(source.slice(consumed,start).trim())return null;consumed=start+raw.length;
  const text=raw.trim().replace(/[.;]$/u,'').trim(),offset=start+raw.indexOf(text);
  if(!text)return null;
  const m=pattern.exec(text);if(!m?.indices)return null;
  if(unknown.test(m[3]!)||m[1]&&unknown.test(m[1])||m[2]&&unknown.test(m[2]))return null;
  const get=(i:number)=>{const p=m.indices![i];return p?makeSpan(source,offset+p[0],offset+p[1]):null;};
  const val=qty(m[5]!,m[6]!);if(!val)return null;
  const p=m.indices[5]!,q=m.indices[6]!;
  if((m[4]==='có hiệu lực trong'||m[4]==='được lưu trong')&&val.unit!=='giây')return null;
  if(m[4]==='nặng'&&val.unit!=='gam')return null;
  const clause=makeSpan(source,offset,offset+text.length);
  facts.push({subject:get(3)!,predicate:get(4)!,scope:get(1),condition:get(2),quantity:makeSpan(source,offset+p[0],offset+q[1]),value:val.value,unit:val.unit,clause});
 }
 if(source.slice(consumed).trim()||!facts.length)return null;
 return facts;
}
const norm=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').trim();
const key=(f:QuantityFact)=>JSON.stringify([norm(f.subject.text),norm(f.predicate.text),f.scope?norm(f.scope.text):null,f.condition?norm(f.condition.text):null,f.unit]);
const identity=(f:QuantityFact)=>JSON.stringify([key(f),f.value]);
export function compareBoundQuantities(a:string,b:string){
 const x=parseBoundQuantities(a),y=parseBoundQuantities(b);
 const out=(relation:'EQUIVALENT'|'NEAR'|'DIFFERENT'|'CONTRADICTION'|'UNKNOWN',reason:string)=>({relation,reason,autoApply:false as const});
 if(!x||!y)return out('UNKNOWN','OUTSIDE_EXPLICIT_GRAMMAR');
 const conflict=(p:QuantityFact[],q:QuantityFact[])=>p.some(f=>q.some(g=>key(f)===key(g)&&f.value!==g.value));
 if(conflict(x,x)||conflict(y,y))return out('UNKNOWN','INTERNAL_CONFLICT');
 if(conflict(x,y))return out('CONTRADICTION','SAME_BINDING_DIFFERENT_EXACT_VALUE');
 const xx=x.map(identity).sort(),yy=y.map(identity).sort();
 if(JSON.stringify(xx)===JSON.stringify(yy))return out('EQUIVALENT','SAME_BOUND_FACT_MULTISET');
 const subset=(p:string[],q:string[])=>{const left=q.slice();return p.every(k=>{const i=left.indexOf(k);if(i<0)return false;left.splice(i,1);return true;});};
 if(xx.length!==yy.length&&(subset(xx,yy)||subset(yy,xx)))return out('NEAR','STRICT_BOUND_FACT_INCLUSION');
 return out('DIFFERENT','DIFFERENT_BINDING');
}
function contains(container:Span|null,inner:Span|null){return inner===null?container===null:!!container&&container.start<=inner.start&&container.end>=inner.end;}
export function auditQuantityBinding(source:string,extraction:BoundExtraction){
 const facts=parseBoundQuantities(source);
 if(!facts)return{status:'UNKNOWN',reason:'OUTSIDE_EXPLICIT_GRAMMAR',matched:0,total:null,autoApply:false};
 const used=new Set<number>();const findings=facts.map(f=>{
  // Every slot must refer to the same clause, not just the same numbers.
  const i=extraction.claims.findIndex((c,i)=>!used.has(i)&&c.polarity==='POSITIVE'&&c.modality==='ASSERTION'&&contains(c.subject,f.subject)&&contains(c.predicate,f.predicate)&&contains(c.quantity??c.object,f.quantity)&&contains(c.scope,f.scope)&&contains(c.condition,f.condition)&&[c.subject,c.predicate,c.quantity??c.object,c.scope,c.condition].every(s=>!s||(s.start>=f.clause.start&&s.end<=f.clause.end&&source.slice(s.start,s.end)===s.text))&&contains(c.evidence,f.clause));
  if(i>=0)used.add(i);
  return{subject:f.subject.text,value:f.value,unit:f.unit,matched:i>=0,claimIndex:i>=0?i:null};
 });
 const matched=findings.filter(f=>f.matched).length;
 return{status:matched===facts.length&&used.size===extraction.claims.length&&extraction.status==='COMPLETE'?'MATCH_SCOPED_QUANTITIES':'INCOMPLETE_OR_MISBOUND',matched,total:facts.length,findings,autoApply:false};
}
