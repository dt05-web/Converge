/** Finite claim grammar for explicit Vietnamese action statements.
 * No implicit coreference, no world knowledge, no proof for unparsed clauses.
 * Active/passive equivalence requires an explicit agent in both sentences.
 * Time/condition are literal scope keys, not interpreted calendars or rules. */
type Status='planned'|'completed'|'not-yet'|'negated';
export type ActionClaim={actor:string;action:string;object:string;status:Status;time?:string;condition?:string;continuing?:true};
const actor='(?:[Nn]hóm(?: nghiên cứu| kiểm thử| khảo sát| phát triển| [A-Z][0-9]?)?|[Hh]ội đồng|[Bb]an quản lý|[Hh]ệ thống)';
const action='(?:công bố|phê duyệt|kiểm tra|kiểm thử|khảo sát|thu thập|lưu|xóa|triển khai|hoàn thành|gửi)';
const state='(?:dự kiến|đã|chưa|không)';
const object='[\\p{L}\\p{M}\\p{N} -]{2,100}';
const active=new RegExp('^('+actor+') ('+state+') ('+action+') ('+object+')$','u');
const passive=new RegExp('^('+object+') ('+state+') được ('+actor+') ('+action+')$','u');
const resultative=new RegExp('^('+actor+') (thu thập|hoàn thành) được (\\d+ (?:phiếu|mẫu|mô-đun|hồ sơ|tài liệu))$','u');
const lowerFirst=(s:string)=>/^(?:Kết quả|Báo cáo|Bản báo cáo|Tài liệu|Hồ sơ|Dữ liệu|Bản sao|Phiếu|Mẫu|Biên bản|Kế hoạch|Mô-đun|Đề cương)(?:$| )/u.test(s)?s.charAt(0).toLocaleLowerCase('vi')+s.slice(1):s;
const canonicalActor=(s:string)=>s.charAt(0).toLocaleUpperCase('vi')+s.slice(1);
const status=(s:string):Status=>s==='dự kiến'?'planned':s==='đã'?'completed':s==='chưa'?'not-yet':'negated';
const unsafe=/(?:^|\s)(?:nếu|khi|chỉ|trừ|ngoại trừ|nhưng|vì|hoặc|và|rồi|sau|trước|đang|từng|mọi|tất cả|khoảng|hơn|ít nhất|tối đa|không quá|này|đó|kia|cũng|bởi|được|bị|dự kiến|đã|chưa|không)(?:$|\s)/iu;
const objectHead=/^(?:kết quả|báo cáo|bản báo cáo|tài liệu|hồ sơ|dữ liệu|bản sao|phiếu|mẫu|biên bản|kế hoạch|mô-đun|đề cương|\d+ (?:phiếu|mẫu|mô-đun|hồ sơ|tài liệu))(?:$| )/u;
function parseClause(s:string):ActionClaim|null{
 let normalized=s.normalize('NFC').trim().replace(/[ \t]+/gu,' ');
 const scope:{time?:string;condition?:string;continuing?:true}={};
 // Literal, bounded prefixes only. Never propagate scope across clauses.
 const time=/^[Nn]ăm ([12]\d{3}), (.+)$/u.exec(normalized);
 if(time){scope.time=time[1]!;normalized=time[2]!;}
 const condition=/^([Nn]ếu|[Cc]hỉ khi) (được phê duyệt|có giấy phép|có chữ ký|có kết nối mạng), (.+)$/u.exec(normalized);
 if(condition){
  scope.condition=condition[1]!.toLocaleLowerCase('vi')+' '+condition[2]!;
  normalized=condition[3]!;
 }
 const continued=new RegExp('^('+actor+') vẫn chưa ','u').exec(normalized);
 if(continued){scope.continuing=true;normalized=continued[1]!+' chưa '+normalized.slice(continued[0].length);}
 const result=resultative.exec(normalized);
 if(result)return {actor:canonicalActor(result[1]!),action:result[2]!,object:result[3]!,status:'completed',...scope};
 const a=active.exec(normalized),p=passive.exec(normalized);
 if(!a&&!p)return null;
 const claim:ActionClaim=a?{actor:canonicalActor(a[1]!),status:status(a[2]!),action:a[3]!,object:a[4]!}:{actor:canonicalActor(p![3]!),status:status(p![2]!),action:p![4]!,object:lowerFirst(p![1]!)};
 if(unsafe.test(claim.object)||!objectHead.test(claim.object))return null;
 // “được” without agent, a permission reading, and adverse “bị” remain unknown.
 if(p&&claim.status!=='completed'&&claim.status!=='not-yet')return null;
 return {...claim,...scope};
}
export function parseActionClaims(text:string):ActionClaim[]|null{
 if(!text.trim()||text.length>3600||/["“”\x60:!?<>]/u.test(text)||!/[.;]\s*$/u.test(text))return null;
 // Explicit actor on each joined clause; never split a scoped sentence whose
 // time/condition could apply to the entire coordination.
 const coordinated=new RegExp(', (?:và )?(?='+actor+' (?:'+state+' |vẫn chưa |(?:thu thập|hoàn thành) được ))','gu');
 const sentences=text.trim().slice(0,-1).split(/[.;]\s+/u);
 if(sentences.some(c=>!c.trim()||/[.;]/u.test(c)))return null;
 const clauses:string[]=[];
 for(const sentence of sentences){
  if(/^(?:[Nn]ăm |[Nn]ếu |[Cc]hỉ khi )/u.test(sentence)){clauses.push(sentence);continue;}
  clauses.push(...sentence.split(coordinated));
 }
 if(!clauses.length||clauses.length>30)return null;
 const parsed=clauses.map(parseClause);
 return parsed.every((x):x is ActionClaim=>x!==null)?parsed:null;
}
const key=(c:ActionClaim)=>JSON.stringify([c.actor,c.action,c.object,c.status,c.time??null,c.condition??null]);
const binding=(c:ActionClaim)=>JSON.stringify([c.actor,c.action,c.object,c.time??null,c.condition??null]);
export function compareActionClaims(source:string,candidate:string){
 const a=parseActionClaims(source),b=parseActionClaims(candidate);
 if(!a||!b)return {status:'UNKNOWN' as const,missing:0,added:0};
 const counts=(facts:ActionClaim[],withAspect=false)=>{const m=new Map<string,number>();for(const c of facts){const k=key(c)+(withAspect?(c.continuing?'|continued':'|plain'):'');m.set(k,(m.get(k)??0)+1);}return m;};
 const x=counts(a),y=counts(b);
 const missing=[...x].reduce((n,[k,v])=>n+Math.max(0,v-(y.get(k)??0)),0);
 const added=[...y].reduce((n,[k,v])=>n+Math.max(0,v-(x.get(k)??0)),0);
 if(missing||added)return {status:'DIFFERENT_PARSED_ACTIONS' as const,missing,added};
 // “vẫn chưa” preserves core negative status but introduces a persistence
 // nuance; a difference in that qualifier needs review, not equivalence.
 const xa=counts(a,true),ya=counts(b,true);
 if([...xa].some(([k,v])=>ya.get(k)!==v))return {status:'UNKNOWN' as const,missing:0,added:0};
 return {status:'MATCH_PARSED_ACTIONS' as const,missing:0,added:0};
}
export function inspectActionConsistency(text:string){
 const claims=parseActionClaims(text);
 if(!claims)return {status:'UNKNOWN' as const,conflicts:[] as {first:number;second:number;kind:'OPPOSITE_STATUS'}[]};
 const conflicts:{first:number;second:number;kind:'OPPOSITE_STATUS'}[]=[];
 for(let i=0;i<claims.length;i++)for(let j=i+1;j<claims.length;j++){
  const a=claims[i]!,b=claims[j]!;
  if(binding(a)!==binding(b))continue;
  if((a.status==='completed'&&b.status==='not-yet')||(a.status==='not-yet'&&b.status==='completed'))conflicts.push({first:i,second:j,kind:'OPPOSITE_STATUS'});
 }
 // Even within one year, different unstated dates may explain a difference.
 return {status:conflicts.length?'REVIEW_REQUIRED' as const:'NO_CONFLICT_IN_PARSED_ACTIONS' as const,conflicts};
}
