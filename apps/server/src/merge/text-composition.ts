import type { DocumentContent, MergePlan } from '@converge/shared';
import { plainMergeParagraph } from '@converge/shared';

type Edit = { start:number; end:number; replacement:string[] };
const graphemes=(value:string)=>Array.from(new Intl.Segmenter('vi',{granularity:'grapheme'}).segment(value),part=>part.segment);
function singleSpan(base:string[],branch:string[]):Edit{
 let start=0,end=base.length,other=branch.length;
 while(start<end&&start<other&&base[start]===branch[start])start++;
 while(end>start&&other>start&&base[end-1]===branch[other-1]){end--;other--;}
 return {start,end,replacement:branch.slice(start,other)};
}
export function proposeTextComposition(base:string,source:string,target:string){
 if(!base.trim()||!source.trim()||!target.trim()||Math.max(base.length,source.length,target.length)>2400||source===target||source===base||target===base)return null;
 const original=graphemes(base),a=singleSpan(original,graphemes(source)),b=singleSpan(original,graphemes(target));
 // A shared insertion point or a touching boundary is deliberately ambiguous.
 // A single bounding span over multiple changes is conservative, not a minimal diff.
 if(!(a.end<b.start||b.end<a.start))return null;
 const result=original.slice();
 for(const edit of [a,b].sort((x,y)=>y.start-x.start))result.splice(edit.start,edit.end-edit.start,...edit.replacement);
 const text=result.join('');
 return {text,sourceEdit:{removed:original.slice(a.start,a.end).join(''),inserted:a.replacement.join('')},targetEdit:{removed:original.slice(b.start,b.end).join(''),inserted:b.replacement.join('')},strategy:'DISJOINT_GRAPHEME_SPANS' as const};
}
export function reviewTextRegions(plan:MergePlan,base:DocumentContent,source:DocumentContent,target:DocumentContent){
 if(plan.mode!=='sections')return [];
 return plan.changes.filter(change=>change.kind==='conflict').slice(0,120).flatMap(change=>{
  const a=base.content?.[change.baseIndex??-1],s=source.content?.[change.sourceIndex??-1],t=target.content?.[change.targetIndex??-1];
  const before=plainMergeParagraph(a),left=plainMergeParagraph(s),right=plainMergeParagraph(t);
  if(!before||!left||!right||!a||!s||!t)return [];
  if(JSON.stringify(a.attrs??{})!==JSON.stringify(s.attrs??{})||JSON.stringify(a.attrs??{})!==JSON.stringify(t.attrs??{}))return [];
  const proposal=proposeTextComposition(before,left,right);
  if(!proposal)return [];
  return [{changeId:change.id,section:change.section,...proposal,content:{...t,content:[{type:'text',text:proposal.text}]},productionAutoEligible:false as const}];
 });
}
