// Aggregate only explicit rating signals. These are reported symptoms, not
// causal explanations or training labels. Never read conversation text here.
export const feedbackCapabilities=['intent','context','fact','writing','format','other'] as const;
type Capability=typeof feedbackCapabilities[number];
type Signal={rating:'up'|'down';reason:string;status:string};
const recommendations:Record<Capability,string>={
 intent:'contrastive-intent',
 context:'multi-turn-context',
 fact:'grounded-factuality',
 writing:'writing-preferences',
 format:'format-contracts',
 other:'manual-error-review'
};
export function summarizeFeedbackSignals(rows:readonly Signal[]){
 const counts=Object.fromEntries(feedbackCapabilities.map(c=>[c,0])) as Record<Capability,number>;
 let positive=0,negative=0,pending=0,approved=0;
 for(const row of rows){
  if(row.rating==='up')positive++;
  else if(row.rating==='down'){
   negative++;
   const c=feedbackCapabilities.includes(row.reason as Capability)?row.reason as Capability:'other';
   counts[c]++;
  }
  if(row.status==='pending')pending++;
  if(row.status==='approved')approved++;
 }
 const priorities=feedbackCapabilities.filter(c=>counts[c]>0).map(c=>({capability:c,reports:counts[c],suggestedDataset:recommendations[c]})).sort((a,b)=>b.reports-a.reports);
 return {total:rows.length,positive,negative,pending,approved,counts,priorities,scope:'user-reported-symptoms' as const,causalDiagnosis:false};
}
