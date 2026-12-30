import * as Y from 'yjs';
import {Fragment,Slice} from '@tiptap/pm/model';
import {createYDoc,readContent,validateContent,readPane,newPaneId,orderedPanes,editorSchema,remapPastedBookmarks,type DocumentContent} from '@converge/shared';
export type PaneAction={action:'enable'|'create'|'rename'|'copy'|'delete'|'move';id?:string;title?:string;parentId?:string|null;direction?:'up'|'down';beforeId?:string};
const para=():DocumentContent=>({type:'paragraph'});
export function planPaneAction(before:DocumentContent,action:PaneAction){
 const original=validateContent(before);
 const nodes=structuredClone(original.content??[]);
 if(action.action==='enable'){
  if(nodes.some(n=>n.type==='documentPane'))throw Error('Tabs already enabled');
  const first=newPaneId();
  return {content:validateContent({type:'doc',content:[{type:'documentPane',attrs:{id:first,title:'Tab 1',rank:0,parentId:null},content:[{type:'doc',content:nodes}]}]}),selectedId:first};
 }
 if(!nodes.length||nodes.some(n=>n.type!=='documentPane'))throw Error('Enable tabs first');
 const found=nodes.find(n=>n.attrs?.id===action.id);
 const siblings=(parentId:string|null)=>orderedPanes(nodes).filter(n=>n.attrs?.parentId===parentId);
 let selectedId=action.id??'';
 if(action.action==='create'||action.action==='copy'){
  if(action.action==='copy'&&!found)throw Error('Tab not found');
  const parentId=action.action==='copy'?found!.attrs!.parentId:action.parentId??null;
  const group=siblings(parentId);
  const title=action.action==='copy'?String(found!.attrs!.title).slice(0,87)+' (bản sao)':action.title?.trim()||'Tab mới';
  let children=[para()];
  if(action.action==='copy'){
   const source=Fragment.fromArray((found!.content?.[0]?.content??[]).map(n=>editorSchema.nodeFromJSON(n)));
   const remapped=remapPastedBookmarks(new Slice(source,0,0));
   children=[];remapped.content.forEach(n=>children.push(n.toJSON()));
  }
  selectedId=newPaneId();
  nodes.push({type:'documentPane',attrs:{id:selectedId,title,rank:group.length?Math.max(...group.map(n=>Number(n.attrs!.rank)))+1:0,parentId},content:[{type:'doc',content:children}]});
 }else{
  if(!found)throw Error('Tab not found');
  if(action.action==='rename'){if(!action.title?.trim())throw Error('Tab name required');found.attrs={...found.attrs,title:action.title.trim()};}
  else if(action.action==='delete'){
   const removed=new Set([String(found.attrs?.id)]);
   for(let pass=0;pass<nodes.length;pass++)for(const n of nodes)if(removed.has(String(n.attrs?.parentId)))removed.add(String(n.attrs?.id));
   if(removed.size===nodes.length)throw Error('Cannot delete all tabs');
   for(let i=nodes.length-1;i>=0;i--)if(removed.has(String(nodes[i]!.attrs?.id)))nodes.splice(i,1);
   selectedId=String(orderedPanes(nodes)[0]?.attrs?.id??'');
  }else if(action.action==='move'){
   const parentId=action.parentId===undefined?found.attrs!.parentId:action.parentId;
   if(parentId!==found.attrs!.parentId){
    const group=siblings(parentId);found.attrs={...found.attrs,parentId,rank:group.length?Math.max(...group.map(n=>Number(n.attrs!.rank)))+1:0};
   }else if(action.beforeId){
    const group=siblings(parentId);const dest=group.find(n=>n.attrs?.id===action.beforeId);if(!dest||dest===found)throw Error('Invalid drop target');
    group.splice(group.indexOf(found),1);group.splice(group.indexOf(dest),0,found);group.forEach((n,i)=>{n.attrs={...n.attrs,rank:i};});
   }else if(action.direction){
    const group=siblings(parentId);const i=group.indexOf(found),j=i+(action.direction==='up'?-1:1);
    if(j<0||j>=group.length)throw Error('Tab already at boundary');
    [group[i],group[j]]=[group[j]!,group[i]!];group.forEach((n,i)=>{n.attrs={...n.attrs,rank:i};});
   }
  }
 }
 return {content:validateContent({type:'doc',content:nodes}),selectedId};
}
// Existing pane subtrees remain the same Y.XmlElement. Only a new pane,
// removed pane, or its metadata changes. Enabling tabs is the sole migration.
export function applyPanePlan(doc:Y.Doc,next:DocumentContent){
 const root=doc.getXmlFragment('content'),nodes=next.content??[];
 const existing=root.toArray();
 if(existing.some(n=>!(n instanceof Y.XmlElement)||n.nodeName!=='documentPane')){
  const replacement=createYDoc(next);try{const copy=replacement.getXmlFragment('content').toArray().map(n=>{if(!(n instanceof Y.XmlElement)&&!(n instanceof Y.XmlText))throw Error('Unsupported node');return n.clone();});doc.transact(()=>{root.delete(0,root.length);root.insert(0,copy);});}finally{replacement.destroy();}return;
 }
 const map=new Map(existing.map(n=>[(n as Y.XmlElement).getAttribute('id'),n as Y.XmlElement]));
 const desired=new Set(nodes.map(n=>n.attrs?.id));
 doc.transact(()=>{
  for(let i=root.length-1;i>=0;i--){const n=root.get(i) as Y.XmlElement;if(!desired.has(n.getAttribute('id')))root.delete(i,1);}
  for(const node of nodes){
   const attrs=readPane(node.attrs)!;const current=map.get(attrs.id);
   if(current){for(const [key,value] of Object.entries(attrs)){if(value===null){current.removeAttribute(key);}else if(current.getAttribute(key)!==value)current.setAttribute(key,value as string);}continue;}
   const source=createYDoc({type:'doc',content:[{...node,attrs:{...attrs,parentId:null}}]});
   try{const copy=(source.getXmlFragment('content').get(0) as Y.XmlElement).clone();if(attrs.parentId)copy.setAttribute('parentId',attrs.parentId);root.push([copy]);}finally{source.destroy();}
  }
 });
 if(JSON.stringify(validateContent(readContent(doc)))!==JSON.stringify(next))throw Error('Tab patch readback mismatch');
}
