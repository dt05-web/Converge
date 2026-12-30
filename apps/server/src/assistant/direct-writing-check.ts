// Narrow direct-writing contract, not a general semantic or language verifier.
// Only accepts a standalone exact-count list request with optional per-line
// word cap and no-intro constraint. Vietnamese words here are whitespace
// tokens, not linguistic word segmentation.
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
const numbers:Record<string,number>={mot:1,hai:2,ba:3,bon:4,nam:5,sau:6,bay:7,tam:8,chin:9,muoi:10};
const integer=(s:string)=>numbers[s]??Number(s);
export type DirectListContract={count:number;maxTokens:number|null;noIntro:boolean};
export function parseDirectList(request:string):DirectListContract|null{
 if(/["“”\x60\r\n]/u.test(request))return null;
 const s=fold(request);
 const m=/^(?:hay )?viet dung (\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi) gach dau dong ve ([^.!?;]{3,300})[.]?(?:\s+moi dong toi da (\d{1,2}) tu[.]?)?(?:\s+khong (viet|them) loi dan[.]?)?$/u.exec(s);
 if(!m||/\b(?:roi|sau do|dong thoi|tai lieu|vung chon|boi den|ban thao|theo yeu cau hien tai|trich nguyen van)\b/u.test(m[2]!))return null;
 const count=integer(m[1]!),maxTokens=m[3]?integer(m[3]):null;
 if(count<1||count>15||maxTokens!==null&&(maxTokens<1||maxTokens>60))return null;
 return{count,maxTokens,noIntro:Boolean(m[4])};
}
export function inspectDirectList(answer:string,contract:DirectListContract){
 const lines=answer.trim().split(/\r?\n/u).filter(l=>l.trim()),items=lines.map(l=>/^\s{0,3}[-*+•]\s+(\S.*)$/u.exec(l)?.[1]??null),bullets=items.filter((x):x is string=>x!==null);
 const issues:string[]=[];
 if(bullets.length!==contract.count)issues.push('BULLET_COUNT');
 if(contract.noIntro&&items.some(x=>x===null))issues.push('EXTRA_LINES');
 if(contract.maxTokens!==null&&bullets.some(x=>x.trim().split(/\s+/u).length>contract.maxTokens!))issues.push('LINE_LENGTH');
 if(/(?:^|\n)\s*(?:\x60{3}|~{3})/u.test(answer))issues.push('CODE_FENCE');
 return{issues,bulletCount:bullets.length};
}
// Detect individual bare topic echoes or generic headings around it.
// This is not a semantic relevance score. Do not penalize short substantive
// items or explicit heading lists. Abstain on structurally invalid lists.
export function isListTopicEcho(answer:string,request:string,contract:DirectListContract):boolean{
 if(contract.count<2||contract.maxTokens!==null||inspectDirectList(answer,contract).issues.length)return false;
 const m=/^(?:hay )?viet dung (?:\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi) gach dau dong ve ([^.!?;]{3,300})[.]?$/u.exec(fold(request));
 if(!m||/\b(?:tieu de|dan y|bo cuc|ten muc|tu khoa|liet ke ten|nhan)\b/u.test(m[1]!))return false;
 const topic=m[1]!.trim();
 const items=answer.trim().split(/\r?\n/u).filter(l=>l.trim()).map(l=>/^\s{0,3}[-*+•]\s+(\S.*)$/u.exec(l)?.[1]??null);
 if(items.length!==contract.count||items.some(x=>x===null))return false;
 return items.some(item=>{
  const s=fold(item!).replace(/[.!?]+$/u,'').trim();
  return s===topic||['khai niem','gioi thieu','quy trinh','tong quan','noi dung','vai tro','tam quan trong','dac diem'].some(prefix=>s===prefix+' '+topic||s===prefix+' ve '+topic);
 });
}
// Decode only an unambiguous single-line list containing escaped LF
// delimiters immediately before existing bullet markers. Never decode
// arbitrary escapes, quoted strings, code, paths, or mixed line endings.
export function normalizeEscapedList(answer:string,contract:DirectListContract):string|null{
 if(!contract.noIntro||/[\r\n"'“”‘’\x60]/u.test(answer)||!answer.includes('\\n'))return null;
 const text=answer.trim();
 if(!/^[-*+•]\s+\S/u.test(text))return null;
 const parts=text.split(/\\n(?=[-*+•] )/u);
 if(parts.length!==contract.count||parts.some(p=>!/^[-*+•] \S/u.test(p)||p.includes('\\')||p.endsWith(' ')))return null;
 const normalized=parts.join('\n');
 return inspectDirectList(normalized,contract).issues.length===0?normalized:null;
}
// Only inserts list markers; no rewriting, truncation, or semantic changes.
export function normalizePlainList(answer:string,contract:DirectListContract):string|null{
 if(!contract.noIntro)return null;
 const lines=answer.trim().split(/\r?\n/u).filter(l=>l.trim());
 if(lines.length!==contract.count||lines.some(l=>/^\s*(?:[-*+•]|\d+[.)]|#|>|:|\x60|~)/u.test(l)||/[：:]\s*$/u.test(l)||/\\n/u.test(l)))return null;
 const normalized=lines.map(l=>'- '+l.trim()).join('\n');
 return inspectDirectList(normalized,contract).issues.length===0?normalized:null;
}
