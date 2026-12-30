import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { contentToText, validateContent, type CandidateQuality, type DocumentContent, type NeuralObservation, type RichMergeInput } from '@converge/shared';
import { analyzeHybrid } from '../hybrid/engine.js';
import { verifyQuality } from './verifier.js';
const copy=(node:DocumentContent)=>structuredClone(node);
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
const plain=(node:DocumentContent)=>node.type==='doc'&&node.content?.length===1&&node.content[0]?.type==='paragraph'&&(node.content[0].content??[]).every(child=>child.type==='text'&&!child.marks?.length);
export function qualityCandidate(input:RichMergeInput,result:DocumentContent|null,generator:CandidateQuality['generator'],strategy:string,observations:NeuralObservation[]=[],provenance:CandidateQuality['provenance']=[]):CandidateQuality{
  const texts={base:contentToText(input.base),source:contentToText(input.source),target:contentToText(input.target)},hybrid=analyzeHybrid(texts,observations),verified=verifyQuality(input,result),text=result?contentToText(result):null;
  const sourceOps=hybrid.operations.filter(o=>o.side==='source'),targetOps=hybrid.operations.filter(o=>o.side==='target'),preserved:string[]=[],omitted:string[]=[];
  for(const[side,operations]of [['source',sourceOps],['target',targetOps]] as const)for(const[at,op]of operations.entries()){
    const key=`${side}:${at}`,kept=text!==null&&(!op.after?text==='':text.includes(op.after));(kept?preserved:omitted).push(key);
  }
  const checks=verified.verification.checks,fail=checks.filter(c=>c.status==='FAIL').length,unknown=checks.filter(c=>c.status==='UNKNOWN').length;
  const id=createHash('sha256').update(JSON.stringify([input.scenarioId,input.regionId,canonical(result)])).digest('hex').slice(0,24);
  return {version:'candidate-quality-v3',id,scenarioId:input.scenarioId,family:input.family,regionId:input.regionId,generator,strategy,inputRevisions:input.revisions,input:texts,richInput:{base:input.base,source:input.source,target:input.target},result:result?copy(result):null,text,sourceOperations:sourceOps,targetOperations:targetOps,preservedOperations:preserved,omittedOperations:omitted,preservedFacts:verified.alignments.filter(a=>['UNCHANGED','NORMALIZED_EQUIVALENT'].includes(a.classification)).map(a=>a.fact.id),removedFacts:verified.alignments.filter(a=>['POTENTIAL_LOSS','DELETION_REQUESTED','UNALIGNED'].includes(a.classification)).map(a=>a.fact.id),introducedFacts:verified.alignments.filter(a=>a.classification==='UNSUPPORTED_NEW').map(a=>a.fact.id),alignments:verified.alignments,provenance,structureValidity:verified.structureValidity,verification:verified.verification,semanticFindings:checks.filter(c=>c.type!=='STRUCTURE_LOSS'&&c.type!=='FORMATTING_LOSS'),riskFeatures:{structural:Number(verified.structureValidity==='FAIL'),semantic:Math.min(1,fail/3),informationLoss:omitted.length/Math.max(1,preserved.length+omitted.length),intentLoss:omitted.length?1:0,crossRegion:Math.min(1,hybrid.graph.findings.length/3),uncertainty:Math.min(1,(unknown+Number(!input.contextComplete)+Number(!observations.length))/4),outOfDistribution:hybrid.documents.some(d=>!d.complete)?1:0},reasoning:`${strategy}: ${verified.verification.status}; không suy ra ý định đã xác nhận.`,unresolvedRegions:verified.verification.status==='PASS'?[]:[input.regionId],assumptions:input.contextComplete?['Binding literal trong vùng đã chọn; chưa xác nhận chân lý ngoài tài liệu.']:['Chưa bao phủ đầy đủ các vùng liên quan ngoài cửa sổ phân tích.'],hybrid,humanVerdict:null,annotationStatus:'pending-review',policyScore:result===null?-1:verified.verification.status==='FAIL'?-100:verified.verification.status==='PASS'?100:50-omitted.length*5,autoApply:false};
}
export function generateQualityCandidates(input:RichMergeInput,observations:NeuralObservation[]=[]):CandidateQuality[]{
  for(const node of [input.base,input.source,input.target])validateContent(node);
  const candidates:CandidateQuality[]=[],add=(node:DocumentContent|null,kind:CandidateQuality['generator'],strategy:string,provenance:CandidateQuality['provenance']=[])=>{
    if(candidates.some(candidate=>isDeepStrictEqual(candidate.result,node)))return;
    candidates.push(qualityCandidate(input,node,kind,strategy,observations,provenance));
  };
  const provenance=(side:'source'|'target')=>[{side,start:0,end:contentToText(input[side]).length,sourceStart:0,sourceEnd:contentToText(input[side]).length,method:'copy-original-rich-tree'}];
  if(isDeepStrictEqual(input.source,input.target))add(copy(input.target),'deterministic','KEEP_IDENTICAL',provenance('target'));
  add(copy(input.target),'deterministic','KEEP_TARGET',provenance('target'));add(copy(input.source),'deterministic','KEEP_SOURCE',provenance('source'));
  const base=input.base.content??[],source=input.source.content??[],target=input.target.content??[];
  if(base.length===source.length&&base.length===target.length&&base.length>1){let supported=true;const result=base.map((node,i)=>{const s=source[i]!,t=target[i]!;if(isDeepStrictEqual(s,t))return copy(s);if(isDeepStrictEqual(s,node))return copy(t);if(isDeepStrictEqual(t,node))return copy(s);supported=false;return copy(t);});if(supported)add({type:'doc',content:result},'deterministic','PRESERVE_RICH_TEXT',source.flatMap((s,i)=>!isDeepStrictEqual(s,base[i])?[{side:'source',start:i,end:i+1,method:'explicit-same-index-independent-block; not inferred node identity'}]:[{side:'target',start:i,end:i+1,method:'explicit-same-index-independent-block; not inferred node identity'}]));}
  if(plain(input.base)&&plain(input.source)&&plain(input.target)&&isDeepStrictEqual(input.base.content![0]!.attrs,input.source.content![0]!.attrs)&&isDeepStrictEqual(input.source.content![0]!.attrs,input.target.content![0]!.attrs)){
    const hybrid=analyzeHybrid({base:contentToText(input.base),source:contentToText(input.source),target:contentToText(input.target)},observations);
    for(const candidate of hybrid.candidates){if(candidate.text===null)continue;const strategies:Record<string,string>={independent:'APPLY_NON_OVERLAPPING_OPERATIONS',combine:'COMBINE_COMPLEMENTARY_INFORMATION','verified-equivalent':'DEDUPLICATE_EQUIVALENT_CONTENT','normalized-rephrase':'FACT_PRESERVING_REWRITE','moc1-generated':'SEMANTIC_SYNTHESIS'};const strategy=strategies[candidate.id];if(!strategy)continue;
      add({type:'doc',content:candidate.text.split('\n').map(text=>({type:'paragraph',...(input.target.content![0]!.attrs?{attrs:structuredClone(input.target.content![0]!.attrs)}:{}),...(text?{content:[{type:'text',text}]}:{})}))},candidate.id==='moc1-generated'?'moc1':candidate.id==='independent'?'deterministic':'symbolic',strategy,candidate.provenance);
    }
  }
  add(null,'deterministic','REQUEST_HUMAN_REVIEW');return candidates.sort((a,b)=>b.policyScore-a.policyScore||a.id.localeCompare(b.id));
}
