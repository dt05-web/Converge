"use client";
import {useState,useReducer,useEffect} from 'react';
import type {Node as PMNode} from '@tiptap/pm/model';
import {TableMap} from '@tiptap/pm/tables';
import type {Editor} from '@tiptap/react';
import {Modal} from './ui';
import {ColorPalette} from './color-palette';
import type * as Y from 'yjs';
import {ExperimentalTableOrderPanel} from './experimental-table-order-panel';
import {tableArea,readGeometry,selectedRows,selectedCells,selectionValue,patchTable,patchRows,patchCells,patchBorders,borderPatches,changeWidths,distributeRows,pinnedHeaderCount,pinHeaderRows,sortTable,moveTableAxis,sortedRowOrder,moveAxisOrder,permuteTable,applyTableOrder,type BorderTarget} from '@/lib/table-tools';

function Field({label,value,apply,min=0,max=1200,step=1}:{label:string;value:unknown;apply:(v:string)=>void;min?:number;max?:number;step?:number}){
  const shown=value==='mixed'||value==null?'':String(value);
  const [draft,setDraft]=useState(shown);
  return <label className="table-property-field"><span>{label}</span><span className="table-property-input"><input aria-label={label} type="number" min={min} max={max} step={step} value={draft} placeholder={value==='mixed'?'Nhiều giá trị':'Mặc định'} onChange={e=>setDraft(e.target.value)}/><button type="button" className="secondary-button" aria-label={'Áp dụng '+label} disabled={!draft.trim()} onClick={()=>apply(draft)}>Áp dụng</button></span></label>;
}
function ColorField({label,value,apply}:{label:string;value:unknown;apply:(color:string)=>void}){
  const [draft,setDraft]=useState(typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '');
  return <div className="table-property-field">
    <span>{label}</span>
    <div className="table-property-input">
      <ColorPalette label={'Bảng màu '+label.slice(4)} active={draft}
        preview={value==='mixed'?'Nhiều giá trị':'Mặc định'} onSelect={setDraft}/>
      <input type="color" aria-label={label} title="Chọn màu tùy chỉnh"
        value={draft||'#ffffff'} onChange={event=>setDraft(event.target.value)}/>
      <button type="button" className="secondary-button" aria-label={'Áp dụng '+label}
        disabled={!draft} onClick={()=>apply(draft)}>Áp dụng</button>
    </div>
  </div>;
}

function Choice({label,value,options,apply}:{label:string;value:unknown;options:[string,string][];apply:(v:string)=>void}){
  return <label className="table-property-field"><span>{label}</span><select aria-label={label} value={typeof value==='string'&&options.some(o=>o[0]===value)?value:''} onChange={e=>{if(e.target.value)apply(e.target.value);}}><option value="" disabled>{value==='mixed'?'Nhiều giá trị':'Mặc định'}</option>{options.map(([v,name])=><option key={v} value={v}>{name}</option>)}</select></label>;
}
export function TableProperties({editor,onClose,reorderAllowed=false,experimentalOrderDoc}:{editor:Editor;onClose:()=>void;reorderAllowed?:boolean;experimentalOrderDoc?:Y.Doc}){
  const [snapshot,setSnapshot]=useState(()=>({doc:editor.state.doc,selection:editor.state.selection}));
  const [version,refresh]=useReducer(n=>n+1,0);
  const [error,setError]=useState('');
  const [border,setBorder]=useState<BorderTarget>('all');
  const [sortColumn,setSortColumn]=useState(()=>tableArea(editor)?.left??0);
  const [drag,setDrag]=useState<{axis:'row'|'column';from:number;target:number}|null>(null);
  const [preview,setPreview]=useState<{axis:'row'|'column';order:number[];table:PMNode;doc:PMNode}|null>(null);
  const [destination,setDestination]=useState(0);
  const [,renderTransaction]=useReducer(n=>n+1,0);
  useEffect(()=>{
    const update=()=>renderTransaction();
    editor.on('transaction',update);return()=>{editor.off('transaction',update);};
  },[editor]);
  const area=tableArea(editor);
  const geometry=area?readGeometry(editor,area):null;
  const cells=area?selectedCells(area).map(c=>c.node):[];
  const rows=area?selectedRows(area).map(r=>r.node):[];
  const columnValues=area&&geometry?geometry.columns.slice(area.left,area.right):[];
  const widthValue=columnValues.every(v=>v===columnValues[0])?columnValues[0]:'mixed';
  const cellValue=(key:string)=>selectionValue(cells,key);
  const rowValue=(key:string)=>selectionValue(rows,key);
  const borderValue=(suffix:string)=>{
    if(!area)return null;
    const values=Array.from(borderPatches(area,border,{[suffix]:true})).flatMap(([off,patch])=>Object.keys(patch).map(key=>area.table.nodeAt(off)?.attrs[key]??null));
    return values.every(v=>v===values[0])?values[0]??null:'mixed';
  };
  const apply=(fn:()=>boolean)=>{
    setError('');
    if(!editor.isEditable){setError('Không có quyền chỉnh sửa.');return;}
    if(editor.state.doc!==snapshot.doc||!editor.state.selection.eq(snapshot.selection)){setError('Tài liệu đã thay đổi. Đóng và mở lại thuộc tính bảng để chọn lại vùng.');return;}
    try{if(!fn())throw new Error('Không thể áp dụng cho vùng đang chọn.');setSnapshot({doc:editor.state.doc,selection:editor.state.selection});refresh();}catch(e){setError(e instanceof Error?e.message:'Không thể áp dụng.');}
  };
  const numeric=(s:string,min:number,max:number)=>{const n=Number(s);if(!s.trim()||!Number.isFinite(n)||n<min||n>max)throw new Error('Giá trị phải từ '+min+' đến '+max+' px.');return n;};
  const f=(label:string,value:unknown,fn:(v:number)=>boolean,min=0,max=1200)=> <Field key={label+version+border} label={label} value={value} min={min} max={max} apply={v=>apply(()=>fn(numeric(v,min,max)))}/>;
  const cf=(label:string,value:unknown,fn:(v:string)=>boolean)=><ColorField key={label+version+border} label={label} value={value} apply={v=>apply(()=>fn(v))}/>;
  const table=area?.table.attrs??{};
  const reorder=(fn:()=>boolean)=>apply(()=>{if(!reorderAllowed)throw new Error('Chỉ đổi thứ tự khi tài liệu đã đồng bộ và không chia sẻ quyền sửa.');return fn();});
  const stale=editor.state.doc!==snapshot.doc||!editor.state.selection.eq(snapshot.selection);
  function preparePreview(axis:'row'|'column',makeOrder:()=>number[]){
    setError('');setPreview(null);
    if(!area||stale){setError('Tài liệu hoặc vùng chọn đã thay đổi. Đóng và mở lại thuộc tính bảng.');return;}
    try{const order=makeOrder();setPreview({axis,order,table:permuteTable(area.table,axis,order),doc:editor.state.doc});}
    catch(e){setError(e instanceof Error?e.message:'Không thể xem trước.');}
  }
  function previewGrid(node:PMNode){
    const map=TableMap.get(node);
    return <div style={{overflowX:'auto',maxWidth:'100%'}}><table style={{borderCollapse:'collapse',width:'100%',fontSize:12}}><tbody>{Array.from({length:Math.min(map.height,10)},(_,r)=><tr key={r}>{Array.from({length:Math.min(map.width,8)},(_,c)=>{
      const off=map.map[r*map.width+c]!,rect=map.findCell(off);
      if(rect.top!==r||rect.left!==c)return null;
      const cell=node.nodeAt(off)!;const Tag=cell.type.name==='tableHeader'?'th':'td';
      return <Tag key={c} rowSpan={Math.min(rect.bottom,10)-r} colSpan={Math.min(rect.right,8)-c} style={{border:'1px solid #cbd5d1',padding:'5px 7px',overflowWrap:'anywhere',background:cell.attrs.cellBackground??undefined}}>{cell.textContent.slice(0,100)}{cell.textContent.length>100?'…':''}</Tag>;
    })}</tr>)}</tbody></table>{(map.height>10||map.width>8)&&<small>Hiển thị tối đa 10 hàng × 8 cột; phương án vẫn bao gồm toàn bộ bảng.</small>}</div>;
  }
  const dragList=(axis:'row'|'column',count:number)=>{
    const start=axis==='row'&&area?pinnedHeaderCount(area.table):0;
    const name=axis==='row'?'Hàng':'Cột';
    return <div className="table-reorder-list" role="group" aria-label={'Kéo di chuyển '+name.toLowerCase()}>{Array.from({length:count},(_,i)=><button type="button" key={axis+i} disabled={!reorderAllowed||i<start} draggable={reorderAllowed&&i>=start} aria-label={name+' '+(i+1)+' để kéo'} className={drag?.axis===axis&&drag.target===i&&drag.from!==i?'table-drop-target':''}
      onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',axis+':'+i);setDrag({axis,from:i,target:i});}}
      onDragOver={e=>{if(drag?.axis===axis){e.preventDefault();e.dataTransfer.dropEffect='move';setDrag({...drag,target:i});}}}
      onDrop={e=>{e.preventDefault();if(drag?.axis===axis)reorder(()=>moveTableAxis(editor,axis,drag.from,i));setDrag(null);}}
      onDragEnd={()=>setDrag(null)}
      onKeyDown={e=>{if(e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown'||e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();const direction=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1;reorder(()=>moveTableAxis(editor,axis,i,i+direction));}}}>
      <span aria-hidden="true">⠿</span> {name} {i+1}{i<start?' (ghim)':''}
    </button>)}</div>;
  };
  return <Modal title="Thuộc tính bảng" onClose={onClose} wide>
    {!area?<p>Đặt con trỏ trong bảng hoặc chọn vùng ô.</p>:<div className="table-properties">
      <p role="status">Vùng chọn: {area.bottom-area.top} hàng × {area.right-area.left} cột</p>
      {error&&<p role="alert" className="field-error">{error}</p>}
      <fieldset><legend>Bố cục bảng</legend>
        <Choice label="Căn bảng" value={table.tableAlign??'left'} options={[[ 'left','Trái'],['center','Giữa'],['right','Phải']]} apply={v=>apply(()=>patchTable(editor,{tableAlign:v}))}/>
        {f('Thụt lề bảng (px)',table.tableIndent,v=>patchTable(editor,{tableIndent:v}),0,384)}
        {f('Khoảng cách trước bảng (px)',table.tableSpaceBefore,v=>patchTable(editor,{tableSpaceBefore:v}),0,96)}
        {f('Khoảng cách sau bảng (px)',table.tableSpaceAfter,v=>patchTable(editor,{tableSpaceAfter:v}),0,96)}
      </fieldset>
      <fieldset><legend>Cột và hàng</legend>
        {f('Chiều rộng cột (px)',widthValue,v=>changeWidths(editor,Math.round(v)),65,2000)}
        <button type="button" onClick={()=>apply(()=>changeWidths(editor,'equal'))}>Phân bổ cột đồng đều</button>
        {f('Chiều cao hàng tối thiểu (px)',rowValue('rowMinHeight'),v=>patchRows(editor,{rowMinHeight:v}),0,1200)}
        <button type="button" onClick={()=>apply(()=>distributeRows(editor))}>Phân bổ hàng đồng đều</button>
        {f('Số hàng tiêu đề ghim',pinnedHeaderCount(area.table),v=>pinHeaderRows(editor,v),0,area.map.height)}
        <Choice label="Chia hàng qua trang" value={rowValue('splitAcrossPages')==='mixed'?'mixed':String(rowValue('splitAcrossPages')===true)} options={[[ 'true','Cho phép'],['false','Không cho phép']]} apply={v=>apply(()=>patchRows(editor,{splitAcrossPages:v==='true'}))}/>
      </fieldset>
      <fieldset><legend>Ô</legend>
        <Choice label="Căn dọc ô" value={cellValue('cellVertical')??'top'} options={[[ 'top','Trên'],['middle','Giữa'],['bottom','Dưới']]} apply={v=>apply(()=>patchCells(editor,{cellVertical:v}))}/>
        <Choice label="Căn ngang ô" value={cellValue('cellTextAlign')??'left'} options={[[ 'left','Trái'],['center','Giữa'],['right','Phải'],['justify','Đều']]} apply={v=>apply(()=>patchCells(editor,{cellTextAlign:v}))}/>
        {cf('Màu nền ô',cellValue('cellBackground'),v=>patchCells(editor,{cellBackground:v}))}
        <button type="button" onClick={()=>apply(()=>patchCells(editor,{cellBackground:null}))}>Xóa màu nền</button>
        {([['Top','trên'],['Right','phải'],['Bottom','dưới'],['Left','trái']] as const).map(([side,label])=>f('Padding '+label+' (px)',cellValue('cellPadding'+side),v=>patchCells(editor,{['cellPadding'+side]:v}),0,96))}
      </fieldset>
      <fieldset><legend>Sắp xếp và di chuyển</legend>
        {!reorderAllowed&&<p className="field-error">Đổi thứ tự chỉ khả dụng khi đã đồng bộ và không có thành viên khác được quyền sửa.</p>}
        <label>Cột sắp xếp<select aria-label="Cột sắp xếp" value={sortColumn} onChange={e=>setSortColumn(Number(e.target.value))}>{Array.from({length:area.map.width},(_,i)=><option key={i} value={i}>Cột {i+1}</option>)}</select></label>
        <button type="button" disabled={!reorderAllowed} onClick={()=>reorder(()=>sortTable(editor,sortColumn,false))}>Sắp xếp tăng dần</button>
        <button type="button" disabled={!reorderAllowed} onClick={()=>reorder(()=>sortTable(editor,sortColumn,true))}>Sắp xếp giảm dần</button>
        <div className="table-order-preview-controls">
          <button type="button" disabled={stale} onClick={()=>preparePreview('row',()=>sortedRowOrder(area.table,sortColumn,false))}>Xem trước tăng dần</button>
          <button type="button" disabled={stale} onClick={()=>preparePreview('row',()=>sortedRowOrder(area.table,sortColumn,true))}>Xem trước giảm dần</button>
          <label>Vị trí đích <input aria-label="Vị trí đích xem trước" type="number" min={1} max={Math.max(area.map.width,area.map.height)} value={destination+1} onChange={e=>setDestination(Number(e.target.value)-1)}/></label>
          <button type="button" disabled={stale} onClick={()=>preparePreview('row',()=>moveAxisOrder(area.table,'row',area.top,destination))}>Xem trước di chuyển hàng</button>
          <button type="button" disabled={stale} onClick={()=>preparePreview('column',()=>moveAxisOrder(area.table,'column',area.left,destination))}>Xem trước di chuyển cột</button>
        </div>
        {preview&&<section aria-label="Bản xem trước thứ tự bảng" className="table-order-preview">
          <strong>Thứ tự {preview.axis==='row'?'hàng':'cột'} dự kiến</strong>
          <p>{preview.order.slice(0,30).map(i=>i+1).join(' → ')}{preview.order.length>30?' → …':''}</p>
          {previewGrid(preview.table)}
          <p>{(stale||editor.state.doc!==preview.doc)?'Bản xem trước đã cũ. Hãy mở lại thuộc tính bảng.':!reorderAllowed?'Chỉ xem trước; chưa thể áp dụng an toàn trên nhánh chia sẻ hoặc ngoại tuyến.':'Chưa thay đổi nội dung bảng.'}</p>
          <button type="button" disabled={stale||!reorderAllowed||editor.state.doc!==preview.doc} onClick={()=>{reorder(()=>applyTableOrder(editor,preview.doc,preview.axis,preview.order));setPreview(null);}}>Áp dụng thứ tự đã xem trước</button>
          <button type="button" onClick={()=>setPreview(null)}>Hủy xem trước</button>
        </section>}
        <details><summary>Di chuyển hàng/cột</summary><small>Kéo tới vị trí đích hoặc Alt + phím mũi tên.</small>{dragList('row',area.map.height)}{dragList('column',area.map.width)}</details>
      </fieldset>
      {experimentalOrderDoc&&<ExperimentalTableOrderPanel editor={editor} doc={experimentalOrderDoc}/>}
      <fieldset><legend>Đường viền</legend>
        <Choice label="Phạm vi đường viền" value={border} options={[[ 'all','Tất cả'],['outer','Viền ngoài'],['inner','Viền trong'],['horizontal','Viền ngang'],['vertical','Viền dọc'],['top','Trên'],['right','Phải'],['bottom','Dưới'],['left','Trái']]} apply={v=>setBorder(v as BorderTarget)}/>
        {cf('Màu đường viền',borderValue('Color'),v=>patchBorders(editor,border,{Color:v}))}
        {f('Độ dày đường viền (px)',borderValue('Width'),v=>patchBorders(editor,border,{Width:v}),0,12)}
        <Choice label="Kiểu đường viền" value={borderValue('Style')} options={[[ 'solid','Liền'],['dashed','Đứt đoạn'],['dotted','Chấm'],['double','Đôi'],['none','Không viền']]} apply={v=>apply(()=>patchBorders(editor,border,{Style:v}))}/>
        <button type="button" onClick={()=>apply(()=>patchBorders(editor,border,{Style:'none',Width:0}))}>Xóa đường viền</button>
      </fieldset>
    </div>}
  </Modal>;
}
