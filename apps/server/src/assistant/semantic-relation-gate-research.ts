import {compareBoundQuantities} from './semantic-quantity-binding-research.js';
import type {Relation} from './semantic-structured-research.js';
// A conservative research gate, NOT an unrestricted semantic proof.
// Explicit reference warnings do not resolve the referent.
const unresolved=/(?:^|[\s,;])(?:người ấy|người đó|người này|nhóm ấy|nhóm đó|nhóm này|tổ ấy|tổ đó|tổ này|bản ghi ấy|bản ghi đó|bản ghi này|biên bản ấy|biên bản đó|biên bản này|tài liệu ấy|tài liệu đó|tài liệu này|quy chế ấy|quy chế đó|quy chế này|đối tượng ấy|đối tượng đó|đối tượng này|họ|nó|anh ấy|cô ấy|điều vừa nêu|vừa được nhắc)(?=$|[\s,.!?;:])/iu;
const norm=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').trim().replace(/\s+/gu,' ');
// Restrict to explicit binary implications in one named policy.
// No propagation of scope, no assumed converse, no world knowledge.
function condition(s:string){
 const m=/^(?:Theo quy chế|Quy chế) ([\p{L}\p{N}-]+)(?:,| quy định| coi) ([^,;.!?]+?) là điều kiện (cần và đủ|cần|đủ) để ([^,;.!?]+?)\.?$/u.exec(s.trim());
 if(!m||unresolved.test(s)||/(?:không|chưa|có thể|ngoại trừ|trừ khi|hoặc)/iu.test(m[2]!+' '+m[4]!))return null;
 const a=norm(m[2]!),b=norm(m[4]!);
 if(a===b)return null;
 const scope=norm(m[1]!);
 const ab=JSON.stringify([scope,a,b]),ba=JSON.stringify([scope,b,a]);
 return new Set(m[3]==='cần và đủ'?[ab,ba]:m[3]==='cần'?[ba]:[ab]);
}
export function compareExplicitConditions(a:string,b:string){
 const x=condition(a),y=condition(b);
 if(!x||!y)return null;
 const subset=(p:Set<string>,q:Set<string>)=>[...p].every(k=>q.has(k));
 const xy=subset(x,y),yx=subset(y,x);
 return xy&&yx?'EQUIVALENT':xy||yx?'NEAR':'DIFFERENT';
}
export function gateResearchRelation(a:string,b:string,hypothesis:Relation|null){
 const out=(label:Relation|null,source:string,semanticProof:boolean)=>({label,source,semanticProof,autoApply:false as const});
 if(!a.trim()||!b.trim()||a.length>3000||b.length>3000)return out(null,'INVALID_INPUT',false);
 if(unresolved.test(a)||unresolved.test(b))return out('UNKNOWN','EXPLICIT_REFERENCE_WARNING',false);
 const quantity=compareBoundQuantities(a,b);
 if(quantity.relation!=='UNKNOWN')return out(quantity.relation,'BOUNDED_QUANTITY_GRAMMAR',true);
 const logical=compareExplicitConditions(a,b);
 if(logical)return out(logical,'BOUNDED_IMPLICATION_GRAMMAR',true);
 // Do not convert a same-model hypothesis into an equivalence proof.
 if(hypothesis==='EQUIVALENT')return out(null,'UNPROVED_EQUIVALENCE',false);
 return out(hypothesis,'MODEL_HYPOTHESIS_ONLY',false);
}
