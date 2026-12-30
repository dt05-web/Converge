import type {Node as PMNode} from '@tiptap/pm/model';
import {Plugin,PluginKey} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';

export const draftTrackingKey=new PluginKey<{base:PMNode|null;decorations:DecorationSet}>('converge-draft-tracking');

function decorations(base:PMNode|null,doc:PMNode){
  if(!base)return DecorationSet.empty;
  const result:Decoration[]=[];
  // Structural changes cannot safely be aligned by position; distinguish the
  // changed draft as a whole rather than claiming a wrong per-block match.
  if(base.childCount!==doc.childCount||Array.from({length:doc.childCount},(_,i)=>base.child(i).type!==doc.child(i).type).some(Boolean)){
    doc.forEach((node,pos)=>result.push(Decoration.node(pos,pos+node.nodeSize,{class:'draft-track-structure'})));
    return DecorationSet.create(doc,result);
  }
  doc.forEach((node,pos,index)=>{
    const before=base.child(index);
    if(node.eq(before))return;
    result.push(Decoration.node(pos,pos+node.nodeSize,{class:'draft-track-changed'}));
    if(!node.isTextblock||!before.isTextblock)return;
    const a=before.textContent,b=node.textContent;
    if(before.content.size!==a.length||node.content.size!==b.length)return;
    if(a===b){if(b.length)result.push(Decoration.inline(pos+1,pos+1+b.length,{class:'draft-track-format'}));return;}
    let start=0,end=0;
    while(start<a.length&&start<b.length&&a[start]===b[start])start++;
    while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++;
    const removed=a.slice(start,a.length-end),added=b.slice(start,b.length-end);
    if(added)result.push(Decoration.inline(pos+1+start,pos+1+start+added.length,{class:'draft-track-added'}));
    if(removed)result.push(Decoration.widget(pos+1+start,()=>{
      const el=document.createElement('span');el.className='draft-track-removed';el.dataset.pageLayoutWidget='';el.contentEditable='false';el.textContent=removed;el.setAttribute('aria-label','Đề xuất xóa: '+removed);return el;
    },{side:-1,key:'draft-removed-'+index+'-'+removed}));
  });
  return DecorationSet.create(doc,result);
}
export function draftTrackingPlugin(){
  return new Plugin<{base:PMNode|null;decorations:DecorationSet}>({
    key:draftTrackingKey,
    state:{
      init:()=>({base:null,decorations:DecorationSet.empty}),
      apply(tr,old){
        const value=tr.getMeta(draftTrackingKey) as PMNode|null|undefined;
        if(value===undefined&&!tr.docChanged)return old;
        const base=value===undefined?old.base:value;
        return {base,decorations:decorations(base,tr.doc)};
      }
    },
    props:{decorations:state=>draftTrackingKey.getState(state)?.decorations??DecorationSet.empty}
  });
}
