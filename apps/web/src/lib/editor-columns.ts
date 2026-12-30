import type {Editor} from '@tiptap/react';
import {Fragment,Slice,type Node as PMNode} from '@tiptap/pm/model';
import {ReplaceAroundStep} from '@tiptap/pm/transform';
import {TextSelection} from '@tiptap/pm/state';
import {yUndoPluginKey} from '@tiptap/y-tiptap';
import {validateContent} from '@converge/shared';

export type ColumnSettings={count:1|2|3;gap:number;separator:boolean};
function regionAt(editor:Editor){const {$from,$to}=editor.state.selection;
 for(let depth=$from.depth;depth>0;depth--)if($from.node(depth).type.name==='columnRegion'&&$to.depth>=depth&&$from.node(depth)===$to.node(depth))return {node:$from.node(depth),pos:$from.before(depth),depth};
 return null;
}
export function currentColumns(editor:Editor|null):ColumnSettings{const region=editor&&regionAt(editor);return region?{count:region.node.attrs.count,gap:region.node.attrs.gap,separator:region.node.attrs.separator}:{count:1,gap:12,separator:false};}
function selectedRange(editor:Editor){
 const {doc,selection}=editor.state;const from=selection.from,to=selection.to;let start=-1,end=-1;const nodes:PMNode[]=[];
 doc.forEach((node,pos)=>{const stop=pos+node.nodeSize;if(stop>from&&pos<Math.max(from+1,to)){if(start<0)start=pos;end=stop;nodes.push(node);}});
 if(start<0||!nodes.length||nodes.some(n=>!['paragraph','heading'].includes(n.type.name)))return null;
 return {start,end,nodes};
}
export function canSetColumns(editor:Editor|null){return !!editor?.isEditable&&!!(regionAt(editor)||selectedRange(editor));}
function dispatch(editor:Editor,tr:ReturnType<Editor['state']['tr']['setMeta']>){validateContent(tr.doc.toJSON());if(!tr.docChanged)return false;const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();editor.view.dispatch(tr.scrollIntoView());undo?.stopCapturing();editor.commands.focus();return true;}
export function setColumns(editor:Editor,settings:ColumnSettings){
 if(!canSetColumns(editor)||!Number.isInteger(settings.count)||settings.count<1||settings.count>3||!Number.isFinite(settings.gap)||settings.gap<4||settings.gap>30)throw Error('Chỉ áp dụng bố cục cột cho các đoạn văn/tiêu đề liên tiếp.');
 const {state}=editor,region=regionAt(editor),tr=state.tr;
 if(region){
  if(settings.count!==1){if(Array.from({length:region.node.childCount},(_,i)=>region.node.child(i)).filter(n=>n.type.name==='columnBreak').length>=settings.count)throw Error('Hãy xóa bớt ngắt cột trước khi giảm số cột.');tr.setNodeMarkup(region.pos,undefined,settings);return dispatch(editor,tr);}
  // Remove only column break markers, then lift the unchanged child content.
  for(let i=region.node.childCount-1;i>=0;i--){let pos=region.pos+1;for(let j=0;j<i;j++)pos+=region.node.child(j).nodeSize;const child=region.node.child(i);if(child.type.name==='columnBreak')tr.delete(pos,pos+child.nodeSize);}
  const node=tr.doc.nodeAt(region.pos)!;
  if(node.type.name!=='columnRegion')throw Error('Vùng cột không hợp lệ.');
  tr.step(new ReplaceAroundStep(region.pos,region.pos+node.nodeSize,region.pos+1,region.pos+node.nodeSize-1,Slice.empty,0,true));
  return dispatch(editor,tr);
 }
 if(settings.count===1)return false;
 const range=selectedRange(editor)!;
 const wrapper=state.schema.nodes.columnRegion!.create(settings);
 tr.step(new ReplaceAroundStep(range.start,range.end,range.start,range.end,new Slice(Fragment.from(wrapper),0,0),1,true));
 return dispatch(editor,tr);
}
export function canInsertColumnBreak(editor:Editor|null){
 if(!editor?.isEditable||!editor.state.selection.empty)return false;
 const region=regionAt(editor);if(!region)return false;
 const {$from}=editor.state.selection;
 return $from.depth===region.depth+1&&['paragraph','heading'].includes($from.parent.type.name)&&Array.from({length:region.node.childCount},(_,i)=>region.node.child(i)).filter(n=>n.type.name==='columnBreak').length<region.node.attrs.count-1;
}
export function insertColumnBreak(editor:Editor){
 if(!canInsertColumnBreak(editor))return false;
 const {state}=editor,{$from}=state.selection,offset=$from.parentOffset,parent=$from.parent;
 const tr=state.tr;let at:number;
 if(offset===0){at=$from.before();tr.insert(at,state.schema.nodes.columnBreak!.create());at+=1+1;}
 else if(offset===parent.content.size){at=$from.after();tr.insert(at,Fragment.fromArray([state.schema.nodes.columnBreak!.create(),state.schema.nodes.paragraph!.create()]));at+=2;}
 else{tr.split($from.pos);at=$from.pos+1;tr.insert(at,state.schema.nodes.columnBreak!.create());at+=2;}
 tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size,at)),1));
 return dispatch(editor,tr);
}
