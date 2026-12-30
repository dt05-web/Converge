import {parseActionClaims,type ActionClaim} from './learning-claim-binding.js';
// Research diagnostics: preserve unparsed spans and never promote a partial
// match into a proof of whole-paragraph equivalence.
type AcademicClaim=
 |{kind:'study-scope';actor:string;observed:number;observedNetwork:string;target:number;targetNetwork:string;status:'not-evaluated';aspect:'only'|'completed'}
 |{kind:'publication-rule';object:string;relation:'only-when'|'only-after';condition:string};
type Claim={kind:'action';value:ActionClaim}|AcademicClaim;
type Region={start:number;end:number;text:string;claims:Claim[];state:'PARSED'|'UNKNOWN'};
const segmenter=new Intl.Segmenter('vi',{granularity:'sentence'});
const network=(s:string)=>/internet/iu.test(s)?'Internet':'LAN';
const safeCount=(v:string)=>Number.isSafeInteger(Number(v))&&Number(v)>0&&Number(v)<=1_000_000;
function academic(s:string):AcademicClaim|null{
 const text=s.normalize('NFC').trim().replace(/[ \t]+/gu,' ');
 const scope=/^(Nhóm(?: nghiên cứu| kiểm thử| [A-Z])?) (mới|đã) thử nghiệm với (\d+) người (trong mạng nội bộ|trong mạng LAN|qua Internet), (?:nhưng )?chưa đánh giá khả năng hỗ trợ (\d+) người (qua Internet|trong mạng nội bộ|trong mạng LAN)\.$/u.exec(text);
 if(scope&&safeCount(scope[3]!)&&safeCount(scope[5]!))return {kind:'study-scope',actor:scope[1]!,observed:Number(scope[3]),observedNetwork:network(scope[4]!),target:Number(scope[5]),targetNetwork:network(scope[6]!),status:'not-evaluated',aspect:scope[2]==='mới'?'only':'completed'};
 const rule=/^(Kết quả|Báo cáo) chỉ được công bố (khi|sau khi) (hội đồng chấp thuận|hội đồng phê duyệt)\.$/u.exec(text);
 if(rule)return {kind:'publication-rule',object:rule[1]!,relation:rule[2]==='khi'?'only-when':'only-after',condition:rule[3]!};
 return null;
}
function parseRegion(s:string):Claim[]{
 // No quotation/attribution inference, no implicit pronoun resolution.
 if(/["“”«»\x60:!?<>]/u.test(s))return [];
 const a=parseActionClaims(s);
 if(a)return a.map(value=>({kind:'action',value}));
 const b=academic(s);
 return b?[b]:[];
}
export function extractPartialEvidence(text:string){
 if(!text.trim())return {regions:[] as Region[],limited:false};
 if(text.length>12000)return {regions:[{start:0,end:text.length,text,claims:[],state:'UNKNOWN' as const}],limited:true};
 // Multi-line quotation or attribution may span line boundaries. Do not
 // extract isolated facts from the middle of such a document.
 if(/[\r\n]/u.test(text)&&/["“”«»\x60:<>]/u.test(text))return {regions:[{start:0,end:text.length,text,claims:[],state:'UNKNOWN' as const}],limited:false};
 const regions:Region[]=[];
 // Process paragraph-by-paragraph. A quote or attribution marker might
 // govern later sentences, so keep that entire paragraph unresolved.
 const paragraphs=text.matchAll(/[^\r\n]+|[\r\n]+/gu);
 for(const p of paragraphs){
  if(!p[0].trim())continue;
  const base=p.index!,raw=p[0];
  const chunks=/["“”«»\x60:<>]/u.test(raw)?[{segment:raw,index:0}]:[...segmenter.segment(raw)];
  for(const chunk of chunks){
   if(!chunk.segment.trim())continue;
   const start=base+chunk.index,end=start+chunk.segment.length;
   const claims=parseRegion(chunk.segment);
   regions.push({start,end,text:text.slice(start,end),claims,state:claims.length?'PARSED':'UNKNOWN'});
  }
 }
 if(regions.length>120)return {regions:[{start:0,end:text.length,text,claims:[],state:'UNKNOWN' as const}],limited:true};
 return {regions,limited:false};
}
const id=(claim:Claim)=>{
 if(claim.kind==='action'){const c=claim.value;return JSON.stringify(['action',c.actor,c.action,c.object,c.status,c.time??null,c.condition??null,!!c.continuing]);}
 if(claim.kind==='study-scope')return JSON.stringify([claim.kind,claim.actor,claim.observed,claim.observedNetwork,claim.target,claim.targetNetwork,claim.status,claim.aspect]);
 return JSON.stringify([claim.kind,claim.object,claim.relation,claim.condition]);
};
export function comparePartialEvidence(source:string,candidate:string){
 const left=extractPartialEvidence(source),right=extractPartialEvidence(candidate);
 const flatten=(rs:Region[])=>rs.flatMap(r=>r.claims.map(claim=>({claim,start:r.start,end:r.end,text:r.text})));
 const a=flatten(left.regions),b=flatten(right.regions);
 const used=new Set<number>(),matches:{sourceIndex:number;candidateIndex:number}[]=[],unmatchedSource:number[]=[];
 for(const [i,item] of a.entries()){
  const j=b.findIndex((other,k)=>!used.has(k)&&id(item.claim)===id(other.claim));
  if(j<0)unmatchedSource.push(i);else{used.add(j);matches.push({sourceIndex:i,candidateIndex:j});}
 }
 const unmatchedCandidate=b.flatMap((_,i)=>used.has(i)?[]:[i]);
 const unknownSource=left.regions.filter(r=>r.state==='UNKNOWN').length,unknownCandidate=right.regions.filter(r=>r.state==='UNKNOWN').length;
 return {state:a.length+b.length===0?'NO_PARSED_EVIDENCE' as const:unmatchedSource.length||unmatchedCandidate.length?'REVIEW_UNMATCHED' as const:'PARSED_EVIDENCE_MATCHES' as const,
  semanticStatus:'UNKNOWN' as const,sourceRegions:left.regions,candidateRegions:right.regions,sourceClaims:a,candidateClaims:b,matches,unmatchedSource,unmatchedCandidate,unknownSource,unknownCandidate,limited:left.limited||right.limited};
}
