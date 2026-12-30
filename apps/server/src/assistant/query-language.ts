/** Query hypotheses are used for retrieval only, never for fact equivalence. */
export const foldQuery=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
const concepts=[['do tre','latency','thoi gian phan hoi'],['hang doi','queue'],['xac nhan','ack'],['quyen','phan quyen','permission'],['dinh nghia','thuat ngu','khai niem'],['han dung','hieu luc','thoi han'],['so luong','quy mo'],['thu nghiem','thuc nghiem'],['dong bo','synchronization']];
export function expandQueryTerms(query:string,original:string[],vocabulary:Set<string>){
 const folded=foldQuery(query),extra:string[]=[];
 for(const group of concepts)if(group.some(phrase=>new RegExp(`(?:^|[^a-z0-9])${phrase}(?:$|[^a-z0-9])`,'u').test(folded)))for(const phrase of group)extra.push(...phrase.split(' ').filter(word=>vocabulary.has(word)));
 // One unambiguous single-character typo against the current authorized pool.
 // IDs, abbreviations and numbers are never autocorrected.
 const protectedWords=new Set((query.match(/\b[A-Z][A-Z0-9_-]+\b/gu)??[]).map(foldQuery));
 for(const word of original){if(word.length<6||word.length>24||!/^[a-z]+$/u.test(word)||protectedWords.has(word)||vocabulary.has(word))continue;
  const matches:string[]=[];for(const other of vocabulary){if(!/^[a-z]+$/u.test(other)||Math.abs(word.length-other.length)>1)continue;let a=0,b=0,edits=0;while(a<word.length&&b<other.length){if(word[a]===other[b]){a++;b++;continue;}if(++edits>1)break;if(word.length>=other.length)a++;if(other.length>=word.length)b++;}edits+=Number(a<word.length||b<other.length);if(edits===1)matches.push(other);if(matches.length>1)break;}if(matches.length===1)extra.push(matches[0]!);
 }
 return[...new Set([...original,...extra.slice(0,16)])];
}
