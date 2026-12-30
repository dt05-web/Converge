import {extractDocument,factIdentity} from '../lab/hybrid/facts.js';
// Compare multisets only when BOTH texts are covered by the finite fact
// grammar. Unknown parsing is not evidence of equivalence or contradiction.
// A differing parsed identity means "needs repair/review", not proof that a
// human paraphrase is wrong.
// Grammar recognizes these clause introducers case-sensitively. A lowercase
// introducer after a semicolon is normal Vietnamese punctuation, not a new fact.
export function normalizeRewriteClauseCase(text:string){
 return text.replace(/(^|[.;]\s+)(nếu|khi|chỉ|năm|đối với|trong phạm vi)(?=\s)/gu,(_,prefix:string,word:string)=>prefix+word.charAt(0).toLocaleUpperCase('vi')+word.slice(1));
}
export function isExactParsedClausePermutation(original:string,answer:string){
 try{
  const a=extractDocument(normalizeRewriteClauseCase(original),'source'),b=extractDocument(normalizeRewriteClauseCase(answer),'candidate');
  if(!a.complete||!b.complete||!a.regions.length)return false;
  if([...a.regions,...b.regions].some(r=>!/[.;]$/u.test(r.text)))return false;
  const clauses=(d:typeof a)=>d.regions.map(r=>r.text.slice(0,-1).trim()).sort();
  return JSON.stringify(clauses(a))===JSON.stringify(clauses(b));
 }catch{return false;}
}
export function compareRewriteEvidence(original:string,answer:string){
 try{
  const a=extractDocument(normalizeRewriteClauseCase(original),'source'),b=extractDocument(normalizeRewriteClauseCase(answer),'candidate');
  if(!a.complete||!b.complete||!a.facts.length||!b.facts.length)return {status:'UNKNOWN' as const,missing:0,added:0};
  const counts=(facts:typeof a.facts)=>{const m=new Map<string,number>();for(const f of facts){const k=factIdentity(f);m.set(k,(m.get(k)??0)+1);}return m;};
  const left=counts(a.facts),right=counts(b.facts);
  const missing=[...left].reduce((n,[k,c])=>n+Math.max(0,c-(right.get(k)??0)),0);
  const added=[...right].reduce((n,[k,c])=>n+Math.max(0,c-(left.get(k)??0)),0);
  return {status:missing||added?'DIFFERENT_PARSED_FACTS' as const:'MATCH_PARSED_FACTS' as const,missing,added};
 }catch{return {status:'UNKNOWN' as const,missing:0,added:0};}
}
