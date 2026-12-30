"use client";
import {useRef,useState} from 'react';
import {Extension} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {EditorContent,useEditor,type Editor} from '@tiptap/react';
import {AddMarkStep,RemoveMarkStep,ReplaceStep,Step,StepMap} from '@tiptap/pm/transform';
import type {Node as PMNode} from '@tiptap/pm/model';
import {makeEditorExtensions,validateContent,isSafeLink} from '@converge/shared';
import {applyTransaction} from '@/lib/table-tools';

/** A local draft may edit text inside existing blocks or append entirely new
 * plain blocks. Existing containers and inline objects must not be replaced. */
export function checkedRichStep(local:PMNode,step:Step):PMNode{
 if(!(step instanceof AddMarkStep||step instanceof RemoveMarkStep||step instanceof ReplaceStep)||step.from<0||step.to>local.content.size||step.from>step.to)throw Error('Thao tác vượt phạm vi nội dung ô.');
 const from=local.resolve(step.from),to=local.resolve(step.to);
 const inline=from.sameParent(to)&&from.parent.isTextblock;
 if(inline){
  if(step instanceof ReplaceStep&&(step.slice.openStart!==0||step.slice.openEnd!==0||step.slice.content.content.some(n=>!n.isText&&n.type.name!=='hardBreak')))throw Error('Không thể thay thế cấu trúc hoặc đối tượng nội tuyến.');
  local.nodesBetween(step.from,step.to,n=>{if(n.isInline&&!n.isText&&n.type.name!=='hardBreak')throw Error('Không thể thay đổi đối tượng nội tuyến đã tồn tại.');});
 }else{
  // Explicit append-only blocks. No split/join of existing paragraphs,
  // no wrapping existing children, no removal of existing object anchors.
  const safe=(n:PMNode):boolean=>n.isText||['paragraph','heading','hardBreak','bulletList','orderedList','listItem'].includes(n.type.name)&&n.content.content.every(safe);
  if(!(step instanceof ReplaceStep)||step.from!==step.to||from.depth!==0||step.slice.openStart!==0||step.slice.openEnd!==0||!step.slice.content.childCount||!step.slice.content.content.every(n=>n.isBlock&&safe(n)))throw Error('Chỉ hỗ trợ thêm khối mới tại ranh giới giữa các đoạn; không tách/gộp khối hiện có.');
 }
 const applied=step.apply(local);
 if(applied.failed||!applied.doc)throw Error('Thao tác rich-text không hợp lệ.');
 applied.doc.check();return applied.doc;
}
export function replayRichCell(editor:Editor,physicalFrom:number,initial:PMNode,steps:unknown[],result:unknown){
 if(!editor.isEditable||editor.isDestroyed||steps.length>512)throw Error('Phiên chỉnh sửa không hợp lệ hoặc quá nhiều thao tác.');
 const schema=editor.state.schema,cell=editor.state.doc.nodeAt(physicalFrom);
 if(!cell||!cell.eq(initial)||!['tableCell','tableHeader'].includes(cell.type.name))throw Error('Ô đã thay đổi.');
 const expected=schema.nodeFromJSON(validateContent(result));
 const tr=editor.state.tr;
 let local=schema.topNodeType.create(null,initial.content);
 const offset=physicalFrom+1;
 for(const json of steps){
  const step=Step.fromJSON(schema,json);
  local=checkedRichStep(local,step);
  const mapped=step.map(StepMap.offset(offset));
  if(!mapped||tr.maybeStep(mapped).failed)throw Error('Không thể ánh xạ thao tác đến ô gốc.');
 }
 const desired=cell.copy(expected.content);desired.check();
 if(!local.eq(expected)||!tr.doc.nodeAt(physicalFrom)?.eq(desired))throw Error('Đọc lại bản rich-text không trùng khớp.');
 // Compare the complete document, not just the edited cell.
 const whole=editor.state.tr.replaceWith(physicalFrom,physicalFrom+cell.nodeSize,desired).doc;
 if(!whole.eq(tr.doc))throw Error('Thao tác ảnh hưởng vùng bên ngoài ô.');
 if(tr.docChanged&&!applyTransaction(editor,tr))throw Error('Không lưu được ô rich-text.');
}

export function ExperimentalRichCell({initial,stale,onSave,onCancel}:{initial:PMNode;stale:boolean;onSave:(steps:unknown[],result:unknown)=>void;onCancel:()=>void}){
 const steps=useRef<unknown[]>([]);
 const [link,setLink]=useState(''),[color,setColor]=useState('#1d4ed8'),[revision,setRevision]=useState(0),[warning,setWarning]=useState('');
 const editor=useEditor({
  immediatelyRender:false,
  extensions:[...makeEditorExtensions({history:true}),Extension.create({name:'boundedRichCellDraft',addProseMirrorPlugins(){return [new Plugin({filterTransaction(tr,state){if(!tr.docChanged)return true;try{let local=state.doc;for(const step of tr.steps)local=checkedRichStep(local,step);return local.eq(tr.doc);}catch(e){setWarning(e instanceof Error?e.message:'Thao tác chưa được hỗ trợ.');return false;}}})];}})],
  content:{type:'doc',content:initial.content.toJSON()},
  editorProps:{attributes:{'aria-label':'Nội dung rich-text ô logic',role:'textbox','aria-multiline':'true',style:'min-height:48px;padding:8px;border:1px solid currentColor;white-space:pre-wrap'}},
  onTransaction:({transaction,appendedTransactions})=>{for(const tr of [transaction,...appendedTransactions])if(tr.docChanged)steps.current.push(...tr.steps.map(s=>s.toJSON()));setRevision(n=>n+1);}
 });
 void revision;
 const disabled=stale||!editor;
 return <section aria-label="Soạn thảo rich-text ô logic">
  <p>Chỉnh văn bản trong nhiều đoạn, danh sách và bảng lồng. Giữ nguyên khối và đối tượng đã có; thêm đoạn hoặc danh sách mới bằng nút bên dưới.</p>
  <div role="toolbar" aria-label="Định dạng ô logic" style={{display:'flex',flexWrap:'wrap',gap:4}}>
   <button type="button" disabled={disabled} aria-pressed={editor?.isActive('bold')} onClick={()=>editor?.chain().focus().toggleBold().run()}>Đậm</button>
   <button type="button" disabled={disabled} aria-pressed={editor?.isActive('italic')} onClick={()=>editor?.chain().focus().toggleItalic().run()}>Nghiêng</button>
   <button type="button" disabled={disabled} aria-pressed={editor?.isActive('underline')} onClick={()=>editor?.chain().focus().toggleUnderline().run()}>Gạch chân</button>
   <button type="button" disabled={disabled} aria-pressed={editor?.isActive('strike')} onClick={()=>editor?.chain().focus().toggleStrike().run()}>Gạch ngang</button>
   <button type="button" disabled={disabled} onClick={()=>editor?.chain().focus().toggleHighlight({color:'#fff2a8'}).run()}>Tô sáng</button>
   <label>Màu chữ<input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>
   <button type="button" disabled={disabled} onClick={()=>editor?.chain().focus().setColor(color).run()}>Áp dụng màu</button>
   <label>Liên kết<input aria-label="Địa chỉ liên kết ô" value={link} onChange={e=>setLink(e.target.value)}/></label>
   <button type="button" disabled={disabled||!isSafeLink(link)} onClick={()=>editor?.chain().focus().setLink({href:link}).run()}>Áp dụng liên kết</button>
   <button type="button" disabled={disabled} onClick={()=>editor?.chain().focus().unsetLink().run()}>Bỏ liên kết</button>
   <button type="button" disabled={disabled} onClick={()=>editor?.commands.insertContentAt(editor.state.doc.content.size,{type:'paragraph'})}>Thêm đoạn cuối ô</button>
   <button type="button" disabled={disabled} onClick={()=>editor?.commands.insertContentAt(editor.state.doc.content.size,{type:'bulletList',content:[{type:'listItem',content:[{type:'paragraph'}]}]})}>Thêm danh sách cuối ô</button>
  </div>
  <EditorContent editor={editor}/>
  {warning&&<p role="status">{warning}</p>}
  {stale&&<p>Ô hoặc thứ tự đã thay đổi. Hãy chọn lại.</p>}
  <button type="button" disabled={disabled} onClick={()=>{if(editor)onSave(steps.current,editor.getJSON());}}>Lưu rich-text ô logic</button>
  <button type="button" onClick={onCancel}>Hủy rich-text</button>
 </section>;
}
