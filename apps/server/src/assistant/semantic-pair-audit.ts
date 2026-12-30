import type {SemanticPair,PairLabel,PairDecision} from './semantic-pair-judge.js';
import {judgeRefinedPairs} from './semantic-pair-refined.js';
// Research-only conservative decision. Lexical equality is not evidence
// of meaning; literal mismatches are reasons to abstain, not to infer falsehood.
export type ProtectedMismatch='NUMBER'|'QUOTED_LITERAL'|'ACRONYM';
function anchors(text:string){
 const s=text.normalize('NFC');
 return {
  NUMBER:[...s.matchAll(/(?<![\p{L}\p{N}])\d+(?:[.,:/-]\d+)*(?:\s*%)?(?![\p{L}\p{N}])/gu)].map(m=>m[0].replace(/\s+/gu,'')).sort(),
  QUOTED_LITERAL:[...s.matchAll(/"([^"\n]+)"|“([^”\n]+)”/gu)].map(m=>m[1]??m[2]!).sort(),
  ACRONYM:[...s.matchAll(/(?<![\p{L}\p{N}])[A-Z]{2,12}(?![\p{L}\p{N}])/gu)].map(m=>m[0]).sort()
 };
}
export function protectedMismatches(a:string,b:string):ProtectedMismatch[]{
 const x=anchors(a),y=anchors(b);
 return (Object.keys(x) as ProtectedMismatch[]).filter(k=>JSON.stringify(x[k])!==JSON.stringify(y[k]));
}
export function auditPair(pair:SemanticPair,forward:PairLabel,reverse:PairLabel):{label:PairLabel;reasons:string[]}{
 const reasons:string[]=[];
 if(forward!==reverse)reasons.push('JUDGE_DISAGREEMENT');
 if(forward==='UNKNOWN'||reverse==='UNKNOWN')reasons.push('JUDGE_UNCERTAINTY');
 if(forward==='EQUIVALENT'&&reverse==='EQUIVALENT'){
  const mismatches=protectedMismatches(pair.a,pair.b);
  if(mismatches.length)return{label:'UNKNOWN',reasons:mismatches.map(m=>'PROTECTED_'+m)};
  return{label:'EQUIVALENT',reasons:[]};
 }
 if(forward==='DIFFERENT'&&reverse==='DIFFERENT')return{label:'DIFFERENT',reasons:[]};
 return{label:'UNKNOWN',reasons};
}
// Reverse the input order, not the meaning, and use a separately framed
// prompt. Same Qwen weights: this is not an independent human judgment.
export async function judgeReversePairs(pairs:readonly SemanticPair[],signal:AbortSignal):Promise<PairDecision[]>{
 return judgeRefinedPairs(pairs.map(p=>({id:p.id,a:p.b,b:p.a})),signal);
}
