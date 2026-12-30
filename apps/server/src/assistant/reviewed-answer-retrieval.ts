/** Conservative Vietnamese request equivalence. Not an embedding model.
 * Preserve accent, lexical order, numbers, negation, units and punctuation
 * inside the request. Only strip a closed set of polite outer wrappers for
 * a narrow set of explicit, standalone explanatory requests. */
const prefix=/^(?:(?:xin vui lòng|vui lòng|bạn có thể|bạn hãy|hãy|xin hãy) )/iu;
const suffix=/(?: nhé| với ạ| ạ)$/u;
const action=/^(?:giải thích|trình bày khái niệm|định nghĩa|mô tả)\s+\S/iu;
const unsafe=/(?:^|\s)(?:không phải|đừng|chớ|ngoại trừ|trừ khi|nếu|nhưng|vừa rồi|lúc nãy|ở trên|ở dưới|này|đó|kia|đang mở|tài liệu của tôi|trước đó|hôm nay|hiện tại|mới nhất)(?:\s|$|[.,?!])/iu;
export function normalizedReviewedQuestion(value:string){return value.normalize('NFC').trim();}
export function reviewedQuestionCore(value:string):string|null{
 const original=normalizedReviewedQuestion(value);
 if(original.length<12||original.length>600||/[\r\n;:\x60"“”<>]/u.test(original))return null;
 let text=original.replace(/\s+/gu,' ').replace(/[?.!]$/u,'').trim();
 // Reject multiple sentences and avoid folding any internal punctuation.
 if(/[?!]/u.test(text))return null;
 text=text.replace(prefix,'').replace(suffix,'').trim();
 text=text.charAt(0).toLocaleLowerCase('vi')+text.slice(1);
 if(!action.test(text)||unsafe.test(text))return null;
 return text;
}
export function sameReviewedIntent(query:string,stored:string){
 const a=reviewedQuestionCore(query),b=reviewedQuestionCore(stored);
 return a!==null&&b!==null&&a===b;
}
export type ReviewedExample={request:string;answer:string;allowVariant?:boolean};
export function chooseReviewedExample(query:string,examples:readonly ReviewedExample[],allowVariant=false):{answer:string;match:'exact'|'polite-variant'}|null{
 const q=normalizedReviewedQuestion(query);
 const exact=examples.filter(r=>normalizedReviewedQuestion(r.request)===q);
 const pick=(rows:readonly ReviewedExample[],match:'exact'|'polite-variant')=>{
  if(!rows.length||new Set(rows.map(r=>normalizedReviewedQuestion(r.answer))).size!==1)return null;
  return {answer:rows[0]!.answer,match};
 };
 if(exact.length)return pick(exact,'exact');
 if(!allowVariant)return null;
 // A non-consenting but conflicting equivalent answer blocks the suggestion.
 const equivalents=examples.filter(r=>sameReviewedIntent(q,r.request));
 if(equivalents.some(r=>!r.allowVariant))return null;
 return pick(equivalents,'polite-variant');
}
