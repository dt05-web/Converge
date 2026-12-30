// Finite hypothetical permission-rule interpreter. No general NLP, no
// application authorization, no real-world legal interpretation. The stated
// rules and observations are the only premises; unknown stays unknown.
type Truth='ALLOWED'|'DENIED'|'UNKNOWN';
type Relation='SUFFICIENT'|'NECESSARY'|'EQUIVALENT';
type Literal={key:string;positive:boolean};
export type PermissionProof={subject:string;action:string;relation:Relation;conditions:Literal[];observed:Literal[];conclusion:Truth;possibleWorlds:number};
const normalize=(s:string)=>s.normalize('NFC').trim().replace(/[ \t]+/gu,' ');
const lower=(s:string)=>normalize(s).toLocaleLowerCase('vi');
function literal(text:string,subject:string):Literal|null{
 const prefix=subject+' ';
 if(!lower(text).startsWith(lower(subject)+' '))return null;
 const rest=normalize(text.slice(prefix.length));
 // Conditions are atomic, positive or explicitly negated, with a deliberately
 // restricted predicate grammar. Do not guess meanings of aliases or pronouns.
 const m=/^(không )?(có|đã|là|bị|đang) ([\p{L}\p{M}\d -]{1,80})$/iu.exec(rest);
 if(!m)return null;
 const object=lower(m[3]!);
 if(/\b\d{5,}\b/u.test(object)||/(?:^| )(?:và|hoặc|hay|trừ|nếu|khi|thì|chỉ|mới|không|chưa|mọi|tất cả|bất kỳ|ít nhất|tối đa|đồng thời|nhưng|vì|mà|còn|tuy nhiên|ngoại lệ)(?: |$)/iu.test(object==='đình chỉ'?'dinhchi':object))return null;
 return{key:lower(m[2]!+' '+m[3]!),positive:!m[1]};
}
export function provePermissionRule(request:string):PermissionProof|null{
 if(request.length>1200||/["“”\x60\r\n;:]/u.test(request.replace(/^(?:Giả sử|Theo quy tắc sau): /u,'')))return null;
 const s=normalize(request).replace(/^(?:Giả sử|Theo quy tắc sau): /u,'');
 const parts=s.split(/\.\s+/u);
 if(parts.length<3||parts.length>4)return null;
 const q=/^([\p{L}\p{M}]{1,20}) có được ([\p{L}\p{M}\d -]{2,80}) không\?$/iu.exec(parts.at(-1)!);
 if(!q)return null;
 const subject=q[1]!,action=normalize(q[2]!);
 if(/(?:^| )(?:và|hoặc|hay|trừ|nếu|khi|thì|chỉ|mới|không|chưa)(?: |$)/iu.test(action))return null;
 const rule=parts[0]!;
 let relation:Relation,condition:string,consequence:string;
 const nec=/^Chỉ khi (.+) thì (.+)$/iu.exec(rule),suf=/^Nếu (.+) thì (.+)$/iu.exec(rule),iff=/^(.+) khi và chỉ khi (.+)$/iu.exec(rule);
 if(nec){relation='NECESSARY';condition=nec[1]!;consequence=nec[2]!.replace(/ mới được /iu,' được ');}
 else if(suf){relation='SUFFICIENT';condition=suf[1]!;consequence=suf[2]!;}
 else if(iff){relation='EQUIVALENT';condition=iff[2]!;consequence=iff[1]!;}
 else return null;
 if(lower(consequence)!==lower(subject+' được '+action))return null;
 const conditions=condition.split(/ và /iu).map(t=>literal(t,subject));
 if(conditions.length<1||conditions.length>2||conditions.some(x=>x===null))return null;
 const cs=conditions as Literal[],observed=parts.slice(1,-1).map(t=>literal(t,subject));
 if(observed.some(x=>x===null))return null;
 const facts=observed as Literal[],keys=[...new Set(cs.map(x=>x.key))];
 if(keys.length!==cs.length||facts.some(x=>!keys.includes(x.key))||new Set(facts.map(x=>x.key)).size!==facts.length)return null;
 const permitted=new Set<boolean>();let possibleWorlds=0;
 for(let mask=0;mask<2**keys.length;mask++){
  const value=(x:Literal)=>Boolean(mask&(1<<keys.indexOf(x.key)))===x.positive;
  if(!facts.every(value))continue;
  const antecedent=cs.every(value);
  for(const allowed of [false,true]){
   if((relation==='SUFFICIENT'||relation==='EQUIVALENT')&&antecedent&&!allowed)continue;
   if((relation==='NECESSARY'||relation==='EQUIVALENT')&&allowed&&!antecedent)continue;
   permitted.add(allowed);possibleWorlds++;
  }
 }
 if(!possibleWorlds)return null;
 return{subject,action,relation,conditions:cs,observed:facts,conclusion:permitted.size===2?'UNKNOWN':permitted.has(true)?'ALLOWED':'DENIED',possibleWorlds};
}
export function formatPermissionProof(p:PermissionProof):string{
 const conditions=p.conditions.map(c=>(c.positive?'':'không ')+c.key).join(' và ');
 const facts=p.observed.map(c=>(c.positive?'':'không ')+c.key).join('; ');
 const direction=p.relation==='SUFFICIENT'?'là điều kiện đủ, không nhất thiết là điều kiện cần':p.relation==='NECESSARY'?'là điều kiện cần, không nhất thiết là điều kiện đủ':'là điều kiện cần và đủ';
 const conclusion=p.conclusion==='ALLOWED'?p.subject+' được '+p.action:p.conclusion==='DENIED'?p.subject+' không được '+p.action:'chưa đủ căn cứ để kết luận '+p.subject+' có được '+p.action+' hay không';
 return 'Theo các giả thiết đã nêu, **'+conclusion+'**. Quy tắc cho biết việc '+conditions+' '+direction+'. Dữ kiện đã cho: '+p.subject+' '+facts+'. Kết luận chỉ áp dụng cho tình huống giả định này.';
}
