import type {Node as PMNode} from '@tiptap/pm/model';

const count=(text:string)=>text.trim().split(/\s+/u).filter(Boolean).length;
type CacheEntry={count:number}|null;
/** PM nodes are immutable. A bounded-lifetime weak cache reuses counts for
 * unchanged plain blocks. Unsupported nodes retain the original serializer
 * semantics (chips, equations, notes, inline atoms, custom block types). */
export function createEditorWordCounter(){
 const cache=new WeakMap<PMNode,CacheEntry>();
 return (doc:PMNode,serialize:()=>string):number=>{
  let words=0,unsupported=false;
  doc.forEach(block=>{
   if(unsupported)return;
   let entry=cache.get(block);
   if(entry===undefined){
    const plain=block.isTextblock&&!block.type.spec.toText&&Array.from({length:block.childCount},(_,i)=>block.child(i)).every(n=>n.isText&&!n.type.spec.toText);
    const emptyBoundary=['pageBreak','sectionBreak'].includes(block.type.name)&&!block.type.spec.toText&&block.childCount===0;
    entry=plain||emptyBoundary?{count:count(block.textContent)}:null;
    cache.set(block,entry);
   }
   if(entry===null)unsupported=true;
   else words+=entry.count;
  });
  return unsupported?count(serialize()):words;
 };
}
