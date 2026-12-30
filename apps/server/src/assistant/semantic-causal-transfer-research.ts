import type {Relation} from './semantic-structured-research.js';
// Finite, fail-closed proposition frames. Scope is an explicit literal key;
// no world knowledge, inferred identity, implicit actor or causal exclusivity.
const norm=(s:string)=>s.normalize('NFC').trim().replace(/\s+/gu,' ').replace(/^./u,c=>c.toLocaleLowerCase('vi'));
const blocked=/(?:^|[\s,])(?:ấy|đó|này|kia|họ|nó|có thể|có lẽ|dường như|không|chưa|giả sử|nếu|trừ khi|ngoại trừ|và|hoặc|nhưng|đang|sẽ|từng|vừa)(?=$|[\s,.])/iu;
const named='[\\p{Lu}][\\p{L}\\p{M}\\p{N}-]*(?: [\\p{Lu}][\\p{L}\\p{M}\\p{N}-]*){0,3}';
const person=new RegExp('^'+named+'$','u');
const object='(?:bản vẽ|bản thảo|bản dự thảo|báo cáo|hồ sơ|tài liệu|phiếu bàn giao|phiếu xác nhận|biên bản|gói tin|tín hiệu)(?: [A-Z][A-Z0-9-]{0,10})?';
const scope='(?:trong (?:buổi duyệt|phiên thử|lượt kiểm tra) '+named+'|vào ngày \\d{2}/\\d{2}/\\d{4})';
const active=new RegExp('^('+named+') (đã )?(gửi|chuyển|bàn giao) ('+object+') (?:cho|tới) ('+named+')$','u');
const passive=new RegExp('^('+object+') (đã )?được ('+named+') (gửi|chuyển|bàn giao) (?:cho|tới) ('+named+')$','iu');
const causeScope=/^(Trong bản ghi|Theo báo cáo|Trong hồ sơ lỗi) ([\p{Lu}][\p{L}\p{M}\p{N}-]*), (.+)$/u;
const causeTerms=new Set(['mất điện','đứt cáp','cáp đứt','tràn bộ nhớ','tràn bộ đệm','cấu hình sai','lỗi bộ nhớ','máy chủ dừng','tiến trình treo','mất kết nối','tín hiệu biến mất','dữ liệu lỗi thời','dây nối hỏng','sự cố ghi tệp','lỗi phân quyền','thiết bị ngừng hoạt động']);
type Transfer={kind:'transfer';scope:string;actor:string;predicate:string;object:string;recipient:string;aspect:string};
type Cause={kind:'cause';scope:string;cause:string;effect:string};
function clean(s:string){if(!s.trim()||s.length>500||/["“”!?;:\r\n]/u.test(s)||!s.trim().endsWith('.'))return null;return s.trim().slice(0,-1);}
function transfer(s:string):Transfer|null{
 const raw=clean(s);if(!raw)return null;
 const prefix=new RegExp('^('+scope+'), (.+)$','iu').exec(raw);
 const suffix=new RegExp('^(.+) ('+scope+')$','u').exec(raw);
 if(prefix&&suffix)return null;
 const body=prefix?.[2]??suffix?.[1]??raw,sc=prefix?.[1]??suffix?.[2]??'';
 if(blocked.test(body))return null;
 const a=active.exec(body),b=passive.exec(body);if(!a&&!b)return null;
 const actor=a?a[1]!:b![3]!,recipient=a?a[5]!:b![5]!;
 if(!person.test(actor)||!person.test(recipient)||actor===recipient)return null;
 return{kind:'transfer',scope:norm(sc),actor,predicate:a?a[3]!:b![4]!,object:norm(a?a[4]!:b![1]!),recipient,aspect:(a?a[2]:b![2])?'completed':'unspecified'};
}
function causal(s:string):Cause|null{
 const raw=clean(s);if(!raw)return null;
 const scoped=causeScope.exec(raw);if(!scoped)return null;
 const body=scoped[3]!;if(blocked.test(body))return null;
 const a=/^(.+?) (?:gây ra|làm|khiến) (.+)$/u.exec(body);
 const b=/^(.+?) (?:là hệ quả của|xảy ra do|bắt nguồn từ) (.+)$/u.exec(body);
 const c=/^nguyên nhân của (.+?) là (.+)$/iu.exec(body);
 const v=a??b??c;if(!v)return null;
 const cause=norm(a?v[1]!:v[2]!),effect=norm(a?v[2]!:v[1]!);
 if(cause===effect||!causeTerms.has(cause)||!causeTerms.has(effect))return null;
 return{kind:'cause',scope:JSON.stringify([scoped[1],scoped[2]]),cause,effect};
}
export function compareCausalTransfer(a:string,b:string):{relation:Relation;source:string}|null{
 const x=transfer(a)??causal(a),y=transfer(b)??causal(b);
 if(!x||!y||x.kind!==y.kind)return null;
 // Opposite causal directions are different propositions, not necessarily
 // contradictions. Feedback loops can contain both directions.
 if(x.kind==='cause'&&y.kind==='cause'){
  if(x.scope!==y.scope)return null;
  return{relation:x.cause===y.cause&&x.effect===y.effect?'EQUIVALENT':'DIFFERENT',source:'BOUNDED_CAUSAL_FRAME'};
 }
 if(x.kind==='transfer'&&y.kind==='transfer'){
  if(x.scope!==y.scope||x.aspect!==y.aspect||x.predicate!==y.predicate)return null;
  return{relation:x.actor===y.actor&&x.object===y.object&&x.recipient===y.recipient?'EQUIVALENT':'DIFFERENT',source:'BOUNDED_TRANSFER_FRAME'};
 }
 return null;
}
