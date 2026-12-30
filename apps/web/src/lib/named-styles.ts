import type { Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { validateContent, isParagraphStylePreset, PARAGRAPH_STYLE_NAMES, PARAGRAPH_STYLE_ATTRS, PARAGRAPH_STYLE_MARKS, type ParagraphStylePreset, type ParagraphStylePresets } from '@converge/shared';

export const styleNames=PARAGRAPH_STYLE_NAMES;
type NamedStyle=ParagraphStylePreset;
type Styles=ParagraphStylePresets;
const paragraphAttrs:readonly string[]=PARAGRAPH_STYLE_ATTRS;
const styleMarks:readonly string[]=PARAGRAPH_STYLE_MARKS;
export function styleName(node:PMNode):string{
 return node.type.name==='heading'?String(node.attrs.level):node.type.name==='paragraph'?node.attrs.paragraphKind??'0':'';
}
export function captureStyle(editor:Editor):NamedStyle|null{
 const {$from}=editor.state.selection;
 let node:PMNode|undefined;
 for(let d=$from.depth;d>0;d--)if(styleName($from.node(d))){node=$from.node(d);break;}
 if(!node)return null;
 const attrs=Object.fromEntries(paragraphAttrs.map(k=>[k,node!.attrs[k]??null]));
 const marks=(editor.state.storedMarks??$from.marks()).filter(m=>styleMarks.includes(m.type.name)).map(m=>m.toJSON());
 return {attrs,marks};
}
const validStyle=isParagraphStylePreset;
export function loadStyles(key:string):Styles{
 try{const value=JSON.parse(localStorage.getItem(key)??'{}');return Object.fromEntries(Object.entries(value).filter(([k,v])=>styleNames.includes(k as typeof styleNames[number])&&validStyle(v))) as Styles;}catch{return {};}
}
export function saveStyles(key:string,value:Styles){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}}
export function applyNamedStyle(editor:Editor,name:string,style:NamedStyle,all:boolean){
 if(!editor.isEditable||editor.isDestroyed||!validStyle(style))return false;
 const {doc,selection,schema}=editor.state;const tr=editor.state.tr;
 const targets:{node:PMNode;pos:number}[]=[];
 doc.descendants((node,pos)=>{
  if(!styleName(node))return;
  if(all?styleName(node)===name:(selection.empty?pos<selection.from&&selection.from<pos+node.nodeSize:pos<selection.to&&pos+node.nodeSize>selection.from))targets.push({node,pos});
 });
 if(!targets.length)return false;
 for(const {node,pos} of targets){
  const attrs={...node.attrs,...Object.fromEntries(paragraphAttrs.map(k=>[k,style.attrs[k]??null]))};
  tr.setNodeMarkup(pos,undefined,attrs);
  node.descendants((child,offset)=>{
   if(!child.isText)return;
   const from=pos+1+offset,to=from+child.nodeSize;
   for(const mark of child.marks)if(styleMarks.includes(mark.type.name))tr.removeMark(from,to,mark);
   for(const mark of style.marks)tr.addMark(from,to,schema.markFromJSON(mark));
  });
 }
 if(selection.empty&&selection.$from.parent.content.size===0)tr.setStoredMarks(style.marks.map(mark=>schema.markFromJSON(mark)));
 validateContent(tr.doc.toJSON());
 const undo=yUndoPluginKey.getState(editor.state)?.undoManager;
 undo?.stopCapturing();editor.view.dispatch(tr.scrollIntoView());undo?.stopCapturing();editor.view.focus();return true;
}
export function resetNamedStyle(editor:Editor,name:string){
 return applyNamedStyle(editor,name,{attrs:{},marks:[]},true);
}
