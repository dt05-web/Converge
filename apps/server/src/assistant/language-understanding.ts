// Bounded Vietnamese command recognition, not a general autocorrect engine.
// Preserve the original request; hints never change document access or routing.
export type LanguageCommand='EXPLAIN'|'WRITE'|'COMPARE'|'EXAMPLE'|'OUTLINE';
export type LanguageHint={command:LanguageCommand;canonicalPrefix:string;matchedPrefix:string;remainingText:string;wholeSentence?:true};
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
const families:ReadonlyArray<{command:LanguageCommand;canonical:string;aliases:readonly string[]}>= [
 {command:'EXPLAIN',canonical:'Giải thích',aliases:['giai thich','giaii thich','giai thichs','giai thihc','giai thic','giai thik','giai thix','giai thich ho minh','noi ro','noi cho minh hieu','noi de minh hieu','trinh bay nguyen ly','trinh bay co che']},
 {command:'WRITE',canonical:'Viết',aliases:['viet','viets','vietj','veit','ciet','vieet','viett','vietts','soan','soanj','soann','giup minh viet','giup toi viet','viet ho minh']},
 {command:'COMPARE',canonical:'So sánh',aliases:['so sanh','so sanhh','so sanhs','so san','phan biet','phan bieet','phan bietj','doi chieu','doii chieu']},
 {command:'EXAMPLE',canonical:'Cho ví dụ',aliases:['cho vi du','cho vii du','cho vi duj','neu vi du','lay vi du','lay vd','cho vd','cho minh vi du','cho minh mot vi du']},
 {command:'OUTLINE',canonical:'Lập dàn ý',aliases:['lap dan y','lapp dan y','lapj dan y','lap dan ys','tao dan y','len dan y','xay dung dan y']}
];
const prefixes=families.flatMap(f=>f.aliases.map(alias=>({alias,tokens:alias.split(' ').length,command:f.command,canonical:f.canonical}))).sort((a,b)=>b.tokens-a.tokens||b.alias.length-a.alias.length);
const polite=/^(?:ban co the|giup minh|giup toi|giup em|co the|hay|ban|xin|nho) /u;
function eligible(request:string):boolean{
 if(request.length>900||/[\r\n"'“”‘’\x60:;]|https?:\/\//iu.test(request))return false;
 const s=fold(request.trim()).replace(/\s+/gu,' ');
 if(s.split(' ').length<3)return false;
 // Exclude only fixed non-negative collocations from the negation scan.
 // A polite yes/no suffix is permitted only for explicit request frames.
 // Never strip an internal or standalone negation.
 const politeQuestion=/^(?:ban )?co the (?:lay|cho|neu|ke) (?:giup (?:minh|toi|em) )?(?:mot |vai )?(?:tinh huong|truong hop|vi du) (?:cu the )?(?:ve|cho|minh hoa) .{3,220} khong\?$/u.test(s);
 const negationText=(politeQuestion?s.replace(/ khong\?$/u,''):s).replace(/\bcam on\b/gu,'').replace(/^chang han(?:,)? /u,'');
 if(/\b(?:khong|chua|ko|k|hok|chang|cam)\b/u.test(negationText))return false;
 if(/^(?:(?:hay|ban|xin|nho|giup minh|giup toi) )?dung\s+(?!\d|mot\b|hai\b|ba\b|bon\b)/u.test(s)||/\b(?:dung (?:viet|sua|doc|soan|tao|giai thich|kiem tra))\b/u.test(s))return false;
 // An accented expression of confusion is not the sequence marker 'rồi'.
 const scopeText=s.replace(/^(?:minh|toi|to) hoi roi, /u,'').replace(/\b(?:xu ly yeu cau|truy cap|chay|ket noi|xu ly giao dich) dong thoi\b/gu,'technical concurrency').replace(/\bnhanh hon\b/gu,'faster');
 if(/\b(?:tai lieu|van ban|bao cao|ban thao|ban nhap|vung chon|boi den|dang chon|da chon|danh dau|doan nay|cau nay|cai do|cau ay|phan ay|hom truoc|hom qua|hom no|hom kia|lan truoc|luc nay|buoi truoc|viet lai|viet tiep|hop nhat|nhanh|roi|sau do|dong thoi|tiep theo)\b/u.test(scopeText))return false;
 return true;
}
// One keyboard-like edit in an imperative token, not in topic text.
// Limit to base commands; no fuzzy matching on already-noisy aliases.
// Only ASCII noise is considered, so a correctly accented different
// Vietnamese word is never silently reinterpreted.
const keyboardRows=['qwertyuiop','asdfghjkl','zxcvbnm'];
function adjacent(a:string,b:string):boolean{
 const x=keyboardRows.findIndex(row=>row.includes(a)),y=keyboardRows.findIndex(row=>row.includes(b));
 if(x<0||y<0||Math.abs(x-y)>1)return false;
 return Math.abs(keyboardRows[x]!.indexOf(a)-keyboardRows[y]!.indexOf(b))<=1;
}
function oneKeyboardEdit(actual:string,expected:string):boolean{
 if(actual===expected||!(/^[a-z]{3,12}$/u.test(actual))||expected.length<4)return false;
 if(['viec','biet','diet','tiec','tiet','viet','tien','thien','thich','giai','sinh','san','sanh','soan','loan','toan','doan','dich','doc','sua','xoa'].includes(actual))return false;
 if(actual.length===expected.length){
  const diff=[...actual].map((c,i)=>c===expected[i]?-1:i).filter(i=>i>=0);
  if(diff.length===1)return adjacent(actual[diff[0]!]!,expected[diff[0]!]!);
  return diff.length===2&&diff[1]===diff[0]!+1&&actual[diff[0]!]===expected[diff[1]!]&&actual[diff[1]!]===expected[diff[0]!];
 }
 if(actual.length===expected.length-1)return [...expected].some((_,i)=>expected.slice(0,i)+expected.slice(i+1)===actual);
 if(actual.length===expected.length+1)return [...actual].some((c,i)=>(c===actual[i-1]||c===actual[i+1])&&actual.slice(0,i)+actual.slice(i+1)===expected);
 return false;
}
const fuzzyBases:ReadonlyArray<{command:LanguageCommand;canonical:string;words:string[]}>= [
 {command:'EXPLAIN',canonical:'Giải thích',words:['giai','thich']},
 {command:'WRITE',canonical:'Viết',words:['viet']},
 {command:'WRITE',canonical:'Viết',words:['soan']},
 {command:'COMPARE',canonical:'So sánh',words:['so','sanh']},
 {command:'COMPARE',canonical:'So sánh',words:['phan','biet']},
 {command:'OUTLINE',canonical:'Lập dàn ý',words:['lap','dan','y']},
 {command:'EXAMPLE',canonical:'Cho ví dụ',words:['cho','vi','du']}
];
function fuzzyPrefix(request:string):LanguageHint|null{
 if(!eligible(request))return null;
 const trimmed=request.trim(),tokens=[...trimmed.matchAll(/\S+/gu)],words=tokens.map(t=>fold(t[0]));
 const intro=polite.exec(words.join(' '))?.[0],starts=[0,...intro?[intro.trim().split(' ').length]:[]];
 const candidates:LanguageHint[]=[];
 for(const skip of starts)for(const base of fuzzyBases)for(const count of Array.from({length:base.words.join('').length},(_,i)=>i+1)){
  if(count<1)continue;
  const end=skip+count,tail=tokens[end];
  if(!tail)continue;
  const actual=words.slice(skip,end);
  // A missing or extra space may alter token boundaries, but must not
  // change any letters. Restrict to the command span, not its complement.
  const spacing=count!==base.words.length&&actual.join('')===base.words.join('')&&tokens.slice(skip,end).every(t=>/^[a-z]+$/u.test(t[0]));
  if(!spacing){
   if(count!==base.words.length)continue;
   const changed=base.words.map((w,i)=>w===actual[i]?-1:i).filter(i=>i>=0);
   if(changed.length<1||changed.length>2)continue;
   // Two errors are permitted only in distinct long tokens of a multiword
   // imperative. A short-token swap requires every other token to match.
   if(!changed.every(i=>{
    const a=actual[i]!,b=base.words[i]!,raw=tokens[skip+i]![0];
    if(!/^[a-z]+$/u.test(raw))return false;
    if(oneKeyboardEdit(a,b))return true;
    if(changed.length!==1||base.words.length<2||b.length!==3||a.length!==3)return false;
    if(['ban','dan','lan','lam','lap','lai','tam','tan','nam','cam','can','san','sai','cho','ch0'].includes(a))return false;
    return a===b[1]+b[0]+b[2]||a===b[0]+b[2]+b[1];
   }))continue;
  }
  const remainder=trimmed.slice(tail.index),s=fold(remainder);
  if(remainder.length<8||/^(?:lai|tiep|them|no|cai|phan do|doan do|cau do|y do)(?:\s|$)/u.test(s)||(/^[cC]ho(?:\s|$)/u.test(s)&&base.command!=='OUTLINE'&&base.command!=='EXAMPLE'))continue;
  // Fuzzy commands have a stricter required complement than exact ones.
  if(base.command==='WRITE'&&!/^(?:(?:dung|khoang) )?(?:mot |hai |ba |bon |vai |\d{1,2} )?(?:doan van|cau|bai|loi|email|buc thu|tin nhan|gach dau dong|thong bao) .{3,220}/u.test(s))continue;
  if(base.command==='COMPARE'&&!/\b(?:va|voi|giua)\b/u.test(s))continue;
  if(base.command==='EXPLAIN'&&!/^(?:cach|co che|khai niem|nguyen ly|vi sao|su khac nhau|y nghia) .{3,220}/u.test(s))continue;
  if(base.command==='OUTLINE'&&!/^(?:ve|cho|theo chu de) .{3,220}/u.test(s))continue;
  if(base.command==='EXAMPLE'&&!/^(?:ve|cho) .{3,220}/u.test(s))continue;
  candidates.push({command:base.command,canonicalPrefix:base.canonical,matchedPrefix:trimmed.slice(tokens[skip]!.index,tail.index).trim(),remainingText:remainder});
 }
 return candidates.length===1?candidates[0]!:null;
}
export function interpretLanguagePrefix(request:string):LanguageHint|null{
 if(!eligible(request))return null;
 const trimmed=request.trim(),tokens=[...trimmed.matchAll(/\S+/gu)],originalFold=fold(trimmed).replace(/\s+/gu,' ');
 const words=tokens.map(t=>fold(t[0]));
 const attempts=[0];
 const intro=polite.exec(originalFold)?.[0];
 if(intro)attempts.push(intro.trim().split(' ').length);
 for(const skip of attempts){
  for(const p of prefixes){
   if(words.slice(skip,skip+p.tokens).join(' ')!==p.alias)continue;
   const end=skip+p.tokens,tail=tokens[end];
   if(!tail)continue;
   const remainder=trimmed.slice(tail.index);
   if(remainder.length<5||!/[\p{L}]/u.test(remainder))continue;
   const f=fold(remainder);
   if(/^(?:lai|tiep|them|no|cai|cho ay|phan do|doan do|cau do|y do)(?:\s|$)/u.test(f))continue;
   if(p.command==='WRITE'&&!/^(?:(?:cho|giup|ho) (?:toi|minh|em) )?(?:(?:dung|khoang) )?(?:mot |hai |ba |bon |vai |\d{1,2} )?(?:doan van|cau |bai |loi |email|thu |buc thu|tin nhan|gach dau dong|dan y|thong bao|mau )/u.test(f))continue;
   if(p.command==='COMPARE'&&!/\b(?:va|voi|giua|khac nhau)\b/u.test(f))continue;
   return{command:p.command,canonicalPrefix:p.canonical,matchedPrefix:trimmed.slice(tokens[skip]!.index,tail.index).trim(),remainingText:remainder};
  }
 }
 return null;
}
// Whole-sentence constructions provide hints only. Never reconstruct a
// structural contract from a whole sentence or discard any part of it.
// Exact Telex encodings of known command words. Generate the tone placement
// alternatives from the accented lexical forms, never decode the topic.
// Matching is confined to an explicit imperative and its safe complement.
const toneKeys:Record<string,string>={'\u0301':'s','\u0300':'f','\u0309':'r','\u0303':'x','\u0323':'j'};
const shapeKeys:Record<string,string>={'\u0302':'','\u0306':'w','\u031b':'w'};
function telexVariants(word:string):string[]{
 const clusters=word.normalize('NFD').match(/\p{L}\p{M}*/gu)??[];
 let tone='',plain='',toneAt=-1;
 for(const cluster of clusters){
  const [letter,...marks]=[...cluster];
  if(!letter)continue;
  const c=letter.toLowerCase()==='đ'?'dd':letter.toLowerCase();
  const shape=marks.find(m=>Object.hasOwn(shapeKeys,m));
  plain+=c+(shape==='\u0302'?c:shape?shapeKeys[shape]:'');
  for(const m of marks)if(toneKeys[m]){tone=toneKeys[m]!;toneAt=plain.length;}
 }
 // Also recognize an unfinished shape key followed by the correct tone
 // key, only for these predeclared command lexemes.
 return [...new Set([plain+tone,...tone&&toneAt>=0?[plain.slice(0,toneAt)+tone+plain.slice(toneAt),fold(word)+tone]:[]])];
}
const telexBases:ReadonlyArray<{command:LanguageCommand;canonical:string;words:string[]}>= [
 {command:'EXPLAIN',canonical:'Giải thích',words:['giải','thích']},
 {command:'WRITE',canonical:'Viết',words:['viết']},
 {command:'WRITE',canonical:'Viết',words:['soạn']},
 {command:'COMPARE',canonical:'So sánh',words:['so','sánh']},
 {command:'COMPARE',canonical:'So sánh',words:['phân','biệt']},
 {command:'OUTLINE',canonical:'Lập dàn ý',words:['lập','dàn','ý']},
 {command:'EXAMPLE',canonical:'Cho ví dụ',words:['cho','ví','dụ']}
];
function telexPrefix(request:string):LanguageHint|null{
 if(!eligible(request))return null;
 const trimmed=request.trim(),tokens=[...trimmed.matchAll(/\S+/gu)],words=tokens.map(t=>fold(t[0]));
 const intro=polite.exec(words.join(' '))?.[0],starts=[0,...intro?[intro.trim().split(' ').length]:[]];
 const candidates:LanguageHint[]=[];
 for(const skip of starts)for(const base of telexBases){
  const end=skip+base.words.length,tail=tokens[end];
  if(!tail)continue;
  const actual=words.slice(skip,end);
  if(!actual.some((a,i)=>a!==fold(base.words[i]!)))continue;
  if(!actual.every((a,i)=>a===fold(base.words[i]!)||(/^[a-z]+$/u.test(tokens[skip+i]![0])&&telexVariants(base.words[i]!).includes(a))))continue;
  const remainder=trimmed.slice(tail.index),s=fold(remainder);
  if(remainder.length<8||/^(?:lai|tiep|them|no|cai|phan do|doan do|cau do|y do)(?:\s|$)/u.test(s)||(/^cho(?:\s|$)/u.test(s)&&base.command!=='OUTLINE'&&base.command!=='EXAMPLE'))continue;
  if(base.command==='WRITE'&&!/^(?:(?:dung|khoang) )?(?:mot |hai |ba |bon |vai |\d{1,2} )?(?:doan van|cau|bai|loi|email|buc thu|tin nhan|gach dau dong|thong bao) .{3,220}/u.test(s))continue;
  if(base.command==='COMPARE'&&!/\b(?:va|voi|giua)\b/u.test(s))continue;
  if(base.command==='EXPLAIN'&&!/^(?:cach|co che|khai niem|nguyen ly|vi sao|su khac nhau|y nghia) .{3,220}/u.test(s))continue;
  if((base.command==='OUTLINE'||base.command==='EXAMPLE')&&!/^(?:ve|cho|theo chu de) .{3,220}/u.test(s))continue;
  candidates.push({command:base.command,canonicalPrefix:base.canonical,matchedPrefix:trimmed.slice(tokens[skip]!.index,tail.index).trim(),remainingText:remainder});
 }
 return candidates.length===1?candidates[0]!:null;
}
export function interpretLanguageRequest(request:string):LanguageHint|null{
 if(!eligible(request))return null;
 const s=fold(request.trim()).replace(/\s+/gu,' ').replace(/[.!?]+$/u,'').trim();
 if(/\b(?:cai (?:nay|kia|ay)|(?:phan|doan|cau|y|muc|noi dung|chu de|cach|mau|vi du|du kien|thong tin|so lieu|doi tuong|van de|ket qua|co che|khai niem|nguyen ly|thuat ngu|quy trinh|phuong phap) (?:do|kia|ay)|nhu (?:cu|truoc)|giup (?:minh|toi) sua|sua lai|chinh lai|va (?:viet|soan|tao|lap|dich|kiem tra|giai thich|tom tat))\b/u.test(s))return null;
 const direct=interpretLanguagePrefix(request);
 if(direct)return direct;
 const rules:ReadonlyArray<[LanguageCommand,RegExp]>=[
  ['WRITE',/^(?:minh|toi|to|em) (?:dang )?(?:can|xin|muon co|muon nhan|mong ban viet|muon ban soan) (?:mot |hai |ba |bon |vai |\d{1,2} )?(?:doan van|doan mo dau|doan gioi thieu|cau |bai |loi |email|buc thu|tin nhan|gach dau dong|thong bao|mau ).{3,240}$/u],
  ['OUTLINE',/^(?:minh|toi|to|em) (?:dang )?(?:can|xin|muon co|muon nhan) (?:mot )?(?:dan y|bo cuc|khung bai viet) (?:ve|cho|theo chu de) .{3,240}$/u],
  ['OUTLINE',/^(?:bai viet|bai noi|bai thuyet trinh|bai tieu luan) (?:ve|cho chu de) .{3,180} (?:nen co|can co|gom) (?:nhung )?(?:phan|muc) nao$/u],
  ['OUTLINE',/^(?:goi y|de xuat|phac thao) (?:giup (?:minh|toi) )?(?:bo cuc|dan y|khung) (?:bai viet |bai noi |bai thuyet trinh )?(?:ve|cho|theo chu de) .{3,240}$/u],
  ['EXAMPLE',/^(?:(?:minh|toi|to|em) (?:muon|mong) ban )?(?:minh hoa|minh hoaj) (?:giup (?:minh|toi|em) )?(?:mot |vai )?(?:truong hop|tinh huong|vi du) .{3,240}$/u],
  ['EXAMPLE',/^(?:(?:ban )?co the |hay |giup (?:minh|toi|em) )?(?:lay|cho|neu|ke) (?:giup (?:minh|toi|em) )?(?:mot |vai )?(?:tinh huong|truong hop|vi du) (?:cu the )?(?:ve|cho|minh hoa) .{3,220}$/u],
  ['EXAMPLE',/^chang han(?:,)? (?:khi|voi|trong) .{5,220}, .{3,100} (?:la gi|nhu the nao)$/u],
  ['COMPARE',/^(?:minh|toi|to|em) (?:muon biet|muon hieu|can hieu) (?:su |diem )?(?:khac biet|khac nhau|giong nhau) giua [\p{L}\p{N}][\p{L}\p{N} -]{1,70} (?:va|voi) [\p{L}\p{N}][\p{L}\p{N} -]{1,70}$/u],
  ['COMPARE',/^(?:diem )?(?:khac biet|khac nhau|giong nhau)(?: chinh| co ban| quan trong)? giua [\p{L}\p{N}][\p{L}\p{N} -]{1,70} (?:va|voi) [\p{L}\p{N}][\p{L}\p{N} -]{1,70} (?:la gi|the nao|ra sao)$/u],
  ['COMPARE',/^cai nao .{3,140}, [\p{L}\p{N}][\p{L}\p{N} -]{1,60} hay [\p{L}\p{N}][\p{L}\p{N} -]{1,60}$/u],
  ['COMPARE',/^(?:(?:minh hoi|cho (?:minh|toi) hoi),? )?[\p{L}\p{N}][\p{L}\p{N} -]{1,70} (?:va|voi|so voi) [\p{L}\p{N}][\p{L}\p{N} -]{1,70} (?:khac nhau|khac biet|giong nhau) (?:the nao|ra sao|o dau|cho nao)(?: vay| nhi| nhe)?$/u],
  ['EXPLAIN',/^(?:minh|toi|to) (?:hoi roi|chua hieu|muon hieu),? (?:ban )?(?:noi ro|giai thich|noi cho minh hieu) .{5,240}$/u],
  ['EXPLAIN',/^(?:giai nghia|giai nghiax|giai ngia) (?:giup (?:minh|toi|em) )?(?:khai niem|thuat ngu|cum tu) .{3,200}$/u],
  ['EXPLAIN',/^(?:vi sao|tai sao) [\p{L}\p{N}].{5,240}$/u]
 ];
 const matches=rules.filter(([,pattern])=>pattern.test(s));
 if(!matches.length)return telexPrefix(request)??fuzzyPrefix(request);
 const commands=[...new Set(matches.map(([command])=>command))];
 if(commands.length!==1)return null;
 const command=commands[0]!,canonical=families.find(f=>f.command===command)!.canonical;
 return{command,canonicalPrefix:canonical,matchedPrefix:'',remainingText:request.trim(),wholeSentence:true};
}

// Restore a few unambiguous common collocations as advisory data only.
// Require a recognized standalone task and lower-case folded lexical match;
// do not normalize the subject or assume a proper name is a common word.
const collocations:ReadonlyArray<[RegExp,string]>= [
 [/\btrach nhiem cong dong\b/u,'trách nhiệm cộng đồng'],
 [/\by thuc bao ve moi truong\b/u,'ý thức bảo vệ môi trường'],
 [/\bky nang giai quyet van de\b/u,'kỹ năng giải quyết vấn đề'],
 [/\bquyen rieng tu ca nhan\b/u,'quyền riêng tư cá nhân'],
 [/\bbo nho dem\b/u,'bộ nhớ đệm'],
 [/\bkiem thu gia tri bien\b/u,'kiểm thử giá trị biên'],
 [/\bdu lieu ngoai tuyen\b/u,'dữ liệu ngoại tuyến'],
 [/\bkiem thu phan mem\b/u,'kiểm thử phần mềm'],
 [/\bquan ly phien ban\b/u,'quản lý phiên bản'],
 [/\bdong bo du lieu\b/u,'đồng bộ dữ liệu'],
 [/\bphat trien ben vung\b/u,'phát triển bền vững'],
 [/\bhe thong phan tan\b/u,'hệ thống phân tán'],
 [/\bco so du lieu quan he\b/u,'cơ sở dữ liệu quan hệ'],
 [/\bbao mat thong tin\b/u,'bảo mật thông tin']
];
// Only diagnose clearly unaccented Vietnamese prose in a source-free
// writing request. A few ASCII technical terms, names, and English prose
// alone do not trigger. This is not a full Vietnamese spelling checker.
export function expectsVietnameseProse(request:string,hint:LanguageHint|null):boolean{
 if(hint?.command!=='WRITE')return false;
 const q=fold(request).replace(/\s+/gu,' ');
 return !/\b(?:khong dau|co dau|giu nguyen|nguyen van|phien am|tieng|ngon ngu|english|french|japanese|chinese|korean|ma nguon|ky tu|tu khoa|ten rieng|viet tat|tieu de|dan y|bo cuc)\b/u.test(q);
}
export function isUnaccentedVietnameseDraft(answer:string,request:string,hint:LanguageHint|null):boolean{
 if(!expectsVietnameseProse(request,hint)||/\p{M}/u.test(answer.normalize('NFD'))||/[đĐ]/u.test(answer))return false;
 if(/[\x60"“”]|\bhttps?:\/\//u.test(answer))return false;
 const s=fold(answer).replace(/\s+/gu,' ');
 const words=s.match(/[a-z]+/gu)??[];
 if(words.length<12)return false;
 const cues=['cua','nhung','duoc','thong tin','du lieu','qua trinh','he thong','phuc hoi','trong truong hop','giup','dam bao','co the','de','khi','nguoi dung','thay doi','doi voi','thuc hien'];
 return cues.filter(cue=>new RegExp('\\b'+cue+'\\b','u').test(s)).length>=4;
}
// A canonical request is a bounded representation, never a replacement
// for the original. Expose the exact unchanged complement to the model.
// Do not infer a missing object or rewrite indirect speech.
export function canonicalLanguageRequest(request:string,hint:LanguageHint|null):string|null{
 if(!hint||hint.wholeSentence||!hint.matchedPrefix)return null;
 const trimmed=request.trim();
 const offset=trimmed.indexOf(hint.matchedPrefix);
 if(offset<0||!trimmed.endsWith(hint.remainingText))return null;
 const before=trimmed.slice(0,offset);
 if(before&&!polite.test(fold(before)))return null;
 const normalized=before+hint.canonicalPrefix+' '+hint.remainingText;
 return normalized===trimmed?null:normalized;
}
// Strongly typed domain cues from explicit request terms, not from an
// inferred topic, a user's private text, or the model's generated answer.
export function explicitLanguageDomain(request:string,hint:LanguageHint|null):'DATA_STRUCTURE'|'INVENTORY_ACCOUNTING'|null{
 if(!hint||hint.command!=='COMPARE'&&hint.command!=='EXPLAIN')return null;
 const q=fold(request).replace(/\s+/gu,' ');
 if(!/\b(?:fifo|lifo)\b/u.test(q))return null;
 const computing=/\b(?:phan tu|hang doi|ngan xep|cau truc du lieu|push|pop|enqueue|dequeue)\b/u.test(q);
 const inventory=/\b(?:ke toan|hang ton kho|gia von|nhap kho|xuat kho|hang hoa)\b/u.test(q);
 return computing===inventory?null:computing?'DATA_STRUCTURE':'INVENTORY_ACCOUNTING';
}
// Full accent restoration is permitted only for an exact compositional
// list grammar. Every word must be accounted for by the closed vocabulary;
// otherwise leave the original task untouched. No free-text accent guessing.
const listFrames:ReadonlyArray<[string,string]>=[['vai tro cua ','vai trò của '],['loi ich cua ','lợi ích của '],['gioi han cua ','giới hạn của '],['dac diem cua ','đặc điểm của '],['','']];
const listSubjects=['sao lưu dữ liệu','bộ nhớ đệm','quản lý phiên bản','đồng bộ dữ liệu','kiểm thử phần mềm','bảo mật thông tin','phát triển bền vững','hệ thống phân tán','quyền riêng tư cá nhân','trách nhiệm cộng đồng'];
const countWords:Record<string,string>={mot:'một',hai:'hai',ba:'ba',bon:'bốn',nam:'năm',sau:'sáu',bay:'bảy',tam:'tám',chin:'chín',muoi:'mười'};
export function fullyNormalizedListRequest(request:string,hint:LanguageHint|null):string|null{
 if(hint?.command!=='WRITE'||hint.wholeSentence||!expectsVietnameseProse(request,hint))return null;
 // Only wholly ASCII, lower-case, exact list complements; no names or
 // additional constraints are removed or inferred.
 const tail=hint.remainingText;
 if(!/^[a-z0-9 ]+\.?$/u.test(tail))return null;
 const m=/^dung (\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi) gach dau dong ve ([a-z ]{3,120})(\.)?$/u.exec(tail);
 if(!m)return null;
 const count=m[1]!,n=Number(count);
 if(!Object.hasOwn(countWords,count)&&(!Number.isInteger(n)||n<1||n>15))return null;
 for(const [frame,display] of listFrames)for(const subject of listSubjects){
  if(m[2]!==frame+fold(subject))continue;
  const result='Viết đúng '+(countWords[count]??count)+' gạch đầu dòng về '+display+subject+(m[3]??'');
  if(fold(result)!=='viet '+tail)return null;
  return result;
 }
 return null;
}
export function suggestVietnameseCollocations(request:string,hint:LanguageHint|null):string[]{
 if(!hint)return [];
 // Only source-free prompts without explicit foreign-language or exact
 // spelling requests. Hints never authorize altering supplied text.
 const s=fold(request).replace(/\s+/gu,' ');
 if(/\b(?:ten rieng|nguyen van|dung chinh ta|giu nguyen|phien am|tieng anh|tieng phap|tieng nhat|tieng trung|tieng han|dich sang|viet bang tieng|ma nguon|ky tu)\b/u.test(s))return [];
 return collocations.filter(([pattern])=>pattern.test(s)).map(([,canonical])=>canonical).slice(0,4);
}

