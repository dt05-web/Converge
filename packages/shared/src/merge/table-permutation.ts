import type {JSONContent} from '@tiptap/core';
import type {Node as PMNode} from '@tiptap/pm/model';
import {TableMap} from '@tiptap/pm/tables';
import {editorSchema} from '../editor-schema';

function canonical(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
  return JSON.stringify(value)??'null';
}
const multiset=(a:string[],b:string[])=>{if(a.length!==b.length)return false;a.sort();b.sort();return a.every((v,i)=>v===b[i]);};
function pinned(t:PMNode){
  let n=0;
  for(let i=0;i<t.childCount;i++){
    const r=t.child(i);
    if(r.attrs.pinHeader===false||r.attrs.pinHeader!==true&&Array.from({length:r.childCount},(_,j)=>r.child(j)).some(c=>c.type.name!=='tableHeader'))break;
    n++;
  }
  return n;
}

/** Prove a pure single-axis permutation of a valid logical grid.
 * Each slot includes the entire canonical cell and its offset inside a span;
 * row attrs, table attrs, pinned rows and dimensions must be preserved.
 * Mixed-axis or ambiguous structural edits are intentionally not inferred.
 */
export function tablePermutation(before:JSONContent|undefined,after:JSONContent|undefined):'row'|'column'|null {
  if(before?.type!=='table'||after?.type!=='table')return null;
  try{
    const a=editorSchema.nodeFromJSON(before),b=editorSchema.nodeFromJSON(after);
    a.check();b.check();
    const am=TableMap.get(a),bm=TableMap.get(b);
    if(am.problems?.length||bm.problems?.length||am.width!==bm.width||am.height!==bm.height||canonical(a.attrs)!==canonical(b.attrs)||canonical(a.marks)!==canonical(b.marks)||a.eq(b)||pinned(a)!==pinned(b))return null;
    // Intern cell signatures once across both grids; large merged cells do
    // not duplicate their rich-text payload for every logical slot.
    if(am.width*am.height>100_000)return null;
    const signatures=new Map<string,number>();
    const grid=(t:PMNode,m:TableMap)=>{
      const cells=new Map<number,{key:number;top:number;left:number}>();
      for(const off of new Set(m.map)){
        const rect=m.findCell(off),signature=canonical(t.nodeAt(off)!.toJSON());
        if(!signatures.has(signature))signatures.set(signature,signatures.size);
        cells.set(off,{key:signatures.get(signature)!,top:rect.top,left:rect.left});
      }
      return Array.from({length:m.height},(_,r)=>Array.from({length:m.width},(_,c)=>{
        const entry=cells.get(m.map[r*m.width+c]!)!;
        return canonical([entry.key,r-entry.top,c-entry.left]);
      }));
    };
    const ag=grid(a,am),bg=grid(b,bm);
    const rowKeys=(t:PMNode,g:string[][])=>g.map((r,i)=>canonical([t.child(i).attrs,t.child(i).marks,r]));
    const ar=rowKeys(a,ag),br=rowKeys(b,bg),pins=pinned(a);
    if(ar.slice(0,pins).every((v,i)=>v===br[i])&&multiset(ar.slice(pins),br.slice(pins)))return 'row';
    if(Array.from({length:am.height},(_,i)=>canonical([a.child(i).attrs,a.child(i).marks])===canonical([b.child(i).attrs,b.child(i).marks])).every(Boolean)){
      const columns=(g:string[][])=>Array.from({length:am.width},(_,c)=>canonical(g.map(r=>r[c])));
      if(multiset(columns(ag),columns(bg)))return 'column';
    }
  }catch{/* Unsupported or malformed grids require manual review. */}
  return null;
}
