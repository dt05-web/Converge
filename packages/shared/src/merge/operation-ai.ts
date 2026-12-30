import type { DocumentContent } from '../index';
import { composeStructuralSpan } from './structural-span';

export type SnapshotOperationKind='INSERT'|'DELETE'|'REPLACE'|'MOVE'|'FORMAT'|'SPLIT'|'JOIN'|'UPDATE_ATTRIBUTE';
export type SnapshotOperation={side:'source'|'target';kind:SnapshotOperationKind;path:string;before:unknown;after:unknown;identityBasis:'unique-literal-snapshot'|'single-unmatched-slot';confirmedHistory:false};
export type OperationComposition={status:'COMPOSED'|'AMBIGUOUS';result:DocumentContent|null;operations:SnapshotOperation[];relations:{source:number;target:number;relation:'INDEPENDENT'|'EQUIVALENT'|'COMMUTATIVE'|'OVERLAPPING'|'DEPENDENT'|'CONTRADICTORY'|'AMBIGUOUS'}[];reasons:string[];historyInferred:false;autoApply:false};
export function operationKey(value:unknown):string{const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;return JSON.stringify(canonical(value))??'undefined';}
const eq=(a:unknown,b:unknown)=>operationKey(a)===operationKey(b);
type Alignment={map:Map<number,number>;inserts:Map<number,number[]>;order:number[];ambiguous:boolean};
function align(base:unknown[],variant:unknown[]):Alignment{
 const keys=base.map(operationKey),other=variant.map(operationKey),map=new Map<number,number>(),inserts=new Map<number,number[]>(),order:number[]=[];
 if(new Set(keys).size!==keys.length||new Set(other).size!==other.length)return{map,inserts,order,ambiguous:true};
 keys.forEach((k,i)=>{const j=other.indexOf(k);if(j>=0)map.set(i,j);});
 const left=keys.flatMap((_,i)=>map.has(i)?[]:[i]),used=new Set(map.values()),right=other.flatMap((_,i)=>used.has(i)?[]:[i]);
 // A single replacement inside fixed neighbors is a bounded snapshot hypothesis.
 if(left.length&&right.length){if(left.length!==1||right.length!==1||base.length!==variant.length||left[0]!==right[0])return{map,inserts,order,ambiguous:true};map.set(left[0]!,right[0]!);}
 const inverse=new Map([...map].map(([i,j])=>[j,i]));let gap=0;
 for(let j=0;j<variant.length;j++){const i=inverse.get(j);if(i!==undefined){order.push(i);gap=i+1;}else{const list=inserts.get(gap)??[];list.push(j);inserts.set(gap,list);}}
 return{map,inserts,order,ambiguous:false};
}
export function composeSnapshotOperations(base:DocumentContent,source:DocumentContent,target:DocumentContent,{targetFirst=false}:{targetFirst?:boolean}={}):OperationComposition{
 const operations:SnapshotOperation[]=[],reasons:string[]=[];let failed=false;
 const note=(side:'source'|'target',kind:SnapshotOperationKind,path:string,before:unknown,after:unknown,basis:SnapshotOperation['identityBasis']='unique-literal-snapshot')=>operations.push({side,kind,path,before:structuredClone(before),after:structuredClone(after),identityBasis:basis,confirmedHistory:false});
 const merge=(b:unknown,s:unknown,t:unknown,path:string):unknown=>{
  if(eq(s,t)){if(!eq(b,s))note('source',path.includes('/marks')?'FORMAT':'REPLACE',path,b,s);return structuredClone(s);}
  if(eq(b,s)){if(!eq(b,t))note('target',path.includes('/marks')?'FORMAT':path.includes('/attrs')?'UPDATE_ATTRIBUTE':'REPLACE',path,b,t);return structuredClone(t);}
  if(eq(b,t)){if(!eq(b,s))note('source',path.includes('/marks')?'FORMAT':path.includes('/attrs')?'UPDATE_ATTRIBUTE':'REPLACE',path,b,s);return structuredClone(s);}
  if(Array.isArray(b)&&Array.isArray(s)&&Array.isArray(t)){
   try{const span=composeStructuralSpan(b,s,t,align,merge,path);if(span){for(const group of span.groups)if(group.base.length!==group.variant.length)note(span.side,group.base.length===1?'SPLIT':'JOIN',path+'/'+group.base.join(','),group.base.map(i=>b[i]),group.variant.map(i=>(span.side==='source'?s:t)[i]),'unique-literal-snapshot');return span.result;}}catch(error){failed=true;reasons.push(`Uncertain split/join mapping at ${path}: ${(error as Error).message}`);return undefined;}
   const sa=align(b,s),ta=align(b,t);if(sa.ambiguous||ta.ambiguous){failed=true;reasons.push(`Ambiguous duplicate/replacement mapping at ${path}`);return undefined;}
   const moved=(a:Alignment)=>a.order.some((id,i)=>id!==[...a.order].sort((x,y)=>x-y)[i]);const sm=moved(sa),tm=moved(ta);
   if(sm&&tm&&!eq(sa.order,ta.order)){failed=true;reasons.push(`Competing move orders at ${path}`);return undefined;}
   const kept=new Map<number,unknown>();
   for(let i=0;i<b.length;i++){
    const si=sa.map.get(i),ti=ta.map.get(i);if(si===undefined||ti===undefined){const remaining=si===undefined?ti===undefined?undefined:t[ti]:s[si];if(remaining!==undefined&&!eq(remaining,b[i])){failed=true;reasons.push(`Delete versus edit of the same object at ${path}/${i}`);}if(si===undefined)note('source','DELETE',`${path}/${i}`,b[i],undefined);if(ti===undefined)note('target','DELETE',`${path}/${i}`,b[i],undefined);continue;}
    kept.set(i,merge(b[i],s[si],t[ti],`${path}/${i}`));
   }
   if(sm)note('source','MOVE',path,b.map(operationKey),sa.order);if(tm)note('target','MOVE',path,b.map(operationKey),ta.order);
   const order=sm?sa.order:tm?ta.order:b.map((_,i)=>i),result:unknown[]=[];
   const add=(gap:number)=>{const ss=(sa.inserts.get(gap)??[]).map(i=>s[i]),tt=(ta.inserts.get(gap)??[]).map(i=>t[i]);for(const value of ss)note('source','INSERT',`${path}/gap-${gap}`,undefined,value);for(const value of tt)note('target','INSERT',`${path}/gap-${gap}`,undefined,value);const both=targetFirst?[...tt,...ss]:[...ss,...tt];const seen=new Set<string>();for(const value of both){const key=operationKey(value);if(!seen.has(key)){result.push(structuredClone(value));seen.add(key);}}};
   if((sm||tm)&&(sa.inserts.size||ta.inserts.size)){failed=true;reasons.push(`Move plus gap insertion mapping unsupported at ${path}`);return undefined;}
   add(0);for(const i of order){if(kept.has(i))result.push(kept.get(i));add(i+1);}return result;
  }
  if(b&&s&&t&&typeof b==='object'&&typeof s==='object'&&typeof t==='object'&&!Array.isArray(b)&&!Array.isArray(s)&&!Array.isArray(t)){
   const bb=b as Record<string,unknown>,ss=s as Record<string,unknown>,tt=t as Record<string,unknown>,result:Record<string,unknown>={};for(const key of new Set([...Object.keys(bb),...Object.keys(ss),...Object.keys(tt)])){const value=merge(bb[key],ss[key],tt[key],`${path}/${key}`);if(value!==undefined)result[key]=value;}return result;
  }
  if(path.endsWith('/text')&&typeof b==='string'&&typeof s==='string'&&typeof t==='string'&&b&&s.startsWith(b+' ')&&t.startsWith(b+' ')){
   const ss=s.slice(b.length),tt=t.slice(b.length);if(ss.trim()&&tt.trim()&&!ss.includes(tt)&&!tt.includes(ss)){note('source','INSERT',path+'/end',undefined,ss);note('target','INSERT',path+'/end',undefined,tt);return b+(targetFirst?tt+ss:ss+tt);}
  }
  failed=true;reasons.push(`Overlapping scalar changes at ${path}`);return undefined;
 };
 const result=merge(base,source,target,'doc') as DocumentContent|undefined;
 const relations:OperationComposition['relations']=[];for(const[i,a]of operations.entries())if(a.side==='source')for(const[j,b]of operations.entries())if(b.side==='target'){const overlap=a.path===b.path||a.path.startsWith(b.path+'/')||b.path.startsWith(a.path+'/');relations.push({source:i,target:j,relation:!overlap?'INDEPENDENT':eq(a.after,b.after)?'EQUIVALENT':a.kind==='INSERT'&&b.kind==='INSERT'?'COMMUTATIVE':'OVERLAPPING'});}
 return{status:failed||!result?'AMBIGUOUS':'COMPOSED',result:failed?null:result??null,operations,relations,reasons,historyInferred:false,autoApply:false};
}

/** Snapshot-derived quality signals; no oracle, label, generator or candidate ID. */
export function operationQualitySignals(base:DocumentContent,source:DocumentContent,target:DocumentContent,candidate:DocumentContent|null){
 const composition=composeSnapshotOperations(base,source,target),ops=composition.operations,serialized=operationKey(candidate),has=(v:unknown)=>v!==undefined&&serialized.includes(operationKey(v));
 const leaves=(v:unknown):string[]=>!v||typeof v!=='object'?[]:Array.isArray(v)?v.flatMap(leaves):[operationKey(v),...Object.values(v).flatMap(leaves)];const candidateNodes=new Set(leaves(candidate));
 const deleted=ops.filter(o=>o.kind==='DELETE'),updates=ops.filter(o=>o.kind==='REPLACE'||o.kind==='INSERT'||o.kind==='FORMAT'||o.kind==='UPDATE_ATTRIBUTE');
 const resurrected=deleted.filter(o=>candidateNodes.has(operationKey(o.before))).length,keptUpdates=updates.filter(o=>has(o.after)).length;
 const sourceKeys=new Set(leaves(source)),targetKeys=new Set(leaves(target)),baseKeys=new Set(leaves(base));const originalKept=[...candidateNodes].filter(k=>baseKeys.has(k)&&!sourceKeys.has(k)&&!targetKeys.has(k)).length;
 const count=(d:DocumentContent|null)=>d?.content?.length??0,changed=ops.length;
 return{intentionalDeletionCoverage:deleted.length?(deleted.length-resurrected)/deleted.length:1,deletedContentResurrection:resurrected/Math.max(1,deleted.length),independentEditPreservation:keptUpdates/Math.max(1,updates.length),editOperationAlignment:composition.status==='COMPOSED'?1:0,changedBlockCoverage:ops.length?keptUpdates/Math.max(1,changed):1,unnecessaryContentRetention:Math.min(1,originalKept/Math.max(1,baseKeys.size)),structuralIdentityPreservation:composition.status==='COMPOSED'&&candidate?Number(count(candidate)===count(composition.result)):0,ambiguousMapping:Number(composition.status==='AMBIGUOUS'),deletionPresent:Number(deleted.length>0),movePresent:Number(ops.some(o=>o.kind==='MOVE')),operationRelationsIndependent:composition.relations.length?composition.relations.filter(r=>r.relation==='INDEPENDENT'||r.relation==='COMMUTATIVE').length/composition.relations.length:1};
}
