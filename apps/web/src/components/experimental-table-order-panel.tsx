"use client";
import {useEffect,useReducer,useState} from 'react';
import type {Editor} from '@tiptap/react';
import type {Node as PMNode} from '@tiptap/pm/model';
import * as Y from 'yjs';
import {validateContent,readContent,inspectExperimentalOrder,proposeExperimentalOrder,resolveExperimentalCell,experimentalEffectiveOrder,planExperimentalTopologyReview,reviewExperimentalTopology,reviewExperimentalVisibility,reviewExperimentalCellMerge} from '@converge/shared';
import {TableMap} from '@tiptap/pm/tables';
import {tableArea,sortedRowOrder,moveAxisOrder,applyTransaction} from '@/lib/table-tools';
import {ExperimentalRichCell,replayRichCell} from './experimental-rich-cell';
type Order=ReturnType<typeof inspectExperimentalOrder>;
const joinGroups=(joined:Order['joined']):string[][]=>joined.length?(typeof joined[0]==='string'?[joined as string[]]:joined as string[][]):[];
const groupKey=(group:string[])=>JSON.stringify([...group].sort());
type Preview={expected:Order;doc:PMNode;path:number[];axis:'row'|'column';order:string[];table:PMNode};
function current(editor:Editor,doc:Y.Doc){
 const area=tableArea(editor);if(!area)throw Error('Chọn một ô trong bảng.');
 const raw=validateContent(readContent(doc));
 if(JSON.stringify(raw)!==JSON.stringify(validateContent(editor.state.doc.toJSON())))throw Error('Bản dữ liệu và trình soạn thảo chưa trùng nhau.');
 const at=editor.state.doc.resolve(area.tableStart-1),path=Array.from({length:at.depth+1},(_,i)=>at.index(i));
 const order=inspectExperimentalOrder(doc,path);
 return {path,order,area};
}
function Grid({table,onCell}:{table:PMNode;onCell?:(row:number,column:number)=>void}){
 const map=TableMap.get(table),height=Math.min(10,map.height),width=Math.min(8,map.width);
 return <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse'}}><tbody>{Array.from({length:height},(_,r)=><tr key={r}>{Array.from({length:width},(_,c)=>{
  const off=map.map[r*map.width+c]!,rect=map.findCell(off);if(rect.top!==r||rect.left!==c)return null;
  const cell=table.nodeAt(off)!,Tag=cell.type.name==='tableHeader'?'th':'td';
  return <Tag key={c} rowSpan={Math.min(height,rect.bottom)-r} colSpan={Math.min(width,rect.right)-c} style={{border:'1px solid currentColor',padding:'4px 6px'}}>{onCell?<button type="button" aria-label={'Sửa ô logic hàng '+(r+1)+' cột '+(c+1)} onClick={()=>onCell(r,c)} style={{width:'100%',textAlign:'left',overflowWrap:'anywhere'}}>{cell.textContent.slice(0,120)}</button>:cell.textContent.slice(0,120)}</Tag>;
 })}</tr>)}</tbody></table>{(height<map.height||width<map.width)&&<small>Giới hạn hiển thị 10 × 8 ô.</small>}</div>;
}
/** Isolated browser research interface. The actual editor always edits the
 * physical XML. No projected PM transaction is dispatched to ySync. */
export function ExperimentalTableOrderPanel({editor,doc}:{editor:Editor;doc:Y.Doc}){
 const [,refresh]=useReducer(n=>n+1,0);
 const [preview,setPreview]=useState<Preview|null>(null);
 const [error,setError]=useState('');
 const [topologyDraft,setTopologyDraft]=useState<{expected:Order;doc:PMNode;path:number[];orders:{row:string[];column:string[]};inserted:{row:string[];column:string[]};table:PMNode;invalidPlacement?:boolean}|null>(null);
 const [visibilityDraft,setVisibilityDraft]=useState<{expected:Order;doc:PMNode;path:number[];axis:'row'|'column';hidden:string[];table:PMNode;status:Order['status']}|null>(null);
 const [joinDraft,setJoinDraft]=useState<{expected:Order;doc:PMNode;path:number[];ids:Order['joined'];table:PMNode;status:Order['status']}|null>(null);
 const [splitSelection,setSplitSelection]=useState<{tableId:string;key:string}|null>(null);
 const [joinRow,setJoinRow]=useState(2);
 const [joinLastRow,setJoinLastRow]=useState<number|null>(null);
 const [joinStart,setJoinStart]=useState(1);
 const [joinEnd,setJoinEnd]=useState(2);
 const [column,setColumn]=useState(0);
 const [destination,setDestination]=useState(1);
 const [cellDraft,setCellDraft]=useState<{row:number;column:number;path:number[];expected:ReturnType<typeof resolveExperimentalCell>;doc:PMNode;value:string}|null>(null);
 const [richDraft,setRichDraft]=useState<{row:number;column:number;expected:ReturnType<typeof resolveExperimentalCell>;doc:PMNode;initial:PMNode}|null>(null);
 const [compensation,setCompensation]=useState<{axis:'row'|'column';path:number[];expected:Order;order:string[];redo:boolean}|null>(null);
 useEffect(()=>{
  const update=()=>refresh();doc.on('afterTransaction',update);editor.on('transaction',update);
  return()=>{doc.off('afterTransaction',update);editor.off('transaction',update);};
 },[doc,editor]);
 let state:ReturnType<typeof current>|null=null;
 let blocked='';try{state=current(editor,doc);}catch(e){blocked=e instanceof Error?e.message:'Không xác minh được bảng.';}
 const live=state?.order;
 const liveGroups=live?joinGroups(live.joined):[];
 const selectedSplitKey=live&&splitSelection?.tableId===live.tableId&&liveGroups.some(group=>groupKey(group)===splitSelection.key)?splitSelection.key:'';
 const stale=!!preview&&(!live||editor.state.doc!==preview.doc||live.tableId!==preview.expected.tableId||live.topology!==preview.expected.topology||JSON.stringify(live.heads)!==JSON.stringify(preview.expected.heads));
 const cellStale=!!cellDraft&&(!live||live.status!=='ready'||editor.state.doc!==cellDraft.doc||live.tableId!==cellDraft.expected.tableId||live.topology!==cellDraft.expected.topology||JSON.stringify(live.heads)!==JSON.stringify(cellDraft.expected.heads));
 const compensationStale=!!compensation&&(!live||live.status!=='ready'||live.tableId!==compensation.expected.tableId||live.topology!==compensation.expected.topology||JSON.stringify(live.heads)!==JSON.stringify(compensation.expected.heads));
 const richStale=!!richDraft&&(!live||live.status!=='ready'||editor.state.doc!==richDraft.doc||live.tableId!==richDraft.expected.tableId||live.topology!==richDraft.expected.topology||JSON.stringify(live.heads)!==JSON.stringify(richDraft.expected.heads));
 function openRich(row:number,column:number){
  setError('');setRichDraft(null);
  try{
   if(!editor.isEditable)throw Error('Không có quyền chỉnh sửa.');
   const {path}=current(editor,doc),expected=resolveExperimentalCell(doc,path,row,column),original=editor.state.doc.nodeAt(expected.physicalFrom);
   if(!original||!['tableCell','tableHeader'].includes(original.type.name)||original.nodeSize!==expected.physicalTo-expected.physicalFrom)throw Error('Không xác minh được ô gốc.');
   setRichDraft({row,column,expected,doc:editor.state.doc,initial:original});setCellDraft(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể mở rich-text.');}
 }
 function saveRich(steps:unknown[],result:unknown){
  setError('');
  try{
   if(!richDraft||richStale||!editor.isEditable)throw Error('Bản nháp rich-text đã cũ hoặc không có quyền.');
   const {path}=current(editor,doc),now=resolveExperimentalCell(doc,path,richDraft.row,richDraft.column);
   if(JSON.stringify(now)!==JSON.stringify(richDraft.expected))throw Error('Ô đã thay đổi.');
   replayRichCell(editor,now.physicalFrom,richDraft.initial,steps,result);setRichDraft(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể lưu rich-text.');}
 }
 function openCell(row:number,column:number){
  setError('');setCellDraft(null);setRichDraft(null);
  try{
   if(!editor.isEditable)throw Error('Không có quyền chỉnh sửa.');
   const {path}=current(editor,doc),expected=resolveExperimentalCell(doc,path,row,column);
   if(!expected.editable){openRich(row,column);return;}
   setCellDraft({row,column,path,expected,doc:editor.state.doc,value:expected.text});
  }catch(e){setError(e instanceof Error?e.message:'Không thể chọn ô.');}
 }
 function saveCell(){
  setError('');
  try{
   if(!cellDraft||cellStale||!editor.isEditable||editor.isDestroyed)throw Error('Bản chỉnh sửa đã cũ hoặc không có quyền.');
   const {path}=current(editor,doc),now=resolveExperimentalCell(doc,path,cellDraft.row,cellDraft.column);
   if(JSON.stringify(now)!==JSON.stringify(cellDraft.expected)||!now.editable)throw Error('Ô đã thay đổi.');
   if(/[\r\n\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(cellDraft.value)||cellDraft.value.length>20000)throw Error('Chỉ hỗ trợ một đoạn văn bản thuần tối đa 20.000 ký tự.');
   const original=editor.state.doc.nodeAt(now.physicalFrom);
   if(!original||original.textContent!==now.text||original.nodeSize!==now.physicalTo-now.physicalFrom)throw Error('Không xác minh được vị trí ô.');
   // Preserve shared prefixes/suffixes at grapheme boundaries; never replace
   // a row, cell or paragraph node merely to update its text.
   const segmenter=new Intl.Segmenter('vi',{granularity:'grapheme'});
   const a=Array.from(segmenter.segment(now.text),s=>s.segment),b=Array.from(segmenter.segment(cellDraft.value),s=>s.segment);
   let start=0,end=0;
   while(start<Math.min(a.length,b.length)&&a[start]===b[start])start++;
   while(end<Math.min(a.length,b.length)-start&&a[a.length-1-end]===b[b.length-1-end])end++;
   const from=now.physicalFrom+2+a.slice(0,start).join('').length,to=now.physicalFrom+2+a.slice(0,a.length-end).join('').length;
   const replacement=b.slice(start,b.length-end).join('');
   if(from!==to||replacement){
    const tr=editor.state.tr.insertText(replacement,from,to);
    if(!applyTransaction(editor,tr))throw Error('Không lưu được chỉnh sửa ô.');
   }
   setCellDraft(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể lưu ô.');}
 }
 const topologyStale=!!topologyDraft&&(!live||live.status!=='stale'||editor.state.doc!==topologyDraft.doc||live.tableId!==topologyDraft.expected.tableId||live.topology!==topologyDraft.expected.topology||JSON.stringify(live.heads)!==JSON.stringify(topologyDraft.expected.heads));
 function prepareTopology(retain:boolean){
  setError('');setTopologyDraft(null);
  try{
   if(!editor.isEditable)throw Error('Không có quyền chỉnh sửa.');
   const {path}=current(editor,doc),plan=planExperimentalTopologyReview(doc,path);
   if(retain&&(!plan.orders.row.retained||!plan.orders.column.retained))throw Error('Không thể giữ thứ tự cũ an toàn: '+[plan.orders.row.reason,plan.orders.column.reason].join(' '));
   const orders={row:retain?plan.orders.row.retained!:plan.orders.row.physical,column:retain?plan.orders.column.retained!:plan.orders.column.physical};
   const copy=new Y.Doc();
   try{
    Y.applyUpdate(copy,Y.encodeStateAsUpdate(doc));
    const result=reviewExperimentalTopology(copy,path,plan.current,orders,{row:crypto.randomUUID(),column:crypto.randomUUID()});
    setTopologyDraft({expected:plan.current,doc:editor.state.doc,path,orders,inserted:retain?{row:plan.orders.row.inserted,column:plan.orders.column.inserted}:{row:[],column:[]},table:result.table});
   }finally{copy.destroy();}
  }catch(e){setError(e instanceof Error?e.message:'Không thể rà soát cấu trúc.');}
 }
 function repositionTopology(axis:'row'|'column',key:string,destination:number){
  setError('');
  try{
   if(!topologyDraft||topologyStale||!editor.isEditable||editor.isDestroyed)throw Error('Phương án cấu trúc đã cũ.');
   const {path,order}=current(editor,doc);
   if(JSON.stringify(path)!==JSON.stringify(topologyDraft.path)||!topologyDraft.inserted[axis].includes(key)||!order.keys[axis].includes(key))throw Error('Vùng mới đã thay đổi.');
   const previous=topologyDraft.orders[axis],next=previous.filter(k=>k!==key);
   if(next.length!==previous.length-1||!Number.isSafeInteger(destination)||destination<1||destination>previous.length)throw Error('Vị trí không hợp lệ.');
   next.splice(destination-1,0,key);
   const orders={...topologyDraft.orders,[axis]:next};
   const copy=new Y.Doc();
   try{
    Y.applyUpdate(copy,Y.encodeStateAsUpdate(doc));
    const result=reviewExperimentalTopology(copy,path,topologyDraft.expected,orders,{row:crypto.randomUUID(),column:crypto.randomUUID()});
    setTopologyDraft({...topologyDraft,orders,table:result.table,invalidPlacement:false});
   }finally{copy.destroy();}
  }catch(e){setTopologyDraft(prev=>prev?{...prev,invalidPlacement:true}:null);setError(e instanceof Error?e.message:'Không thể đặt vùng mới tại vị trí này.');}
 }
 function submitTopology(){
  setError('');
  try{
   if(!topologyDraft||topologyStale||topologyDraft.invalidPlacement||!editor.isEditable||editor.isDestroyed)throw Error('Phương án cấu trúc đã cũ, vị trí chưa hợp lệ hoặc không có quyền.');
   const {path}=current(editor,doc);
   if(JSON.stringify(path)!==JSON.stringify(topologyDraft.path))throw Error('Bảng đã thay đổi.');
   reviewExperimentalTopology(doc,path,topologyDraft.expected,topologyDraft.orders,{row:crypto.randomUUID(),column:crypto.randomUUID()});
   setTopologyDraft(null);setPreview(null);setCompensation(null);setCellDraft(null);setRichDraft(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể lưu rà soát cấu trúc.');}
 }
 const visibilityStale=!!visibilityDraft&&(!live||editor.state.doc!==visibilityDraft.doc||live.tableId!==visibilityDraft.expected.tableId||live.topology!==visibilityDraft.expected.topology||live.status!==visibilityDraft.expected.status||JSON.stringify(live.heads)!==JSON.stringify(visibilityDraft.expected.heads));
 function prepareVisibility(axis:'row'|'column',restore=false){
  setError('');setVisibilityDraft(null);
  try{
   if(!editor.isEditable)throw Error('Không có quyền chỉnh sửa.');
   const {path,order,area}=current(editor,doc);
   if(!restore&&order.status!=='ready')throw Error('Cần rà soát xung đột trước khi xóa logic.');
   const selected=order.keys[axis][axis==='row'?area.top:area.left];
   if(!restore&&!selected)throw Error('Chọn một ô trong vùng nguồn.');
   const hidden=restore?[]:[...new Set([...order.hidden[axis].map(h=>h.key),selected!])];
   if(!restore&&hidden.length===order.hidden[axis].length)throw Error('Vùng này đã được ẩn.');
   const sandbox=new Y.Doc();
   try{
    Y.applyUpdate(sandbox,Y.encodeStateAsUpdate(doc));
    const next=reviewExperimentalVisibility(sandbox,path,order,axis,hidden,crypto.randomUUID());
    if(!restore&&next.status!=='ready')throw Error('Phương án xóa logic chưa an toàn.');
    setVisibilityDraft({expected:order,doc:editor.state.doc,path,axis,hidden,table:next.table,status:next.status});
   }finally{sandbox.destroy();}
  }catch(e){setError(e instanceof Error?e.message:'Không thể lập phương án xóa logic.');}
 }
 function submitVisibility(){
  setError('');
  try{
   if(!visibilityDraft||visibilityStale||!editor.isEditable||editor.isDestroyed)throw Error('Phương án đã cũ hoặc không có quyền.');
   const {path}=current(editor,doc);
   if(JSON.stringify(path)!==JSON.stringify(visibilityDraft.path))throw Error('Bảng đã thay đổi.');
   reviewExperimentalVisibility(doc,path,visibilityDraft.expected,visibilityDraft.axis,visibilityDraft.hidden,crypto.randomUUID());
   setVisibilityDraft(null);setPreview(null);setTopologyDraft(null);setCellDraft(null);setRichDraft(null);setCompensation(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể lưu xóa logic.');}
 }
 const joinStale=!!joinDraft&&(!live||editor.state.doc!==joinDraft.doc||live.tableId!==joinDraft.expected.tableId||live.topology!==joinDraft.expected.topology||live.status!==joinDraft.expected.status||JSON.stringify(live.heads)!==JSON.stringify(joinDraft.expected.heads));
 function prepareJoin(split:boolean,resolveConflict=false){
  setError('');setJoinDraft(null);
  try{
   if(!editor.isEditable)throw Error('Không có quyền chỉnh sửa.');
   const {path,order}=current(editor,doc);
   const grid=TableMap.get(order.table);
   const lastRow=joinLastRow??joinRow;
   if(!split&&(order.status!=='ready'||![joinRow,lastRow,joinStart,joinEnd].every(Number.isInteger)||joinRow<1||lastRow>grid.height||lastRow<joinRow||joinStart<1||joinEnd>grid.width||joinStart>joinEnd||(lastRow-joinRow+1)*(joinEnd-joinStart+1)<2))throw Error('Chọn một vùng chữ nhật liên tiếp không chồng lấn các vùng đã gộp.');
   const groups=joinGroups(order.joined);
   if(split&&resolveConflict){if(order.status!=='conflict'||!order.mergeConflict)throw Error('Xung đột gộp ô đã thay đổi. Hãy xem lại.');}
   else if(split&&(order.status!=='ready'||splitSelection?.tableId!==order.tableId||!groups.some(group=>groupKey(group)===splitSelection.key)))throw Error('Vùng ô đã thay đổi hoặc chưa được chọn. Hãy chọn lại vùng cần tách.');
   const ids=split?(resolveConflict?[]:groups.filter(group=>groupKey(group)!==splitSelection?.key)):[...groups,Array.from({length:lastRow-joinRow+1},(_,r)=>Array.from({length:joinEnd-joinStart+1},(_,c)=>resolveExperimentalCell(doc,path,joinRow-1+r,joinStart-1+c).cellId)).flat()];
   const sandbox=new Y.Doc();
   try{
    Y.applyUpdate(sandbox,Y.encodeStateAsUpdate(doc));
    const result=reviewExperimentalCellMerge(sandbox,path,order,ids,crypto.randomUUID());
    setJoinDraft({expected:order,doc:editor.state.doc,path,ids,table:result.table,status:result.status});
   }finally{sandbox.destroy();}
  }catch(e){setError(e instanceof Error?e.message:'Không thể lập phương án gộp/tách ô.');}
 }
 function submitJoin(){
  setError('');
  try{
   if(!joinDraft||joinStale||!editor.isEditable||editor.isDestroyed)throw Error('Phương án đã cũ hoặc không có quyền.');
   const {path}=current(editor,doc);
   if(JSON.stringify(path)!==JSON.stringify(joinDraft.path))throw Error('Bảng đã thay đổi.');
   reviewExperimentalCellMerge(doc,path,joinDraft.expected,joinDraft.ids,crypto.randomUUID());
   setJoinDraft(null);setSplitSelection(null);setPreview(null);setTopologyDraft(null);setVisibilityDraft(null);setCellDraft(null);setRichDraft(null);setCompensation(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể lưu phương án gộp/tách.');}
 }
 function compensate(){
  setError('');
  try{
   if(!compensation||compensationStale||!editor.isEditable)throw Error('Thứ tự đã thay đổi, không thể hoàn tác an toàn.');
   const {path,order}=current(editor,doc);
   if(JSON.stringify(path)!==JSON.stringify(compensation.path))throw Error('Bảng đã thay đổi.');
   const previous=experimentalEffectiveOrder(doc,path,compensation.axis);
   proposeExperimentalOrder(doc,path,compensation.expected,compensation.axis,compensation.order,crypto.randomUUID());
   setCompensation({...compensation,expected:inspectExperimentalOrder(doc,path),order:previous,redo:!compensation.redo});
   setPreview(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể hoàn tác thứ tự.');}
 }
 function prepare(axis:'row'|'column',direction?:boolean){
  setError('');setPreview(null);
  try{
   if(!editor.isEditable)throw Error('Không có quyền chỉnh sửa.');
   const {path,order,area}=current(editor,doc);
   if(!['ready','conflict'].includes(order.status))throw Error('Thứ tự không còn hợp lệ.');
   // Plans use physical source coordinates, even when a previous logical
   // order exists. The explicit preview makes this distinction visible.
   const indices=direction!==undefined?sortedRowOrder(area.table,column,direction):moveAxisOrder(area.table,axis,axis==='row'?area.top:area.left,destination-1);
   const keys=indices.map(i=>order.keys[axis][i]!);
   const sandbox=new Y.Doc();
   try{
    Y.applyUpdate(sandbox,Y.encodeStateAsUpdate(doc));
    proposeExperimentalOrder(sandbox,path,order,axis,keys,crypto.randomUUID(),order.status==='conflict');
    const next=inspectExperimentalOrder(sandbox,path);
    if(next.status!=='ready')throw Error('Còn xung đột ở trục khác; chưa thể xem trước phương án hoàn chỉnh.');
    setPreview({expected:order,doc:editor.state.doc,path,axis,order:keys,table:next.table});
   }finally{sandbox.destroy();}
  }catch(e){setError(e instanceof Error?e.message:'Không thể tạo phương án.');}
 }
 function submit(){
  setError('');
  try{
   if(!preview||!editor.isEditable||editor.state.doc!==preview.doc)throw Error('Phương án đã cũ hoặc không có quyền.');
   const now=current(editor,doc);
   if(JSON.stringify(now.path)!==JSON.stringify(preview.path))throw Error('Bảng đã thay đổi.');
   const previous=now.order.status==='ready'?experimentalEffectiveOrder(doc,now.path,preview.axis):null;
   proposeExperimentalOrder(doc,now.path,preview.expected,preview.axis,preview.order,crypto.randomUUID(),preview.expected.status==='conflict');
   setCompensation(previous?{axis:preview.axis,path:now.path,expected:inspectExperimentalOrder(doc,now.path),order:previous,redo:false}:null);
   setPreview(null);
  }catch(e){setError(e instanceof Error?e.message:'Không thể lưu phương án.');}
 }
 return <fieldset aria-label="Thử nghiệm thứ tự CRDT"><legend>Thử nghiệm thứ tự CRDT</legend>
  <p>Chỉ trong môi trường kiểm thử: thứ tự logic được đồng bộ, không thay thế ô bảng gốc. Trình soạn thảo dùng thứ tự vật lý; xuất tài liệu dùng bản chụp logic đã duyệt. In thử nghiệm giới hạn ở văn bản và bảng đơn giản.</p>
  {error&&<p role="alert">{error}</p>}
  <p role="status">{!live?'Chưa sẵn sàng: '+blocked:live.status==='ready'?'Thứ tự logic sẵn sàng':live.status==='conflict'?(live.mergeConflict?'Xung đột gộp ô logic — hiện lại ô gốc, cần duyệt':live.visibilityConflict?'Vùng xóa logic đã thay đổi — hiện lại dữ liệu, cần duyệt':'Xung đột thứ tự — cần duyệt'):live.status==='stale'?'Cấu trúc bảng đã đổi':'Thứ tự không hợp lệ'}</p>
  {live&&<section aria-label="Bảng logic hiện tại"><Grid table={live.table} onCell={live.status==='ready'&&editor.isEditable?openCell:undefined}/></section>}
  {cellDraft&&<section aria-label="Chỉnh sửa ô logic">
   <label>Nội dung ô logic<input aria-label="Nội dung ô logic" value={cellDraft.value} onChange={e=>setCellDraft({...cellDraft,value:e.target.value})}/></label>
   {cellStale&&<p>Ô hoặc thứ tự đã thay đổi. Hãy chọn lại.</p>}
   <button type="button" disabled={cellStale||!editor.isEditable} onClick={saveCell}>Lưu nội dung ô logic</button>
   <button type="button" disabled={cellStale||!editor.isEditable} onClick={()=>openRich(cellDraft.row,cellDraft.column)}>Mở soạn thảo rich-text</button>
   <button type="button" onClick={()=>setCellDraft(null)}>Hủy chỉnh sửa ô</button>
  </section>}
  {richDraft&&<ExperimentalRichCell key={richDraft.expected.cellId} initial={richDraft.initial} stale={richStale||!editor.isEditable} onSave={saveRich} onCancel={()=>setRichDraft(null)}/>}
  {live&&live.status!=='invalid'&&<section aria-label="Xóa logic bảng thử nghiệm">
   <p>Xóa logic chỉ ẩn hàng/cột trên bản xem logic và xuất tài liệu. Dữ liệu gốc vẫn tồn tại; không dùng để xóa vĩnh viễn. Nếu dữ liệu vùng ẩn thay đổi, hệ thống hiện lại dữ liệu và chặn xuất cho đến khi duyệt. Khôi phục hiển thị trước khi đổi cấu trúc vật lý.</p>
   <button type="button" disabled={!editor.isEditable||live.status!=='ready'} onClick={()=>prepareVisibility('row')}>Xem trước xóa logic hàng nguồn</button>
   <button type="button" disabled={!editor.isEditable||live.status!=='ready'} onClick={()=>prepareVisibility('column')}>Xem trước xóa logic cột nguồn</button>
   {(live.hidden.row.length>0||live.visibilityConflict||live.status==='stale')&&<button type="button" disabled={!editor.isEditable} onClick={()=>prepareVisibility('row',true)}>Xem trước hiện lại tất cả hàng</button>}
   {(live.hidden.column.length>0||live.visibilityConflict||live.status==='stale')&&<button type="button" disabled={!editor.isEditable} onClick={()=>prepareVisibility('column',true)}>Xem trước hiện lại tất cả cột</button>}
   {visibilityDraft&&<section aria-label="Phương án xóa logic"><Grid table={visibilityDraft.table}/>
    {visibilityDraft.status!=='ready'&&<p>Còn vùng xung đột hoặc cấu trúc cần duyệt sau khi hiện lại.</p>}
    {visibilityStale&&<p>Phương án đã cũ.</p>}
    <button type="button" disabled={visibilityStale||!editor.isEditable} onClick={submitVisibility}>Xác nhận phương án xóa logic</button>
    <button type="button" onClick={()=>setVisibilityDraft(null)}>Hủy phương án xóa logic</button>
   </section>}
  </section>}
  {live&&live.status!=='invalid'&&<section aria-label="Gộp tách ô logic thử nghiệm">
   <p>Gộp nhiều vùng ô chữ nhật độc lập theo thứ tự logic; nội dung từng ô gốc vẫn được đồng bộ. Để sửa từng ô, dùng trình soạn thảo gốc hoặc tách ô. Tách khi xung đột cũng hiện lại yêu cầu ẩn hàng cạnh tranh.</p>
   {live.status==='ready'&&!live.hidden.row.length&&!live.hidden.column.length&&<>
    <label>Từ hàng logic<input type="number" min={1} max={TableMap.get(live.table).height} aria-label="Hàng logic gộp ô" value={joinRow} onChange={e=>setJoinRow(Number(e.target.value))}/></label>
    <label>Đến hàng logic (bỏ trống nếu cùng hàng)<input type="number" min={joinRow} max={TableMap.get(live.table).height} aria-label="Hàng logic cuối" value={joinLastRow??''} placeholder={String(joinRow)} onChange={e=>setJoinLastRow(e.target.value===''?null:Number(e.target.value))}/></label>
    <label>Từ cột<input type="number" min={1} max={TableMap.get(live.table).width} aria-label="Cột logic đầu" value={joinStart} onChange={e=>setJoinStart(Number(e.target.value))}/></label>
    <label>Đến cột<input type="number" min={1} max={TableMap.get(live.table).width} aria-label="Cột logic cuối" value={joinEnd} onChange={e=>setJoinEnd(Number(e.target.value))}/></label>
    <button type="button" disabled={!editor.isEditable} onClick={()=>prepareJoin(false)}>Xem trước gộp ô logic</button>
   </>}
   {live.status==='ready'&&liveGroups.length>0&&<label>Vùng cần tách<select aria-label="Vùng ô logic cần tách" value={selectedSplitKey} onChange={e=>{setSplitSelection(e.target.value?{tableId:live.tableId,key:e.target.value}:null);setJoinDraft(null);setError('');}}><option value="">Chọn vùng cần tách</option>{liveGroups.map((g,i)=><option key={groupKey(g)} value={groupKey(g)}>Vùng {i+1} ({g.length} ô)</option>)}</select></label>}
   {live.status==='ready'&&splitSelection&&!selectedSplitKey&&<p aria-live="polite">Vùng đã chọn không còn tồn tại. Hãy chọn lại vùng cần tách.</p>}
   {live.status==='ready'&&liveGroups.length>0&&<button type="button" disabled={!editor.isEditable||!selectedSplitKey} onClick={()=>prepareJoin(true)}>Xem trước tách ô logic</button>}
   {live.status==='conflict'&&live.mergeConflict&&<button type="button" disabled={!editor.isEditable} onClick={()=>prepareJoin(true,true)}>Xem trước bỏ gộp tất cả vùng xung đột</button>}
   {joinDraft&&<section aria-label="Phương án gộp tách ô logic"><Grid table={joinDraft.table}/>
    {joinDraft.status!=='ready'&&<p>Còn xung đột hoặc cấu trúc cần duyệt.</p>}
    {joinStale&&<p>Phương án đã cũ.</p>}
    <button type="button" disabled={joinStale||!editor.isEditable} onClick={submitJoin}>Xác nhận gộp tách ô logic</button>
    <button type="button" onClick={()=>setJoinDraft(null)}>Hủy phương án gộp tách</button>
   </section>}
  </section>}
  {compensation&&<button type="button" disabled={compensationStale||!editor.isEditable} onClick={compensate}>{compensation.redo?'Làm lại thứ tự logic':'Hoàn tác thứ tự logic'}</button>}
  {live?.status==='stale'&&<section aria-label="Rà soát cấu trúc bảng">
   <p>Cấu trúc đã thay đổi. Chỉ chọn thứ tự cho các ô hiện còn; không phục hồi nội dung của ô đã xóa. Lịch sử yêu cầu cũ vẫn được giữ.</p>
   <button type="button" disabled={!editor.isEditable} onClick={()=>prepareTopology(true)}>Xem trước giữ thứ tự còn lại</button>
   <button type="button" disabled={!editor.isEditable} onClick={()=>prepareTopology(false)}>Xem trước thứ tự vật lý mới</button>
   {topologyDraft&&<section aria-label="Phương án cấu trúc mới"><Grid table={topologyDraft.table}/>
    {(topologyDraft.inserted.row.length>0||topologyDraft.inserted.column.length>0)&&<p>Chọn vị trí logic cho hàng/cột mới; thứ tự tương đối của các vùng cũ được giữ nguyên. Không được tách nhóm ô gộp hoặc di chuyển hàng tiêu đề ghim.</p>}
    {(['row','column'] as const).flatMap(axis=>topologyDraft.inserted[axis].map(key=>{
     const source=topologyDraft.expected.keys[axis].indexOf(key)+1,label=(axis==='row'?'Hàng':'Cột')+' mới nguồn '+source;
     return <label key={axis+key}>{label}<select aria-label={label} disabled={topologyStale||!editor.isEditable} value={topologyDraft.orders[axis].indexOf(key)+1} onChange={e=>repositionTopology(axis,key,Number(e.target.value))}>{topologyDraft.orders[axis].map((_,i)=><option key={i} value={i+1}>Vị trí logic {i+1}</option>)}</select></label>;
    }))}
    {topologyStale&&<p>Phương án cấu trúc đã cũ.</p>}
    {topologyDraft.invalidPlacement&&<p>Vị trí vừa chọn không hợp lệ. Chọn vị trí khác hoặc xem trước lại để xác nhận.</p>}
    <button type="button" disabled={topologyStale||topologyDraft.invalidPlacement||!editor.isEditable} onClick={submitTopology}>Xác nhận thứ tự cấu trúc mới</button>
    <button type="button" onClick={()=>setTopologyDraft(null)}>Hủy rà soát cấu trúc</button>
   </section>}
  </section>}
  {state&&['ready','conflict'].includes(state.order.status)&&<><label>Cột nguồn<select aria-label="Cột nguồn thử nghiệm" value={column} onChange={e=>setColumn(Number(e.target.value))}>{Array.from({length:state.area.map.width},(_,i)=><option key={i} value={i}>Cột {i+1}</option>)}</select></label>
   <button type="button" disabled={!editor.isEditable} onClick={()=>prepare('row',false)}>Thử nghiệm tăng dần</button>
   <button type="button" disabled={!editor.isEditable} onClick={()=>prepare('row',true)}>Thử nghiệm giảm dần</button>
   <label>Vị trí đích nguồn<input aria-label="Vị trí đích thử nghiệm" type="number" min={1} max={Math.max(state.area.map.width,state.area.map.height)} value={destination} onChange={e=>setDestination(Number(e.target.value))}/></label>
   <button type="button" disabled={!editor.isEditable} onClick={()=>prepare('row')}>Thử nghiệm di chuyển hàng</button>
   <button type="button" disabled={!editor.isEditable} onClick={()=>prepare('column')}>Thử nghiệm di chuyển cột</button>
  </>}
  {preview&&<section aria-label="Phương án logic"><Grid table={preview.table}/>{stale&&<p>Phương án đã cũ.</p>}
   <button type="button" disabled={stale||!editor.isEditable} onClick={submit}>{preview.expected.status==='conflict'?'Duyệt thứ tự xung đột':'Lưu thứ tự logic'}</button>
   <button type="button" onClick={()=>setPreview(null)}>Hủy phương án logic</button>
  </section>}
 </fieldset>;
}
