import {createHash} from 'node:crypto';
// Retrospective quality audit of fixed synthetic research cases. These
// checks identify known failures, not general semantic correctness.
export const dimensions=['correctness','preservation','instruction','naturalness'] as const;
export type Dimension=typeof dimensions[number];
export type Grade='PASS'|'FAIL'|'UNCERTAIN';
export type Item={id:string;question:string;answer:string;rubric:Record<Dimension,string>};
export type Label={reviewerId:string;itemId:string;itemHash:string;grades:Record<Dimension,Grade>;evidence:Record<Dimension,string>};
export type Pair={baseline:Item;example:Item};
export const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const lexical=(s:string)=>(s.normalize('NFC').toLocaleLowerCase('vi').match(/[\p{L}\p{M}\p{N}]+/gu)??[]).join(' ');
export function knownFailure(caseId:string,answer:string,source?:string){
 const issues:string[]=[];
 if(caseId==='scope'&&/(?:^|[^\d])21(?:$|[^\d])/u.test(answer))issues.push('REVIEW_CROSS_NETWORK_SHORTFALL');
 if(caseId==='condition'&&/(?:chứ )?không phải (?:là )?điều kiện cần/iu.test(answer))issues.push('REVIEW_UNJUSTIFIED_NOT_NECESSARY');
 if(caseId==='writing'&&source&&lexical(answer)===lexical(source))issues.push('NO_LEXICAL_REWRITE');
 return {issues,qualityStatus:'UNVERIFIED' as const};
}
export function evaluateReviews(pairs:readonly Pair[],labels:readonly Label[],allowedReviewerIds:readonly string[]){
 const allowed=new Set(allowedReviewerIds.filter(x=>typeof x==='string'&&x.trim()===x&&x.length>0));
 const items=pairs.flatMap(p=>[p.baseline,p.example]),byId=new Map(items.map(i=>[i.id,i]));
 if(byId.size!==items.length||!pairs.length)throw Error('Invalid review manifest');
 const byItem=new Map<string,Label[]>();
 for(const l of labels){
  const item=byId.get(l.itemId);
  if(!item||!allowed.has(l.reviewerId)||l.itemHash!==digest(item))throw Error('Unauthorized reviewer or mismatched item');
  if(!l.grades||!l.evidence||Object.keys(l.grades).length!==dimensions.length||Object.keys(l.evidence).length!==dimensions.length)throw Error('Invalid review dimensions');
  for(const d of dimensions){
   if(!['PASS','FAIL','UNCERTAIN'].includes(l.grades[d])||typeof l.evidence[d]!=='string'||!l.evidence[d].trim()||l.evidence[d].length>1000)throw Error('Grade requires evidence');
  }
  const existing=byItem.get(item.id)??[];
  if(existing.some(r=>r.reviewerId===l.reviewerId)||existing.length>=2)throw Error('Expected exactly two distinct reviewers per item');
  byItem.set(item.id,[...existing,l]);
 }
 const grades=items.map(i=>{
  const rs=byItem.get(i.id)??[];
  if(rs.length!==2)return {id:i.id,status:'PENDING' as const};
  if(dimensions.some(d=>rs[0]!.grades[d]!==rs[1]!.grades[d]||rs[0]!.grades[d]==='UNCERTAIN'))return {id:i.id,status:'REVIEW_REQUIRED' as const};
  return {id:i.id,status:dimensions.every(d=>rs[0]!.grades[d]==='PASS')?'PASS' as const:'FAIL' as const};
 });
 const statusById=new Map(grades.map(x=>[x.id,x.status]));
 const complete=grades.every(x=>x.status==='PASS'||x.status==='FAIL');
 const changes=pairs.map(p=>({baseline:statusById.get(p.baseline.id),example:statusById.get(p.example.id)}));
 const improvements=changes.filter(x=>x.baseline==='FAIL'&&x.example==='PASS').length;
 const regressions=changes.filter(x=>x.baseline==='PASS'&&x.example==='FAIL').length;
 return {items:items.length,reviewedItems:grades.filter(g=>g.status!=='PENDING').length,agreedItems:grades.filter(g=>g.status==='PASS'||g.status==='FAIL').length,grades,improvements,regressions,decision:!complete?'REVIEW_INCOMPLETE':regressions?'REGRESSION_DETECTED':improvements?'PILOT_IMPROVEMENT_ONLY':'NO_MEASURABLE_IMPROVEMENT',productionPromotion:false,independentHumanVerification:false};
}
