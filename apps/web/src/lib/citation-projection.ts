import {useEffect} from 'react';
import type {Editor} from '@tiptap/react';
import type {EditorState,Transaction} from '@tiptap/pm/state';
import {citationOrder,citationDisambiguations,readCitationEntry,readCitationAnchor,readCitationBibliography} from '@converge/shared';

/** A deterministic projection of the registry and first-use order. Never
 * invent missing sources, collapse duplicates, or resolve competing styles. */
export function citationProjection(state:EditorState):Transaction|null{
 const entries:{pos:number;attrs:NonNullable<ReturnType<typeof readCitationEntry>>;raw:Record<string,unknown>}[]=[];
 const anchors:{pos:number;attrs:NonNullable<ReturnType<typeof readCitationAnchor>>;raw:Record<string,unknown>}[]=[];
 const bibliographies:{pos:number;attrs:NonNullable<ReturnType<typeof readCitationBibliography>>;raw:Record<string,unknown>}[]=[];
 let invalid=false;
 state.doc.descendants((n,pos)=>{
  if(n.type.name==='citationEntry'){const attrs=readCitationEntry(n.attrs);if(attrs)entries.push({pos,attrs,raw:n.attrs});else invalid=true;}
  if(n.type.name==='citationInline'){const attrs=readCitationAnchor(n.attrs);if(attrs)anchors.push({pos,attrs,raw:n.attrs});else invalid=true;}
  if(n.type.name==='citationBibliography'){const attrs=readCitationBibliography(n.attrs);if(attrs)bibliographies.push({pos,attrs,raw:n.attrs});else invalid=true;}
 });
 if(invalid||!entries.length||entries.length>200||bibliographies.length>1)return null;
 const byId=new Map(entries.map(e=>[e.attrs.source.id,e.attrs.source]));
 if(byId.size!==entries.length||anchors.some(a=>!byId.has(a.attrs.source.id)))return null;
 const style=bibliographies[0]?.attrs.style??entries[0]!.attrs.style;
 // Without an explicit bibliography, the registry must agree on the style.
 if(!bibliographies.length&&entries.some(e=>e.attrs.style!==style))return null;
 const ordered=citationOrder([...byId.values()],style,[...new Set(anchors.map(a=>a.attrs.source.id))]);
 const rank=new Map(ordered.map((s,i)=>[s.id,i+1])),hints=citationDisambiguations(ordered,style),tr=state.tr;
 function patch(pos:number,old:Record<string,unknown>,next:Record<string,unknown>){
  if(Object.keys(next).some(k=>JSON.stringify(old[k])!==JSON.stringify(next[k])))tr.setNodeMarkup(pos,undefined,{...old,...next});
 }
 const used=new Set(anchors.map(a=>a.attrs.source.id));
 for(const e of entries)patch(e.pos,e.raw,{style,number:rank.get(e.attrs.source.id),...hints.get(e.attrs.source.id),hidden:!!bibliographies.length||(style==='IEEE'&&!used.has(e.attrs.source.id))});
 for(const a of anchors)patch(a.pos,a.raw,{source:byId.get(a.attrs.source.id),style,number:rank.get(a.attrs.source.id),...hints.get(a.attrs.source.id)});
 const b=bibliographies[0];if(b){const used=new Set(anchors.map(a=>a.attrs.source.id));patch(b.pos,b.raw,{sources:style==='IEEE'?ordered.filter(s=>used.has(s.id)):ordered});}
 return tr.docChanged?tr.setMeta('addToHistory',false).setMeta('citationProjection',true):null;
}

/** Recompute only after the current editor transaction has finished.
 * A second pass is a no-op; read-only clients never dispatch a write. */
export function useCitationProjection(editor:Editor|null,writable:boolean){
 useEffect(()=>{
  if(!editor||!writable)return;
  let active=true,queued=false;
  const schedule=()=>{
   if(queued)return;queued=true;
   queueMicrotask(()=>{
    queued=false;
    if(!active||editor.isDestroyed||!editor.isEditable)return;
    const tr=citationProjection(editor.state);
    if(tr)editor.view.dispatch(tr);
   });
  };
  const handler=({transaction}:{transaction:Transaction})=>{if(transaction.docChanged)schedule();};
  editor.on('transaction',handler);schedule();
  return ()=>{active=false;editor.off('transaction',handler);};
 },[editor,writable]);
}
