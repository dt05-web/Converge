"use client";
import {useEffect,useRef,useState} from 'react';
import {Schema, type Node as PMNode, type MarkSpec} from '@tiptap/pm/model';
import {EditorState,TextSelection} from '@tiptap/pm/state';
import {EditorView} from '@tiptap/pm/view';
import {toggleMark,splitBlockAs,baseKeymap} from '@tiptap/pm/commands';
import {keymap} from '@tiptap/pm/keymap';
import {history,undo,redo,closeHistory} from '@tiptap/pm/history';
import {isRunningDesign,runningParagraphs,RUNNING_FONTS,type RunningDesign,type RunningRun,type RunningFieldKind} from '@converge/shared';

const mark=(tag:string):MarkSpec=>({parseDOM:[{tag}],toDOM:()=>[tag,0]});
const style=(property:string,valid:(v:string)=>boolean):MarkSpec=>({attrs:{value:{}},parseDOM:[{style:property,getAttrs:value=>typeof value==='string'&&valid(value)?{value}:false}],toDOM:m=>['span',{style:property+': '+m.attrs.value},0]});
const schema=new Schema({nodes:{
  doc:{content:'paragraph+'},
  paragraph:{content:'inline*',attrs:{align:{default:'center'}},toDOM:n=>['p',{style:'text-align:'+n.attrs.align},0],parseDOM:[{tag:'p'}]},
  text:{group:'inline'},
  lineBreak:{inline:true,group:'inline',atom:true,selectable:false,toDOM:()=>['br'],parseDOM:[{tag:'br'}]},
  runningField:{inline:true,group:'inline',atom:true,attrs:{kind:{default:'PAGE'}},selectable:true,parseDOM:[{tag:'span[data-running-field]',getAttrs:el=>({kind:(el as HTMLElement).dataset.runningField})}],toDOM:n=>['span',{'data-running-field':n.attrs.kind,contenteditable:'false',class:'running-inline-field'},n.attrs.kind==='PAGE'?'Số trang':'Tổng số trang']}
},marks:{bold:mark('strong'),italic:mark('em'),underline:mark('u'),strike:mark('s'),font:style('font-family',v=>RUNNING_FONTS.includes(v as RunningRun['font'] & string)),size:style('font-size',v=>/^\d+(?:\.\d+)?pt$/.test(v)&&parseFloat(v)>=8&&parseFloat(v)<=24),color:style('color',v=>/^#[0-9a-f]{6}$/i.test(v))}});
const splitBlock=splitBlockAs(node=>({type:schema.nodes.paragraph!,attrs:{align:node.attrs.align??'center'}}));
function toNode(design:RunningDesign){
  return schema.node('doc',null,runningParagraphs(design).map(p=>schema.nodes.paragraph!.create({align:p.align},p.runs.flatMap(run=>{
    const marks=[...(['bold','italic','underline','strike'] as const).filter(k=>run[k]).map(k=>schema.marks[k]!.create()),...(['font','size','color'] as const).filter(k=>run[k]!==undefined).map(k=>schema.marks[k]!.create({value:k==='size'?run[k]+'pt':run[k]}))];
    if(run.text==='\n')return [schema.nodes.lineBreak!.create()];
    if(run.field)return [schema.nodes.runningField!.create({kind:run.field},null,marks)];
    return run.text?[schema.text(run.text,marks)]:[];
  }))));
}
function fromNode(doc:PMNode,base:RunningDesign):RunningDesign{
  const runs:RunningRun[]=[],paragraphAligns:NonNullable<RunningDesign['paragraphAligns']>=[];
  doc.forEach((p,_offset,index)=>{
    if(index)runs.push({text:'\n',paragraph:true});
    paragraphAligns.push(p.attrs.align);
    p.forEach(n=>{
      const run:RunningRun={text:n.type.name==='lineBreak'?'\n':n.text??''};
      if(n.type.name==='runningField')run.field=n.attrs.kind;
      for(const m of n.marks){
        const k=m.type.name;
        if(k==='bold'||k==='italic'||k==='underline'||k==='strike')run[k]=true;
        else if(k==='font')run.font=m.attrs.value;
        else if(k==='size')run.size=parseFloat(m.attrs.value);
        else if(k==='color')run.color=m.attrs.value;
      }
      runs.push(run);
    });
  });
  const align=paragraphAligns[0]??'center';
  return {...base,align:align==='center'&&!base.align?undefined:align,paragraphAligns:paragraphAligns.length>1?paragraphAligns:undefined,runs};
}
export function RunningInlineEditor({label,initial,onSave,onCancel}:{label:string;initial:RunningDesign;onSave:(design:RunningDesign)=>void;onCancel:()=>void}){
  const host=useRef<HTMLDivElement>(null);
  const view=useRef<EditorView|null>(null);
  const base=useRef(initial);
  const completed=useRef(false);
  const callbacks=useRef({onSave,onCancel});callbacks.current={onSave,onCancel};
  const [error,setError]=useState('');
  const [alignment,setAlignment]=useState(initial.align??'center');
  function save(){if(completed.current||!view.current)return;const value=fromNode(view.current.state.doc,base.current);if(!isRunningDesign(value)){setError('Nội dung quá dài hoặc có định dạng không hợp lệ.');return;}completed.current=true;callbacks.current.onSave(value);}
  function cancel(){if(completed.current)return;completed.current=true;callbacks.current.onCancel();}
  useEffect(()=>{
    const doc=toNode(base.current);
    const editor=new EditorView(host.current!,{state:EditorState.create({schema,doc,selection:TextSelection.atEnd(doc),plugins:[history(),keymap({'Mod-z':undo,'Mod-y':redo,'Mod-Shift-z':redo,'Mod-b':toggleMark(schema.marks.bold!),'Mod-i':toggleMark(schema.marks.italic!),'Mod-u':toggleMark(schema.marks.underline!)}),keymap(baseKeymap)]}),
      attributes:{role:'textbox','aria-label':'Sửa '+label.toLowerCase(),'aria-multiline':'true',class:'running-inline-input'},
      dispatchTransaction(tr){const next=editor.state.apply(tr);if(tr.docChanged&&!isRunningDesign(fromNode(next.doc,base.current))){setError('Tối đa 180 ký tự và 24 đoạn/field.');return;}editor.updateState(next);setAlignment(next.selection.$from.parent.attrs.align??'center');setError('');},
      handleKeyDown(_view,event){if(_view.composing||event.isComposing||event.keyCode===229||event.key==='Process')return false;if(event.key==='Escape'){cancel();return true;}if(event.key==='Enter'){if(event.ctrlKey||event.metaKey){splitBlock(_view.state,_view.dispatch);return true;}if(event.shiftKey){const v=view.current;if(v)v.dispatch(v.state.tr.replaceSelectionWith(schema.nodes.lineBreak!.create()));}else save();return true;}return false;},
      handlePaste(v,event){const content=event.clipboardData?.getData('text/plain');if(content===undefined)return false;v.dispatch(v.state.tr.insertText(content.replace(/[\u0000-\u001f\u007f]/g,' ')));return true;}
    });
    view.current=editor;editor.focus();return()=>{view.current=null;editor.destroy();};
  },[label]);
  function format(k:string,value?:string){const v=view.current;if(!v)return;const type=schema.marks[k]!;if(value!==undefined){const {from,to,empty}=v.state.selection;const tr=v.state.tr;const m=type.create({value});if(empty)tr.addStoredMark(m);else tr.removeMark(from,to,type).addMark(from,to,m);v.dispatch(tr);}else toggleMark(type)(v.state,v.dispatch);v.focus();}
  function insert(kind:RunningFieldKind){const v=view.current;if(!v)return;v.dispatch(v.state.tr.replaceSelectionWith(schema.nodes.runningField!.create({kind})));v.focus();}
  return <div className="running-inline-editor" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))save();}}>
    <div ref={host}/>
    <div className="running-inline-toolbar" onMouseDown={e=>{if((e.target as HTMLElement).closest('button'))e.preventDefault();}}>
      {(['bold','italic','underline','strike'] as const).map((key,i)=><button key={key} type="button" aria-label={['Đậm vùng đầu/chân','Nghiêng vùng đầu/chân','Gạch chân vùng đầu/chân','Gạch ngang vùng đầu/chân'][i]} onClick={()=>format(key)}>{['B','I','U','S'][i]}</button>)}
      <select aria-label="Font vùng đầu/chân" defaultValue="" onChange={e=>{if(e.target.value)format('font',e.target.value);}}><option value="">Font</option>{RUNNING_FONTS.map(font=><option key={font}>{font}</option>)}</select>
      <select aria-label="Cỡ chữ vùng đầu/chân" defaultValue="" onChange={e=>{if(e.target.value)format('size',e.target.value+'pt');}}><option value="">Cỡ</option>{[8,10,12,14,16,18,20,24].map(n=><option key={n}>{n}</option>)}</select>
      <input type="color" aria-label="Màu chữ vùng đầu/chân" defaultValue="#000000" onChange={e=>format('color',e.target.value)}/>
      <select aria-label="Căn vùng đầu/chân" value={alignment} onChange={e=>{const align=e.target.value as RunningDesign['align'];const v=view.current;if(v){const tr=v.state.tr;v.state.doc.nodesBetween(v.state.selection.from,v.state.selection.to,(node,pos)=>{if(node.type.name==='paragraph')tr.setNodeMarkup(pos,undefined,{align});});if(!tr.docChanged){const pos=v.state.selection.$from.before();tr.setNodeMarkup(pos,undefined,{align});}v.dispatch(closeHistory(tr));v.focus();}}}><option value="left">Trái</option><option value="center">Giữa</option><option value="right">Phải</option></select>
      <button type="button" onClick={()=>insert('PAGE')}>Chèn số trang</button><button type="button" onClick={()=>insert('NUMPAGES')}>Chèn tổng số trang</button>
      <button type="button" onClick={()=>{const v=view.current;if(v){v.dispatch(v.state.tr.replaceSelectionWith(schema.nodes.lineBreak!.create()));v.focus();}}}>Xuống dòng</button>
      <button type="button" onClick={()=>{const v=view.current;if(v){splitBlock(v.state,v.dispatch);v.focus();}}}>Đoạn mới</button>
      <button type="button" onClick={save}>Lưu vùng</button><button type="button" onClick={cancel}>Hủy</button>
    </div>
    {error&&<small role="alert">{error}</small>}
  </div>;
}
