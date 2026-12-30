import type { JSONContent } from '@tiptap/core';

type Atom={char:string;marks:NonNullable<JSONContent['marks']>};
type Group={base:number[];variant:number[]};
type Mapping={map:Map<number,number>;order:number[];inserts:Map<number,number[]>;ambiguous:boolean};
const key=(value:unknown):string=>JSON.stringify(value??null);
const text=(node:JSONContent)=>(node.content??[]).map(run=>run.text??'').join('');
const supported=(node:JSONContent)=>['paragraph','heading'].includes(node.type??'')&&(node.content??[]).every(run=>run.type==='text');
const atoms=(nodes:JSONContent[]):Atom[]=>nodes.flatMap((node,i)=>[...(i?[{char:' ',marks:[] as NonNullable<JSONContent['marks']>}]:[]),...(node.content??[]).flatMap(run=>(run.text??'').split('').map(char=>({char,marks:structuredClone(run.marks??[])})))]);
function uniform(nodes:JSONContent[]){return nodes.every(n=>supported(n)&&n.type===nodes[0]?.type&&key(n.attrs)===key(nodes[0]?.attrs));}
function mapping(base:JSONContent[],variant:JSONContent[]):Group[]|null{
 if(base.length>80||variant.length>80)return null;
 const nonempty=(nodes:JSONContent[])=>nodes.every(n=>supported(n)&&text(n).trim());
 // Duplicated literal blocks cannot identify a unique object from snapshots.
 for(const nodes of[base,variant]){const strings=nodes.filter(supported).map(text);if(new Set(strings).size!==strings.length)return null;}
 const solutions:Group[][]=[];let visits=0;
 const walk=(i:number,j:number,groups:Group[])=>{if(++visits>2000||solutions.length>1)return;if(i===base.length&&j===variant.length){solutions.push(groups);return;}if(i>=base.length||j>=variant.length)return;
  if(key(base[i])===key(variant[j])||supported(base[i]!)&&supported(variant[j]!)&&base[i]!.type===variant[j]!.type&&text(base[i]!)===text(variant[j]!))walk(i+1,j+1,[...groups,{base:[i],variant:[j]}]);
  for(let count=2;count<=6;count++){
   const split=variant.slice(j,j+count),join=base.slice(i,i+count);
   if(split.length===count&&nonempty(split)&&uniform([base[i]!,...split])&&text(base[i]!)===split.map(text).join(' '))walk(i+1,j+count,[...groups,{base:[i],variant:split.map((_,k)=>j+k)}]);
   if(join.length===count&&nonempty(join)&&uniform([...join,variant[j]!])&&join.map(text).join(' ')===text(variant[j]!))walk(i+count,j+1,[...groups,{base:join.map((_,k)=>i+k),variant:[j]}]);
  }
 };walk(0,0,[]);return solutions.length===1&&solutions[0]!.some(g=>g.base.length!==g.variant.length)?solutions[0]!:null;
}
function mergedMarks(b:Atom['marks'],s:Atom['marks'],t:Atom['marks']){
 const result:Atom['marks']=[];for(const type of new Set([...b,...s,...t].map(m=>m.type))){const before=b.find(m=>m.type===type),left=s.find(m=>m.type===type),right=t.find(m=>m.type===type);let next;if(key(left)===key(right)||key(before)===key(right))next=left;else if(key(before)===key(left))next=right;else throw Error('Competing formatting changes');if(next)result.push(next);}return result.sort((a,b)=>a.type.localeCompare(b.type));
}
function runs(items:Atom[]){const result:NonNullable<JSONContent['content']>=[];for(const atom of items){const previous=result.at(-1);if(previous&&key(previous.marks??[])===key(atom.marks))previous.text+=atom.char;else result.push({type:'text',text:atom.char,...atom.marks.length?{marks:atom.marks}:{}});}return result;}
function rebase(base:JSONContent[],structure:JSONContent[],edited:JSONContent[]){
 if(!uniform(base)||!uniform(edited)||!uniform(structure)||base[0]?.type!==edited[0]?.type)throw Error('Unsupported paragraph/list/heading attributes');
 const b=atoms(base),s=atoms(structure),t=atoms(edited),before=b.map(a=>a.char).join(''),after=t.map(a=>a.char).join('');if(before!==s.map(a=>a.char).join(''))throw Error('Structural operation also changes text');
 let prefix=0,suffix=0;while(prefix<Math.min(b.length,t.length)&&b[prefix]!.char===t[prefix]!.char)prefix++;while(suffix<Math.min(b.length,t.length)-prefix&&b[b.length-1-suffix]!.char===t[t.length-1-suffix]!.char)suffix++;
 const end=b.length-suffix,delta=t.length-b.length,starts:number[]=[];let offset=0;for(const node of structure){starts.push(offset);offset+=text(node).length+1;}
 const cuts=starts.slice(1).map(n=>n-1);if(before!==after&&cuts.some(c=>prefix<=c&&end>c||prefix===end&&(prefix===c||prefix===c+1)))throw Error('Text edit crosses or ambiguously attaches to a split boundary');
 const uniformMarks=(a:Atom[])=>{const values=new Map(a.map(x=>[key(x.marks),x.marks]));if(values.size>1)throw Error('Edit crosses mixed formatting');return values.values().next().value??[];};
 const changed=before===after?[]:mergedMarks(uniformMarks(b.slice(prefix,end)),uniformMarks(s.slice(prefix,end)),uniformMarks(t.slice(prefix,t.length-suffix)));
 const combined=t.map((atom,i)=>{const original=i<prefix?i:i>=t.length-suffix?i-delta:null;if(original===null)return{...atom,marks:changed};return{...atom,marks:mergedMarks(b[original]!.marks,s[original]!.marks,atom.marks)};});
 let attrs:JSONContent['attrs'];const ba=key(base[0]?.attrs),sa=key(structure[0]?.attrs),ta=key(edited[0]?.attrs);if(sa===ta||ba===ta)attrs=structure[0]?.attrs;else if(ba===sa)attrs=edited[0]?.attrs;else throw Error('Competing block attributes');
 return structure.map((node,i)=>{const start=starts[i]!+(starts[i]!>end?delta:0),oldEnd=starts[i]!+text(node).length,to=oldEnd+(oldEnd>=end?delta:0);return{...node,...attrs?{attrs:structuredClone(attrs)}:{},content:runs(combined.slice(start,to))};});
}
/** Bounded, literal paragraph-boundary mapping. This proves neither edit history
 * nor semantic intent. The opposite side must retain an unambiguous mapping. */
export function composeStructuralSpan(base:unknown[],source:unknown[],target:unknown[],align:(b:unknown[],v:unknown[])=>Mapping,merge:(b:unknown,s:unknown,t:unknown,path:string)=>unknown,path:string):{result:unknown[];side:'source'|'target';groups:Group[]}|null{
 for(const side of ['source','target'] as const){const structure=(side==='source'?source:target) as JSONContent[],other=(side==='source'?target:source) as JSONContent[],groups=mapping(base as JSONContent[],structure);if(!groups)continue;const opposite=align(base,other);if(opposite.ambiguous||opposite.order.some((v,i)=>v!==[...opposite.order].sort((a,b)=>a-b)[i]))continue;
  if(groups.some(g=>g.base.slice(1).some(i=>opposite.inserts.has(i))))throw Error('Insertion inside joined boundary');
  const result:unknown[]=[];for(const group of groups){result.push(...(opposite.inserts.get(group.base[0]!)??[]).map(i=>structuredClone(other[i])));const b=group.base.map(i=>base[i] as JSONContent),s=group.variant.map(i=>structure[i]!),mapped=group.base.map(i=>opposite.map.get(i));if(mapped.some(i=>i===undefined)){if(b.length===1&&s.length===1&&key(b[0])===key(s[0]))continue;throw Error('Delete overlaps split/join');}const t=mapped.map(i=>other[i!]!);
   if(b.length===1&&s.length===1)result.push(side==='source'?merge(b[0],s[0],t[0],path+'/'+group.base[0]):merge(b[0],t[0],s[0],path+'/'+group.base[0]));else result.push(...rebase(b,s,t));
  }result.push(...(opposite.inserts.get(base.length)??[]).map(i=>structuredClone(other[i])));return{result,side,groups};
 }return null;
}
