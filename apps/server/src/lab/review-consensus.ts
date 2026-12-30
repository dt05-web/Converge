import type { TrainingReview } from '@converge/shared';
/** Compare decisions; independent reviewer wording may differ. */
export function equivalentReviews(a:TrainingReview,b:TrainingReview){
 const set=(items:string[])=>[...new Set(items)].sort();
 const comparable=(r:TrainingReview)=>[r.relation,set(r.sourceIntents),set(r.targetIntents),r.choice,r.choice==='custom'?r.mergedText:'',set(r.preserve),set(r.reject),set(r.acceptableResults??[]),set(r.forbiddenTransformations??[]),(r.candidateVerdicts??[]).map(c=>[c.id,c.verdict,set(c.errorTags??[])] as const).sort((a,b)=>a[0].localeCompare(b[0])),set((r.preferences??[]).map(p=>JSON.stringify([p.left,p.right,p.outcome])))];
 return JSON.stringify(comparable(a))===JSON.stringify(comparable(b));
}
