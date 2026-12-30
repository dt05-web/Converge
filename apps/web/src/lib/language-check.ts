import type {Node as PMNode} from '@tiptap/pm/model';
export type Language='vi'|'en';
export type LanguageIssue={from:number;to:number;original:string;rule:string;kind:'spelling'|'grammar';message:string;replacement?:string};
export const normalizeWord=(s:string)=>s.normalize('NFC').toLowerCase().replace(/’/g,"'");
const dictionaries=new Map<Language,Promise<Set<string>>>();
export function loadLanguageDictionary(language:Language){
 let pending=dictionaries.get(language);
 if(!pending){
  pending=(language==='vi'?import('./language-dictionaries/vi.json'):import('./language-dictionaries/en.json')).then(m=>new Set(m.default.map(normalizeWord))).catch(e=>{dictionaries.delete(language);throw e;});
  dictionaries.set(language,pending);
 }return pending;
}
const tokenPattern=/\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu;
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
const distance=(a:string,b:string)=>{
 const x=Array.from(a),y=Array.from(b);let prev=y.map((_,i)=>i+1);prev.unshift(0);let older:number[]=[];
 for(let i=1;i<=x.length;i++){const next=[i];for(let j=1;j<=y.length;j++){next[j]=Math.min(prev[j]!+1,next[j-1]!+1,prev[j-1]!+(x[i-1]===y[j-1]?0:1));if(i>1&&j>1&&x[i-1]===y[j-2]&&x[i-2]===y[j-1])next[j]=Math.min(next[j]!,older[j-2]!+1);}older=prev;prev=next;}return prev[y.length]!;
};
export function spellingSuggestions(value:string,dictionary:ReadonlySet<string>,language:Language){
 const word=normalizeWord(value);if(word.length>35)return [];
 const candidates:{word:string;score:number}[]=[];
 for(const candidate of dictionary){
  if(candidate===word||Math.abs(candidate.length-word.length)>2)continue;
  if(language==='en'&&candidate[0]!==word[0]&&candidate[0]!==word[1])continue;
  const sameFold=language==='vi'&&fold(candidate)===fold(word);
  const score=sameFold?0:distance(word,candidate);
  if(score<=(word.length<5?1:2))candidates.push({word:candidate,score});
 }
 return candidates.sort((a,b)=>a.score-b.score||Math.abs(a.word.length-word.length)-Math.abs(b.word.length-word.length)||a.word.localeCompare(b.word,language)).slice(0,8).map(c=>value[0]!==value[0]?.toLowerCase()?c.word[0]!.toUpperCase()+c.word.slice(1):c.word);
}
/** Offsets are UTF-16, matching ProseMirror. Atom boundaries are separators;
 * code and links are not proofread. No text is uploaded. */
export function scanLanguage(doc:PMNode,language:Language,dictionary:ReadonlySet<string>,personal:ReadonlySet<string>,range?:{from:number;to:number},options={spelling:true,grammar:true}):LanguageIssue[]{
 const result:LanguageIssue[]=[];let scanned=0;
 doc.descendants((block,pos)=>{
  if(result.length>=300||scanned>=200000)return false;
  if(!block.isTextblock)return true;
  if(block.type.name==='codeBlock')return false;
  let text='';const remaining=200000-scanned;
  block.forEach(child=>{const room=remaining-text.length;if(room<=0)return;text+=child.isText&&!child.marks.some(m=>m.type.name==='code'||m.type.name==='link')?(child.text??'').slice(0,room):'\u0000'.repeat(Math.min(child.nodeSize,room));});
  scanned+=text.length;
  if(text.length<block.content.size&&/[\p{L}\p{M}]/u.test(text.at(-1)??''))text=text.replace(/[\p{L}\p{M}'’-]+$/u,'');
  const base=pos+1;
  const add=(index:number,length:number,rule:string,kind:LanguageIssue['kind'],message:string,replacement?:string)=>{
   const from=base+index,to=from+length;if(range&&(from<range.from||to>range.to)||result.length>=300)return;
   const original=text.slice(index,index+length);if(original.includes('\u0000'))return;
   result.push({from,to,original,rule,kind,message,replacement});
  };
  if(options.spelling){
   for(const m of text.matchAll(tokenPattern)){if(result.length>=300)break;const original=m[0],word=normalizeWord(original),start=m.index!;
    if(word.length<2||word.length>60||original===original.toUpperCase()||personal.has(word)||dictionary.has(word))continue;
    if(/[@\d]/.test(text[start-1]??'')||/[@\d]/.test(text[start+original.length]??''))continue;
    add(start,original.length,'unknown-word','spelling','Không tìm thấy từ trong từ điển '+(language==='vi'?'tiếng Việt':'tiếng Anh')+'.');
   }
  }
  if(options.grammar&&result.length<300){
   const tokens=Array.from(text.matchAll(tokenPattern));
   for(let i=1;i<tokens.length;i++){
    const a=tokens[i-1]!,b=tokens[i]!,start=a.index!,end=b.index!+b[0].length;
    if(!/^[ \t]+$/.test(text.slice(start+a[0].length,b.index))||normalizeWord(a[0])!==normalizeWord(b[0]))continue;
    if(language==='vi'&&!['của','và','là','được','trong','cho','với','những','các','một','này'].includes(normalizeWord(a[0])))continue;
    add(start,end-start,'repeated','grammar','Có thể bị lặp từ; giữ lại một lần.',a[0]);
   }
   for(const m of text.matchAll(/[ \t]{2,}/g))add(m.index!,m[0].length,'space','grammar','Có nhiều khoảng trắng liên tiếp.',' ');
   for(const m of text.matchAll(/[ \t]+[,;!?](?=\s|$)/g))add(m.index!,m[0].length,'punctuation','grammar','Không cần khoảng trắng trước dấu câu.',m[0].trimStart());
   for(const m of text.matchAll(/(?:^|[.!?][ \t]+)(\p{Ll})/gu)){
    if(m[0].startsWith('.')&&/\b(?:[A-Za-z]|Mr|Mrs|Dr|vs|etc)\.$/i.test(text.slice(0,m.index!+1)))continue;
    const i=m.index!+m[0].length-m[1]!.length;
    add(i,m[1]!.length,'capitalization','grammar','Câu có thể cần viết hoa chữ đầu.',m[1]!.toUpperCase());
   }
   if(language==='en'){
    for(const m of text.matchAll(/\b(?:he|she|it)\s+are\b/gi))add(m.index!,m[0].length,'agreement','grammar','Chủ ngữ số ít đi với is.',m[0].replace(/are$/i,'is'));
    for(const m of text.matchAll(/\b(?:we|they|you)\s+is\b/gi))add(m.index!,m[0].length,'agreement','grammar','Chủ ngữ này đi với are.',m[0].replace(/is$/i,'are'));
    for(const m of text.matchAll(/\bin order to\b/gi))add(m.index!,m[0].length,'concise','grammar','Có thể viết câu gọn hơn bằng to.','to');
   }else{
    for(const m of text.matchAll(/(?<![\p{L}\p{M}])để có thể(?![\p{L}\p{M}])/gu))add(m.index!,m[0].length,'concise','grammar','Có thể viết gọn thành “để” nếu không đổi ý.','để');
   }
  }
  return false;
 });
 return result.sort((a,b)=>a.from-b.from||a.to-b.to||a.rule.localeCompare(b.rule));
}
export const issueKey=(i:LanguageIssue)=>i.rule+':'+i.from+':'+i.to+':'+i.original;
export const ignoreKey=(i:LanguageIssue)=>i.rule+':'+normalizeWord(i.original);
