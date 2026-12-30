// Research-only Vietnamese intent frames. No production import.
export type Frame={intent:'definition'|'cause'|'procedure'|'purpose';subject:string};
const clean=(s:string)=>s.normalize('NFC').trim().replace(/[?.!]$/u,'').trim().replace(/\s+/gu,' ');
const patterns:[Frame['intent'],RegExp][]=[
 ['definition',/^(?:định nghĩa|nêu định nghĩa của|trình bày khái niệm) (.+)$/iu],
 ['definition',/^thế nào là (.+)$/iu],
 ['definition',/^khái niệm (.+) là gì$/iu],
 ['definition',/^(.+) là gì$/iu],
 ['cause',/^(?:giải thích lý do|nêu nguyên nhân của) (.+)$/iu],
 ['cause',/^(?:tại sao|vì sao) (.+)$/iu],
 ['procedure',/^(?:mô tả cách|hướng dẫn cách|trình bày các bước để) (.+)$/iu],
 ['procedure',/^(?:làm thế nào để|cách nào để) (.+)$/iu],
 ['procedure',/^cách (.+) như thế nào$/iu],
 ['purpose',/^(?:giải thích công dụng của|nêu mục đích của) (.+)$/iu],
 ['purpose',/^(.+) dùng để làm gì$/iu],
 ['purpose',/^(.+) có công dụng gì$/iu]
];
// Keep internal case, accents, numeric values, token order and conditions.
// Abstain from pronouns, multisentence, time-dependent and compound queries.
export function parseFrame(s:string):Frame|null{
 const raw=s.normalize('NFC').trim();
 if(raw.length<8||raw.length>600||/[\r\n;:\x60"“”<>]/u.test(raw))return null;
 const q=clean(raw).replace(/^(?:hãy|xin hãy|vui lòng|bạn có thể|bạn hãy) /iu,'').replace(/ (?:nhé|ạ)$/u,'');
 if(/[?!]/u.test(q)||/(?:^|\s)(?:này|đó|kia|vừa rồi|lúc nãy|hiện tại|mới nhất|hôm nay|nếu|trừ khi|ngoại trừ|nhưng|đồng thời|sau đó)(?=$|\s|[.,!?])/iu.test(q))return null;
 for(const [intent,re] of patterns){
  const match=re.exec(q);if(!match)continue;
  let subject=match[1]!.trim();
  // Normalize only the first character in sentence position; do not fold acronyms.
  if(/^\p{Lu}\p{Ll}/u.test(subject))subject=subject.charAt(0).toLocaleLowerCase('vi')+subject.slice(1);
  if(subject.length<3||/^(?:gì|nó|cái này|cái đó)$/iu.test(subject))return null;
  return {intent,subject};
 }
 return null;
}
export function frameEquivalent(a:string,b:string){
 const x=parseFrame(a),y=parseFrame(b);
 return x!==null&&y!==null&&x.intent===y.intent&&x.subject===y.subject;
}
export function frameFeatures(a:string,b:string){
 const x=parseFrame(a),y=parseFrame(b),tokens=(v:string)=>new Set(v.normalize('NFC').toLocaleLowerCase('vi').match(/[\p{L}\p{M}\d]+/gu)??[]);
 const ta=tokens(a),tb=tokens(b),shared=[...ta].filter(t=>tb.has(t)).length;
 const numeric=(v:string)=>(v.match(/\d+(?:[.,]\d+)?/gu)??[]).join('|');
 const negative=(v:string)=>v.normalize('NFC').toLocaleLowerCase('vi').split(/[^\p{L}\p{M}]+/u).filter(t=>['không','chưa','đừng','chớ'].includes(t)).join('|');
 return [Number(x!==null&&y!==null),Number(x!==null&&y!==null&&x.intent===y.intent),Number(x!==null&&y!==null&&x.subject===y.subject),Number(frameEquivalent(a,b)),Number(numeric(a)===numeric(b)),Number(negative(a)===negative(b)),shared/(new Set([...ta,...tb]).size||1)];
}
