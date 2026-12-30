import type {Editor} from '@tiptap/react';
import {addRowAfter,addRowBefore,TableMap,selectedRect,fixTables,splitCell} from '@tiptap/pm/tables';
import {EditorState} from '@tiptap/pm/state';
import {ySyncPluginKey,yUndoPluginKey,prosemirrorJSONToYDoc} from '@tiptap/y-tiptap';
import {inspectExperimentalOrder,readContent,validateContent} from '@converge/shared';
import * as Y from 'yjs';

/** Avoid heuristic XML sibling matching when a row insertion also changes
 * the previous row's rowspan. Use the exact PM insertion boundary, retain
 * all old integrated rows/cells, and compare a staged candidate before
 * applying one undoable CRDT update. Only opt-in main-content tables. */
export function insertPhysicalSpanRow(editor:Editor,before:boolean):boolean|null{
 if(process.env.NEXT_PUBLIC_TEST_TABLE_ORDER!=='1')return null;
 const reject=(reason:string)=>{console.warn("Span row insertion rejected: "+reason);return false;};
 const state=editor.state,sync=ySyncPluginKey.getState(state);
 if(!editor.isEditable||editor.isDestroyed||!(sync?.doc instanceof Y.Doc)||sync.type!==sync.doc.getXmlFragment('content'))return null;
 let area:ReturnType<typeof selectedRect>;
 try{area=selectedRect(state);}catch{return null;}
 if(!area.table.content.content.some(r=>r.content.content.some(c=>c.attrs.rowspan>1)))return null;
 const tablePos=area.tableStart-1,index=state.doc.resolve(tablePos).index(0);
 if(state.doc.child(index)!==area.table)return null;
 const doc: Y.Doc=sync.doc;
 const old=inspectExperimentalOrder(doc,index);
 if(old.status==='invalid'||old.status==='conflict'||old.joined.length||old.hidden.row.length||old.hidden.column.length)return reject("guard-1");
 if(!old.heads.row.length&&!old.heads.column.length)return null;
 const at=before?area.top:area.bottom;
 const commands=before?addRowBefore:addRowAfter;
 let candidate:import('@tiptap/pm/state').Transaction|undefined;
 if(!commands(state,tr=>{candidate=tr;})||!candidate)return reject("guard-2");
 // PM table commands may rely on the table-editing appendTransaction
 // to fill missing slots. Perform that repair on a detached state first.
 const isolated=EditorState.create({schema:state.schema,doc:candidate.doc});
 const repaired=fixTables(isolated);
 const desired=repaired?.doc??candidate.doc;
 const next=desired.nodeAt(tablePos);
 if(!next||next.type!==area.table.type||next.childCount!==area.table.childCount+1||!area.table.sameMarkup(next))return reject("guard-3");
 const map=TableMap.get(next);
 if(map.problems?.length||map.width!==area.map.width||map.height!==area.map.height+1||map.width*map.height>4096)return reject('grid '+JSON.stringify({problems:map.problems,width:map.width,height:map.height,oldWidth:area.map.width,oldHeight:area.map.height}));
 validateContent(desired.toJSON());
 if(!state.doc.eq(state.schema.nodeFromJSON(readContent(doc))))return reject("guard-5");
 const stage=new Y.Doc(),template=prosemirrorJSONToYDoc(state.schema,{type:'doc',content:[next.toJSON()]},'content');
 try{
  Y.applyUpdate(stage,Y.encodeStateAsUpdate(doc));
  const table=stage.getXmlFragment('content').get(index);
  const fresh=template.getXmlFragment('content').get(0);
  if(!(table instanceof Y.XmlElement)||!(fresh instanceof Y.XmlElement)||table.length!==area.table.childCount)return reject("guard-6");
  for(let r=0;r<area.table.childCount;r++){
   const a=area.table.child(r),b=next.child(r>=at?r+1:r),row=table.get(r);
   if(!(row instanceof Y.XmlElement)||!a.sameMarkup(b)||a.childCount!==b.childCount||row.length!==a.childCount)return reject("guard-7");
   for(let c=0;c<a.childCount;c++){
    const x=a.child(c),y=b.child(c),xml=row.get(c);
    if(!(xml instanceof Y.XmlElement)||!x.content.eq(y.content)||!x.hasMarkup(y.type,{...y.attrs,rowspan:x.attrs.rowspan},y.marks)||![x.attrs.rowspan,x.attrs.rowspan+1].includes(y.attrs.rowspan))return reject("guard-8");
    if(x.attrs.rowspan!==y.attrs.rowspan)xml.setAttribute('rowspan',y.attrs.rowspan);
   }
  }
  const inserted=fresh.get(at);if(!(inserted instanceof Y.XmlElement))return reject("guard-9");
  table.insert(at,[inserted.clone()]);
  if(!desired.eq(state.schema.nodeFromJSON(readContent(stage))))return reject("guard-10");
  if(editor.state!==state)return reject("guard-11");
  const undo=yUndoPluginKey.getState(state)?.undoManager;undo?.stopCapturing();
  try{Y.applyUpdate(doc,Y.encodeStateAsUpdate(stage,Y.encodeStateVector(doc)),ySyncPluginKey);editor.view.focus();return true;}finally{undo?.stopCapturing();}
 }finally{stage.destroy();template.destroy();}
}

/** Split only by adding empty cells around the original integrated anchor.
 * PM supplies the desired geometry, not the authority to recreate old cells. */
export function splitPhysicalSpanCell(editor:Editor):boolean|null{
 if(process.env.NEXT_PUBLIC_TEST_TABLE_ORDER!=='1')return null;
 const state=editor.state,sync=ySyncPluginKey.getState(state);
 if(!editor.isEditable||editor.isDestroyed||!(sync?.doc instanceof Y.Doc)||sync.type!==sync.doc.getXmlFragment('content'))return null;
 let area:ReturnType<typeof selectedRect>;
 try{area=selectedRect(state);}catch{return null;}
 const pos=area.tableStart-1,index=state.doc.resolve(pos).index(0);
 if(state.doc.child(index)!==area.table)return null;
 const doc:Y.Doc=sync.doc,old=inspectExperimentalOrder(doc,index);
 if(!old.heads.row.length&&!old.heads.column.length)return null;
 if(old.status!=='ready'||old.joined.length||old.hidden.row.length||old.hidden.column.length)return false;
 let candidate:import('@tiptap/pm/state').Transaction|undefined;
 if(!splitCell(state,tr=>{candidate=tr;})||!candidate)return false;
 const desired=fixTables(EditorState.create({schema:state.schema,doc:candidate.doc}))?.doc??candidate.doc;
 const next=desired.nodeAt(pos);
 if(!next||!area.table.sameMarkup(next))return false;
 const a=area.map,b=TableMap.get(next);
 if(a.problems?.length||b.problems?.length||a.width!==b.width||a.height!==b.height||b.width*b.height>4096)return false;
 if(!state.doc.eq(state.schema.nodeFromJSON(readContent(doc))))return false;
 validateContent(desired.toJSON());
 const stage=new Y.Doc(),template=prosemirrorJSONToYDoc(state.schema,{type:'doc',content:[next.toJSON()]},'content');
 try{
  Y.applyUpdate(stage,Y.encodeStateAsUpdate(doc));
  const t=stage.getXmlFragment('content').get(index),fresh=template.getXmlFragment('content').get(0);
  if(!(t instanceof Y.XmlElement)||!(fresh instanceof Y.XmlElement))return false;
  // Index all old cell starts; each must still be a cell start in the new map.
  const starts=new Map<number,{row:number;index:number;node:import('@tiptap/pm/model').Node}>();
  area.table.forEach((row,offset,r)=>row.forEach((cell,off,c)=>{
   const rect=a.findCell(offset+1+off);
   starts.set(rect.top*a.width+rect.left,{row:r,index:c,node:cell});
  }));
  for(const slot of starts.keys()){
   const rect=b.findCell(b.map[slot]!);
   if(rect.top*b.width+rect.left!==slot)return false;
  }
  for(let r=0;r<next.childCount;r++){
   const oldRow=area.table.child(r),newRow=next.child(r),xml=t.get(r),newXml=fresh.get(r);
   if(!oldRow.sameMarkup(newRow)||!(xml instanceof Y.XmlElement)||!(newXml instanceof Y.XmlElement))return false;
   const original=xml.toArray();let rowOffset=0;
   for(let j=0;j<r;j++)rowOffset+=next.child(j).nodeSize;
   let cellOffset=0;
   for(let c=0;c<newRow.childCount;c++){
    const node=newRow.child(c),rect=b.findCell(rowOffset+1+cellOffset),slot=rect.top*b.width+rect.left;
    cellOffset+=node.nodeSize;
    const owner=a.findCell(a.map[slot]!);
    if(rect.left<owner.left||rect.top<owner.top||rect.right>owner.right||rect.bottom>owner.bottom)return false;
    const previous=starts.get(slot);
    if(previous){
     const x=previous.node,y=node,held=original[previous.index];
     if(previous.row!==r||!(held instanceof Y.XmlElement)||!x.content.eq(y.content)||!x.hasMarkup(y.type,{...y.attrs,rowspan:x.attrs.rowspan,colspan:x.attrs.colspan,colwidth:x.attrs.colwidth},y.marks))return false;
     const width=x.attrs.colwidth;
     if(JSON.stringify(y.attrs.colwidth)!==JSON.stringify(Array.isArray(width)?width.slice(0,y.attrs.colspan):width))return false;
     for(const key of ['rowspan','colspan','colwidth'])if(JSON.stringify(x.attrs[key])!==JSON.stringify(y.attrs[key])){
      if(y.attrs[key]==null)held.removeAttribute(key);else held.setAttribute(key,y.attrs[key]);
     }
    }else{
     const blank=node.type.createAndFill(node.attrs);
     if(!blank||!blank.content.eq(node.content))return false;
     const source=newXml.get(c);if(!(source instanceof Y.XmlElement))return false;
     xml.insert(c,[source.clone()]);
    }
   }
  }
  if(!desired.eq(state.schema.nodeFromJSON(readContent(stage)))||editor.state!==state)return false;
  const undo=yUndoPluginKey.getState(state)?.undoManager;undo?.stopCapturing();
  try{Y.applyUpdate(doc,Y.encodeStateAsUpdate(stage,Y.encodeStateVector(doc)),ySyncPluginKey);editor.view.focus();return true;}finally{undo?.stopCapturing();}
 }finally{stage.destroy();template.destroy();}
}
