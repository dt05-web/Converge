"use client";
import {useRef,useState} from 'react';
import type {Editor} from '@tiptap/react';
import {NodeSelection} from '@tiptap/pm/state';
import {yUndoPluginKey} from '@tiptap/y-tiptap';
import {Fragment,Slice} from '@tiptap/pm/model';
import {type Drawing,type DrawingShape,type ShapeKind,type ChartData,type ChartKind,validDrawing,validChart,parseVisual,listChartTables,readChartTable,newChartTableId,chartSourceStatus,drawingSvg,chartSvg,validateContent,DRAW_WIDTH,DRAW_HEIGHT} from '@converge/shared';
import {Modal} from './ui';

const labels:Record<ShapeKind,string>={rect:'Hình chữ nhật',ellipse:'Hình elip',diamond:'Hình thoi',textbox:'Hộp văn bản',line:'Đường thẳng',arrow:'Mũi tên'};
function newShape(kind:ShapeKind,i=0):DrawingShape{
  return {id:'s_'+crypto.randomUUID().replaceAll('-',''),kind,x:40+(i%5)*45,y:40+(i%4)*40,width:kind==='arrow'||kind==='line'?130:140,height:kind==='arrow'||kind==='line'?0:64,fill:'#dbeafe',stroke:'#2563eb',text:kind==='textbox'?'Văn bản':''};
}
const initialChart:ChartData={kind:'column',title:'Kết quả',series:'Giá trị',labels:['A','B','C'],values:[10,20,15],showLegend:true,showLabels:true};

export function VisualObjectEditor({editor,kind,onClose}:{editor:Editor;kind:'drawing'|'chart';onClose:()=>void}){
  const [original]=useState(()=>editor.state.selection instanceof NodeSelection&&editor.state.selection.node.type.name===kind+'Block'?editor.state.selection.node:null);
  const [base]=useState(()=>({doc:editor.state.doc,selection:editor.state.selection}));
  const [drawing,setDrawing]=useState<Drawing>(()=>parseVisual('drawing',kind==='drawing'?original?.attrs.data:null)??{shapes:[newShape('rect')]});
  const [chart,setChart]=useState<ChartData>(()=>parseVisual('chart',kind==='chart'?original?.attrs.data:null)??structuredClone(initialChart));
  const tables=listChartTables(base.doc);
  const [sourcePos,setSourcePos]=useState(()=>{const source=chart.source;if(!source)return '';if(source.invalidated)return 'missing';const matches=tables.filter(t=>t.id===source.tableId);return matches.length===1?String(matches[0]!.pos):'missing';});
  const [labelColumn,setLabelColumn]=useState(chart.source?.labelColumn??0);
  const [valueColumn,setValueColumn]=useState(chart.source?.valueColumn??1);
  const [hasHeader,setHasHeader]=useState(chart.source?.header??true);
  const linked=!!sourcePos;
  const table=tables.find(t=>String(t.pos)===sourcePos);
  const sourceResult=table?readChartTable(table.node,{labelColumn,valueColumn,header:hasHeader}):undefined;
  const [selected,setSelected]=useState(drawing.shapes[0]?.id??'');
  const [error,setError]=useState('');
  const stage=useRef<HTMLDivElement>(null);
  const drag=useRef<{id:string;x:number;y:number;px:number;py:number}|null>(null);
  const shape=drawing.shapes.find(s=>s.id===selected);
  const valid=kind==='drawing'?validDrawing(drawing):validChart(chart);
  function add(k:ShapeKind){if(drawing.shapes.length>=32)return;const s=newShape(k,drawing.shapes.length);setDrawing(d=>({shapes:[...d.shapes,s]}));setSelected(s.id);}
  function patch(id:string,values:Partial<DrawingShape>){setDrawing(d=>({shapes:d.shapes.map(s=>s.id===id?{...s,...values}:s)}));}
  function remove(){if(!shape||drawing.shapes.length<=1)return;const rest=drawing.shapes.filter(s=>s.id!==shape.id);setDrawing({shapes:rest});setSelected(rest[0]!.id);}
  function reorder(delta:number){const list=[...drawing.shapes],i=list.findIndex(s=>s.id===selected),j=i+delta;if(i<0||j<0||j>=list.length)return;[list[i],list[j]]=[list[j]!,list[i]!];setDrawing({shapes:list});}
  function diagram(){
    const a={...newShape('rect'),x:30,y:140,text:'Bắt đầu',width:140,height:65};
    const b={...newShape('diamond'),x:250,y:125,text:'Kiểm tra',width:140,height:95};
    const c={...newShape('rect'),x:470,y:140,text:'Kết thúc',width:140,height:65};
    const links=[{...newShape('arrow'),x:170,y:172,width:80,height:0},{...newShape('arrow'),x:390,y:172,width:80,height:0}];
    setDrawing({shapes:[...links,a,b,c]});setSelected(a.id);
  }
  function refreshSource(){
    if(!sourceResult?.ok){setError(sourceResult&&!sourceResult.ok?sourceResult.reason:'Bảng nguồn không còn tồn tại.');return;}
    const next={...chart,labels:sourceResult.labels,values:sourceResult.values};
    if(!validChart(next)){setError('Dữ liệu nguồn không phù hợp loại biểu đồ.');return;}
    setChart(next);setError('');
  }
  function save(){
    try{
      if(!editor.isEditable||editor.isDestroyed)throw new Error('Tài liệu đang ở chế độ chỉ xem.');
      if(!valid)throw new Error('Kiểm tra giá trị và giới hạn của đối tượng.');
      if(!editor.state.doc.eq(base.doc)||!editor.state.selection.eq(base.selection))throw new Error('Tài liệu đã thay đổi. Hãy mở lại đối tượng để tránh ghi đè.');
      const tr=editor.state.tr;
      let value:Drawing|ChartData=kind==='drawing'?drawing:chart;
      if(kind==='chart'){
        const next={...chart};
        if(linked){
          if(!table||!sourceResult?.ok)throw new Error('Nguồn không hợp lệ. Hãy sửa bảng hoặc hủy liên kết để giữ bản dữ liệu gần nhất.');
          const id=table.id??newChartTableId();
          if(tables.filter(t=>t.id===id).length>1)throw new Error('Nguồn trùng định danh.');
          if(!table.id)tr.setNodeMarkup(table.pos,undefined,{...table.node.attrs,chartTableId:id});
          // Refresh and source binding are committed atomically with the chart.
          next.source={tableId:id,labelColumn,valueColumn,header:hasHeader};
          next.labels=sourceResult.labels;next.values=sourceResult.values;
        }else delete next.source;
        if(!validChart(next))throw new Error('Dữ liệu nguồn không phù hợp loại biểu đồ.');
        value=next;
      }
      const data=JSON.stringify(value);
      if(original)tr.setNodeMarkup(base.selection.from,undefined,{data});
      else{const node=editor.schema.nodes[kind+'Block']!.create({data});tr.replaceSelection(new Slice(Fragment.fromArray([node,editor.schema.nodes.paragraph!.create()]),0,0));}
      validateContent(tr.doc.toJSON());const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();try{editor.view.dispatch(tr.scrollIntoView());}finally{undo?.stopCapturing();}onClose();editor.commands.focus();
    }catch(e){setError(e instanceof Error?e.message:'Không thể lưu đối tượng.');}
  }
  function rowPatch(i:number,field:'labels'|'values',value:string|number){setChart(c=>({...c,[field]:c[field].map((old,j)=>i===j?value:old)}));}
  return <Modal title={kind==='drawing'?'Bản vẽ':'Biểu đồ'} onClose={onClose}>
    <div className="visual-editor">
      {kind==='drawing'?<>
        <div className="visual-controls">{(Object.keys(labels) as ShapeKind[]).map(k=><button type="button" key={k} onClick={()=>add(k)} disabled={drawing.shapes.length>=32}>{labels[k]}</button>)}<button type="button" onClick={diagram}>Tạo sơ đồ mẫu</button></div>
        <div ref={stage} className="visual-stage" aria-label="Vùng vẽ" onPointerDown={e=>{
          const group=(e.target as Element).closest('[data-shape-id]'),id=group?.getAttribute('data-shape-id'),s=drawing.shapes.find(s=>s.id===id);
          if(!s)return;setSelected(s.id);drag.current={id:s.id,x:s.x,y:s.y,px:e.clientX,py:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);
        }} onPointerMove={e=>{const d=drag.current,s=drawing.shapes.find(s=>s.id===d?.id),rect=stage.current?.getBoundingClientRect();if(!d||!s||!rect)return;
          const x=Math.round(d.x+(e.clientX-d.px)*DRAW_WIDTH/rect.width),y=Math.round(d.y+(e.clientY-d.py)*DRAW_HEIGHT/rect.height);
          patch(s.id,{x:Math.min(DRAW_WIDTH-s.width,Math.max(0,x)),y:Math.min(DRAW_HEIGHT-Math.max(0,s.height),Math.max(-Math.min(0,s.height),y))});
        }} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}} dangerouslySetInnerHTML={{__html:drawingSvg(drawing)}}/>
        <label>Đối tượng<select value={selected} onChange={e=>setSelected(e.target.value)}>{drawing.shapes.map((s,i)=><option key={s.id} value={s.id}>{i+1}. {labels[s.kind]} {s.text}</option>)}</select></label>
        {shape&&<><div className="visual-fields">{(['x','y','width','height'] as const).map(key=><label key={key}>{({x:'Vị trí X',y:'Vị trí Y',width:'Chiều rộng',height:'Chiều cao'})[key]}<input type="number" value={shape[key]} onChange={e=>patch(shape.id,{[key]:Number(e.target.value)})}/></label>)}<label>Màu nền<input type="color" value={shape.fill} onChange={e=>patch(shape.id,{fill:e.target.value})}/></label><label>Màu viền<input type="color" value={shape.stroke} onChange={e=>patch(shape.id,{stroke:e.target.value})}/></label><label>Nội dung hình<input maxLength={100} value={shape.text} onChange={e=>patch(shape.id,{text:e.target.value})}/></label></div><div className="visual-controls"><button type="button" onClick={()=>reorder(1)}>Đưa lên trước</button><button type="button" onClick={()=>reorder(-1)}>Đưa xuống sau</button><button type="button" onClick={remove} disabled={drawing.shapes.length<=1}>Xóa đối tượng</button></div></>}
      </>:<>
        <div className="visual-fields"><label>Loại biểu đồ<select value={chart.kind} onChange={e=>setChart(c=>({...c,kind:e.target.value as ChartKind}))}><option value="column">Biểu đồ cột</option><option value="line">Biểu đồ đường</option><option value="pie">Biểu đồ tròn</option></select></label><label>Tiêu đề<input maxLength={100} value={chart.title} onChange={e=>setChart(c=>({...c,title:e.target.value}))}/></label><label>Tên chuỗi dữ liệu<input maxLength={60} value={chart.series} onChange={e=>setChart(c=>({...c,series:e.target.value}))}/></label></div>
        <div className="chart-source-controls">
          <label>Nguồn dữ liệu<select value={sourcePos} onChange={e=>{setSourcePos(e.target.value);setError('');if(!e.target.value)setChart(c=>{const next={...c};delete next.source;return next;});}}><option value="">Nhập thủ công / không liên kết</option>{sourcePos==='missing'&&<option value="missing">Nguồn đã mất</option>}{tables.map(t=><option value={String(t.pos)} key={t.pos}>{t.name}</option>)}</select></label>
          {linked&&<><div className="visual-fields"><label>Cột nhãn<input type="number" min="1" max="100" value={labelColumn+1} onChange={e=>setLabelColumn(Math.max(0,Math.min(99,Number(e.target.value)-1)))}/></label><label>Cột giá trị<input type="number" min="1" max="100" value={valueColumn+1} onChange={e=>setValueColumn(Math.max(0,Math.min(99,Number(e.target.value)-1)))}/></label></div><label><input type="checkbox" checked={hasHeader} onChange={e=>setHasHeader(e.target.checked)}/> Bỏ qua hàng tiêu đề</label>
          <p role="status">{sourceResult?.ok?'Đọc được '+sourceResult.labels.length+' dòng từ bảng.':sourceResult&&!sourceResult.ok?sourceResult.reason:'Bảng nguồn không còn tồn tại.'}</p>
          {chart.source&&<p>{chartSourceStatus(base.doc,chart).message}</p>}
          <div className="visual-controls"><button type="button" disabled={!sourceResult?.ok} onClick={refreshSource}>Cập nhật từ nguồn</button><button type="button" onClick={()=>{setSourcePos('');setChart(c=>{const next={...c};delete next.source;return next;});setError('');}}>Hủy liên kết (giữ dữ liệu)</button></div></>}
        </div>
        <div className="visual-stage" aria-label="Xem trước biểu đồ" dangerouslySetInnerHTML={{__html:chartSvg(chart)}}/>
        <div className="visual-fields">{chart.labels.map((l,i)=><div key={i} className="visual-data-row"><label>Nhãn {i+1}<input disabled={linked} maxLength={32} value={l} onChange={e=>rowPatch(i,'labels',e.target.value)}/></label><label>Giá trị {i+1}<input disabled={linked} type="number" value={chart.values[i]} onChange={e=>rowPatch(i,'values',Number(e.target.value))}/></label><button type="button" aria-label={'Xóa dòng '+(i+1)} disabled={linked||chart.labels.length===1} onClick={()=>setChart(c=>({...c,labels:c.labels.filter((_,j)=>i!==j),values:c.values.filter((_,j)=>i!==j)}))}>Xóa</button></div>)}</div>
        <button type="button" disabled={linked||chart.labels.length>=16} onClick={()=>setChart(c=>({...c,labels:[...c.labels,'Mục '+(c.labels.length+1)],values:[...c.values,0]}))}>Thêm dòng dữ liệu</button>
        <label><input type="checkbox" checked={chart.showLabels} onChange={e=>setChart(c=>({...c,showLabels:e.target.checked}))}/> Hiển thị nhãn giá trị</label><label><input type="checkbox" checked={chart.showLegend} onChange={e=>setChart(c=>({...c,showLegend:e.target.checked}))}/> Hiển thị chú giải</label>
      </>}
      {!valid&&<p role="alert">Dữ liệu không hợp lệ hoặc vượt giới hạn vùng vẽ. Biểu đồ tròn cần giá trị không âm và tổng lớn hơn 0.</p>}
      {error&&<p role="alert">{error}</p>}
      <div className="page-setup-actions"><button type="button" onClick={onClose}>Hủy</button><button type="button" className="button primary" disabled={!valid||kind==='chart'&&linked&&!sourceResult?.ok} onClick={save}>Áp dụng</button></div>
    </div>
  </Modal>;
}
