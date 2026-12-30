"use client";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Ruler, ChevronDown } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Selection } from '@tiptap/pm/state';
import type { Doc } from 'yjs';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { TableMap } from '@tiptap/pm/tables';
import { resizeColumnWidths, applyTableWidths, MIN_COLUMN_PX, type TableBoundary } from '@/lib/ruler-table';
import { pageDimensions, readPageLayout, validateContent, validTabStops, type TabStop, type PageLayout } from '@converge/shared';
import { sectionIndex, sectionLayouts, applyScopedGeometry,geometryFields } from '@/lib/section-geometry';
import { clampRuler, displayMeasure, marginBounds, physicalDelta, PX_PER_MM, rulerTicks, type RulerUnit, type MarginEdge } from '@/lib/ruler-geometry';
import { setParagraphLayout } from './page-layout';

type MarkerId = MarginEdge | 'indent' | 'indentLeft' | 'indentRight' | 'hanging' | `column:${number}` | `tab:${number}`;
type Marker = { id: MarkerId; label: string; value: number; position: number; min: number; max: number; sign: number; isMargin: boolean; vertical?: boolean; column?: TableBoundary; tab?: TabStop };
type Frame = { top: number; height: number; width: number };
type Snapshot = { doc: PMNode; selection: Selection; base: PageLayout; range: { from: number; to: number } };
type Drag = { marker: Marker; origin: number; current: number; rendered: number; physical: number; snapshot: Snapshot; pointer: number; node: HTMLButtonElement; unit: RulerUnit };

export function DocumentRuler({ zoom, layout, editor, writable, canEditLayout, ydoc, paperRef, frames }: {
  zoom: number; layout: PageLayout; editor: Editor | null; writable: boolean; canEditLayout: boolean;
  ydoc: Doc; paperRef: RefObject<HTMLDivElement | null>; frames: Frame[];
}) {
  const [, redraw] = useState(0);
  const [unit, setUnit] = useState<RulerUnit>('cm');
  const [toolsHost,setToolsHost]=useState<HTMLElement|null>(null);
  const [toolsOpen,setToolsOpen]=useState(false);
  const [precise,setPrecise]=useState<{id:MarkerId;value:string;before:Snapshot}|null>(null);
  const toolsPopupRef=useRef<HTMLDivElement>(null);
  const toolsTriggerRef=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!toolsOpen)return;
    const close=()=>{const p=toolsPopupRef.current;if(p?.matches(':popover-open'))p.hidePopover();};
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!toolsPopupRef.current?.contains(event.target)&&!toolsTriggerRef.current?.contains(event.target))close();};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();toolsTriggerRef.current?.focus();}};
    document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',escape,true);
    return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape,true);};
  },[toolsOpen]);
  const [tabAlign,setTabAlign]=useState<TabStop['align']>('left');
  const [preview, setPreview] = useState<{ marker: Marker; value: number } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [tabPopup,setTabPopup]=useState<{x:number;y:number;value:string;align:TabStop['align'];original?:TabStop;before:Snapshot}|null>(null);
  const drag = useRef<Drag | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const scale = useRef<HTMLDivElement>(null);
  const verticalScale = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{setToolsHost(host.current?.closest('.docs-editor')?.querySelector<HTMLElement>('.docs-ruler-tools-slot')??null);},[]);
  const [alignment, setAlignment] = useState<{ left: number; width: number; index: number; room: number } | null>(null);
  useEffect(() => {
    if (!editor) return;
    const update = () => redraw(v => v + 1);
    editor.on('selectionUpdate', update); editor.on('update', update);
    return () => { editor.off('selectionUpdate', update); editor.off('update', update); };
  }, [editor]);
  const selection = editor?.state.selection;
  const sections = editor ? sectionLayouts(editor.state.doc, layout) : [];
  const index = sectionIndex(sections, selection?.from ?? 0);
  const active = sections[index]?.layout ?? layout;
  const {width, height} = pageDimensions(active);
  const attrs = editor?.getAttributes(editor.isActive('heading') ? 'heading' : 'paragraph');
  const leftIndent = Number(attrs?.indentLeft ?? 0) / PX_PER_MM;
  const rightIndent = Number(attrs?.indentRight ?? 0) / PX_PER_MM;
  const firstIndent = Number(attrs?.indentFirst ?? 0) / PX_PER_MM;
  const contentWidth = width - active.left - active.right;
  const marks: Marker[] = [];
  for (const [id, label] of [['left','Lề trái'],['right','Lề phải'],['top','Lề trên'],['bottom','Lề dưới']] as const) {
    const vertical = id === 'top' || id === 'bottom';
    const reverse = id === 'right' || id === 'bottom';
    marks.push({ id, label: label+' trên thước', value:active[id], position: reverse ? (vertical ? height : width) - active[id] : active[id], sign:reverse?-1:1,isMargin:true,vertical,...marginBounds(active,id) });
  }
  const schema = editor?.schema.nodes.paragraph?.spec.attrs ?? {};
  const minFirst = 'indentFirst' in schema && leftIndent > 0 ? -Math.min(leftIndent,192/PX_PER_MM) : 0;
  const maxLeft = Math.max(0, Math.min(384/PX_PER_MM,contentWidth-rightIndent-10, contentWidth-rightIndent-firstIndent-10));
  const maxRight = Math.max(0, Math.min(384/PX_PER_MM,contentWidth-leftIndent-Math.max(0,firstIndent)-10));
  marks.push({id:'indent',label:'Thụt đầu dòng trên thước',value:firstIndent,position:active.left+leftIndent+firstIndent,min:minFirst,max:Math.max(0,Math.min(192/PX_PER_MM,contentWidth-leftIndent-rightIndent-10)),sign:1,isMargin:false});
  marks.push({id:'indentLeft',label:'Thụt trái đoạn trên thước',value:leftIndent,position:active.left+leftIndent,min:Math.max(0,-firstIndent),max:maxLeft,sign:1,isMargin:false});
  if ('indentRight' in schema) marks.push({id:'indentRight',label:'Thụt phải đoạn trên thước',value:rightIndent,position:width-active.right-rightIndent,min:0,max:maxRight,sign:-1,isMargin:false});
  if ('indentRight' in schema) marks.push({id:'hanging',label:'Thụt treo trên thước',value:leftIndent,position:active.left+leftIndent,min:Math.max(0,leftIndent+firstIndent-192/PX_PER_MM),max:Math.max(0,Math.min(maxLeft,leftIndent+firstIndent+192/PX_PER_MM)),sign:1,isMargin:false});
  const canTab=!!selection && selection.$from.depth===1 && ['paragraph','heading'].includes(selection.$from.parent.type.name) && 'tabStops' in schema;
  const stops=validTabStops(attrs?.tabStops)?attrs.tabStops:[];
  if(canTab)for(const stop of stops)marks.push({id:'tab:'+stop.position as MarkerId,label:'Tab '+stop.align+' tại '+displayMeasure(stop.position/PX_PER_MM,unit),value:stop.position/PX_PER_MM,position:active.left+stop.position/PX_PER_MM,min:1,max:contentWidth,sign:1,isMargin:false,tab:stop});
  // The table grid is measured in CSS document pixels, not client coordinates.
  if(editor && selection && alignment?.width) {
    const $pos=selection.$from;
    for(let depth=$pos.depth;depth>0;depth--) {
      const table=$pos.node(depth);
      if(table.type.name!=='table')continue;
      const tablePos=$pos.before(depth);
      const dom=editor.view.nodeDOM(tablePos);
      const el=dom instanceof HTMLElement?(dom.matches('table')?dom:dom.querySelector('table')):null;
      const map=TableMap.get(table);
      const cols=el?Array.from(el.querySelectorAll(':scope > colgroup > col')):[];
      const ruler=scale.current?.getBoundingClientRect(), ratio=alignment.width/(width*PX_PER_MM);
      if(el&&ruler&&cols.length===map.width&&ratio>0) {
        const widths=cols.map(col=>col.getBoundingClientRect().width/ratio);
        const origin=(el.getBoundingClientRect().left-ruler.left)/ratio/PX_PER_MM;
        if(widths.every(w=>w>=MIN_COLUMN_PX-.1)) {
          let offset=0;
          for(let j=1;j<map.width;j++){
            offset+=widths[j-1]!/PX_PER_MM;
            const min=offset-(widths[j-1]!-MIN_COLUMN_PX)/PX_PER_MM,max=offset+(widths[j]!-MIN_COLUMN_PX)/PX_PER_MM;
            marks.push({id:'column:'+j as MarkerId,label:'Ranh giới cột '+j+' trên thước',value:offset,position:origin+offset,min,max,sign:1,isMargin:false,column:{tablePos,widths:widths.map(Math.round),boundary:j}});
          }
        }
      }
      break;
    }
  }
  // Align to the actual page box, not a viewport-constrained ruler width.
  useLayoutEffect(() => {
    const paper = paperRef.current, el=host.current;
    if (!paper || !el || !editor || editor.isDestroyed) return;
    const wrap=paper.closest('.document-paper-wrap');
    const measure = () => {
      if(editor.isDestroyed) return;
      const sheets=Array.from(paper.querySelectorAll<HTMLElement>('.document-sheet'));
      let n=0;
      try {
        const y=editor.view.coordsAtPos(editor.state.selection.head).top;
        const hit=sheets.findIndex(sheet=>{const rect=sheet.getBoundingClientRect();return y>=rect.top-1 && y<rect.bottom+1;});
        if(hit>=0)n=hit;
      } catch {}
      const box=sheets[n]?.getBoundingClientRect() ?? paper.getBoundingClientRect();
      const ruler=el.getBoundingClientRect();
      const next={left:box.left-ruler.left,width:box.width,index:n,room:ruler.right-box.right};
      setAlignment(old=>old && old.index===next.index && Math.abs(old.left-next.left)<.1 && Math.abs(old.width-next.width)<.1 && Math.abs(old.room-next.room)<.1 ? old : next);
    };
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(paper); observer.observe(el);
    const update=()=>measure();
    wrap?.addEventListener('scroll',update,{passive:true}); window.addEventListener('resize',update);
    editor.on('selectionUpdate',update); editor.on('update',update);
    return ()=>{observer.disconnect();wrap?.removeEventListener('scroll',update);window.removeEventListener('resize',update);editor.off('selectionUpdate',update);editor.off('update',update);};
  },[editor,paperRef,zoom,frames,width,height]);
  function cancel() {
    const a=drag.current;
    drag.current=null; setPreview(null);
    if(a?.node.hasPointerCapture(a.pointer))a.node.releasePointerCapture(a.pointer);
  }
  useEffect(()=>{
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&drag.current){event.preventDefault();event.stopPropagation();cancel();}};
    document.addEventListener('keydown',escape,true);
    return ()=>{document.removeEventListener('keydown',escape,true);};
  },[]);
  function snapshot(): Snapshot | null {
    if(!editor || editor.isDestroyed)return null;
    const sel=editor.state.selection;
    return {doc:editor.state.doc, selection:sel, base:layout, range:{from:sel.from,to:sel.to}};
  }
  function currentSnapshot(before:Snapshot){
    const latest=readPageLayout(ydoc);
    return !!editor&&!editor.isDestroyed&&editor.state.doc===before.doc&&editor.state.selection.eq(before.selection)&&geometryFields.every(field=>latest[field]===before.base[field]);
  }
  function changeTab(before:Snapshot|null,original:TabStop|undefined,replacement:TabStop|undefined) {
    if(!before||!editor?.isEditable||!writable||editor.isDestroyed||!currentSnapshot(before)) {setFeedback('Vùng chọn đã thay đổi. Hãy chọn lại đoạn văn.');return false;}
    const tr=editor.state.tr; const positions:number[]=[];
    if(before.selection.empty && before.selection.$from.depth===1 && before.selection.$from.parent.isTextblock)positions.push(before.selection.$from.before(1));
    else before.doc.nodesBetween(before.range.from,before.range.to,(node,pos,parent)=>{if(parent===before.doc&&['paragraph','heading'].includes(node.type.name))positions.push(pos);});
    if(!positions.length)return false;
    try{
      for(const pos of positions) {
        const node=tr.doc.nodeAt(pos)!;
        const current=validTabStops(node.attrs.tabStops)?node.attrs.tabStops:[];
        if(original&&!current.some(stop=>stop.position===original.position&&stop.align===original.align))throw new Error('Mixed tab stops');
        let next=current.filter(stop=>!original||stop.position!==original.position);
        if(replacement)next=[...next.filter(stop=>stop.position!==replacement.position),replacement].sort((a,b)=>a.position-b.position);
        if(!validTabStops(next))throw new Error('Invalid tabs');
        tr.setNodeMarkup(pos,undefined,{...node.attrs,tabStops:next.length?next:null});
      }
      validateContent(tr.doc.toJSON());
      const manager=yUndoPluginKey.getState(editor.state)?.undoManager;
      manager?.stopCapturing();if(tr.docChanged)editor.view.dispatch(tr);manager?.stopCapturing();
      setFeedback('');return true;
    }catch{setFeedback('Không thể áp dụng Tab Stop; kiểm tra vị trí hoặc vùng chọn có định dạng khác nhau.');return false;}
  }
  function openTab(x:number,y:number,value:number,original?:TabStop){
    const before=snapshot();if(!before||!canTab||!writable)return;
    setTabPopup({x:Math.max(4,Math.min(window.innerWidth-220,x)),y:Math.max(4,Math.min(window.innerHeight-210,y)),value:String(Number(value.toFixed(2))),align:original?.align??tabAlign,original,before});
  }
  function commit(marker:Marker, value:number, before:Snapshot|null) {
    setFeedback('');
    if(!editor?.isEditable || !before || editor.isDestroyed) return false;
    if(!currentSnapshot(before)) {setFeedback('Tài liệu hoặc vùng chọn vừa thay đổi. Hãy kéo lại.');return false;}
    try {
      if(marker.isMargin) {
        if(!canEditLayout)return false;
        if(!applyScopedGeometry(editor,ydoc,before,'current',{[marker.id]:value})) throw new Error('stale');
      } else {
        if(!writable)return false;
        const manager=yUndoPluginKey.getState(editor.state)?.undoManager;
        manager?.stopCapturing();
        try {
          const px=value*PX_PER_MM;
          if(marker.tab){
            if(!changeTab(before,marker.tab,{position:value*PX_PER_MM,align:marker.tab.align}))return false;
          } else if(marker.column){
            const widths=resizeColumnWidths(marker.column.widths,marker.column.boundary,(value-marker.value)*PX_PER_MM);
            if(!widths)throw new Error('Invalid table width');
            const tr=editor.state.tr; applyTableWidths(tr,marker.column.tablePos,widths); validateContent(tr.doc.toJSON()); if(tr.docChanged)editor.view.dispatch(tr);
          } else if(marker.id==='hanging') {
            const first=(firstIndent+leftIndent-value)*PX_PER_MM;
            setParagraphLayout(editor,{indentLeft:px,indentFirst:first});
          } else setParagraphLayout(editor,{[marker.id==='indent'?'indentFirst':marker.id]:px});
        } finally {manager?.stopCapturing();}
      }
      return true;
    } catch {setFeedback('Không áp dụng được thay đổi; hãy thử lại với vùng chọn hiện tại.');return false;}
  }
  function bound(m:Marker,value:number){return clampRuler(value,m.min,Math.max(m.min,m.max));}
  const displayed=(m:Marker)=>preview?.marker.id===m.id?preview.value:m.value;
  const position=(m:Marker)=>m.position+(displayed(m)-m.value)*m.sign;
  function pointerDown(event:ReactPointerEvent<HTMLButtonElement>,m:Marker,physical:number) {
    const rect=(m.vertical?verticalScale:scale).current?.getBoundingClientRect();
    const before=snapshot();
    const rendered=rect && (m.vertical?rect.height:rect.width);
    if(!rendered||!before||event.button!==0||!event.isPrimary||drag.current||(m.isMargin?!canEditLayout:!writable))return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current={marker:m,origin:m.vertical?event.clientY:event.clientX,current:m.value,rendered,physical,snapshot:before,pointer:event.pointerId,node:event.currentTarget,unit};
    setPreview({marker:m,value:m.value});
  }
  function markerButton(m:Marker,physical:number) {
    const value=displayed(m);
    // Keep the established millimetre margin API and accessible values.
    const label=displayMeasure(value,unit);
    return <button key={m.id} className={'ruler-marker ruler-marker-'+(m.column?'column':m.tab?'tab':m.id)} style={m.vertical?{top:100*position(m)/physical+'%'}:{left:100*position(m)/physical+'%'}}
      type="button" role="slider" data-align={m.tab?.align} aria-label={m.label} aria-orientation={m.vertical?'vertical':'horizontal'} aria-valuemin={m.min} aria-valuemax={Math.max(m.min,m.max)} aria-valuenow={Number(value.toFixed(2))} aria-valuetext={displayMeasure(value,unit)} title={m.label+' ('+label+')'}
      disabled={m.isMargin?!canEditLayout:!writable || !selection?.$from.parent.isTextblock}
      onClick={event=>event.stopPropagation()} onContextMenu={event=>{if(m.tab){event.preventDefault();openTab(event.clientX,event.clientY,m.value,m.tab);}}} onDoubleClick={event=>{if(m.tab){event.preventDefault();openTab(event.clientX,event.clientY,m.value,m.tab);}}} onPointerDown={event=>pointerDown(event,m,physical)}
      onPointerMove={event=>{
        const a=drag.current;
        if(!a||a.pointer!==event.pointerId||a.marker.id!==m.id)return;
        const coord=m.vertical?event.clientY:event.clientX;
        a.current=bound(a.marker,a.marker.value+physicalDelta(coord-a.origin,a.rendered,a.physical)*a.marker.sign);
        setPreview({marker:a.marker,value:a.current});
      }}
      onPointerUp={event=>{const a=drag.current;if(a?.pointer!==event.pointerId||a.marker.id!==m.id)return;const off=a.marker.tab&&scale.current&&Math.abs(event.clientY-scale.current.getBoundingClientRect().bottom)>40;cancel();if(off)changeTab(a.snapshot,a.marker.tab,undefined);else if(a.current!==a.marker.value)commit(a.marker,a.current,a.snapshot);}}
      onPointerCancel={event=>{if(drag.current?.pointer===event.pointerId)cancel();}} onLostPointerCapture={event=>{if(drag.current?.pointer===event.pointerId)cancel();}}
      onKeyDown={event=>{
        if(m.tab&&(event.key==='Delete'||event.key==='Backspace')){event.preventDefault();changeTab(snapshot(),m.tab,undefined);return;}
        if(m.tab&&event.key==='Enter'){event.preventDefault();const rect=event.currentTarget.getBoundingClientRect();openTab(rect.x,rect.bottom,m.value,m.tab);return;}
        const step=event.shiftKey?5:1;
        const keys:Record<string,number>={ArrowRight:value+step,ArrowUp:value+step,ArrowLeft:value-step,ArrowDown:value-step,Home:m.min,End:m.max};
        if(!Object.hasOwn(keys,event.key))return;
        event.preventDefault();commit(m,bound(m,keys[event.key]!),snapshot());
      }} />;
  }
  const edgeValue=(edge:MarginEdge)=>displayed(marks.find(m=>m.id===edge)!);
  const frame=frames[alignment?.index??0];
  const sheetWidth=frame?.width??width*PX_PER_MM;
  const activeGuide=preview && (preview.marker.vertical?verticalScale:scale).current?.getBoundingClientRect();
  const paperBox=paperRef.current?.querySelectorAll('.document-sheet')[alignment?.index??0]?.getBoundingClientRect();
  const guideRect=activeGuide && paperBox && preview ? (()=> {
    const vertical=preview.marker.vertical;
    const p=position(preview.marker)/(vertical?height:width);
    return vertical ? {left:paperBox.left,top:activeGuide.top+p*activeGuide.height,width:paperBox.width,height:1} : {left:activeGuide.left+p*activeGuide.width,top:paperBox.top,width:1,height:paperBox.height};
  })():null;
  const paper=paperRef.current;
  return <div ref={host} className={'document-ruler interactive-ruler ruler-workspace'+(marks.some(m=>m.column)?' ruler-with-table':'')+(canTab&&stops.length?' ruler-with-tabs':'')} aria-label="Thước tài liệu">
    <div ref={scale} className="ruler-scale" onMouseDown={event=>{if(event.target===event.currentTarget)event.preventDefault();}} onClick={event=>{if(!canTab||!writable||event.target!==event.currentTarget)return;const rect=event.currentTarget.getBoundingClientRect();const value=Math.round((event.clientX-rect.left)*width/rect.width-active.left);if(value>=1&&value<=contentWidth)changeTab(snapshot(),undefined,{position:value*PX_PER_MM,align:tabAlign});}} style={{width:alignment?.width??width*PX_PER_MM*zoom/100,marginLeft:alignment?.left??0}}>
      <div className="ruler-margin ruler-margin-left" style={{width:100*edgeValue('left')/width+'%'}}/>
      <div className="ruler-margin ruler-margin-right" style={{width:100*edgeValue('right')/width+'%'}}/>
      {rulerTicks(width,unit,edgeValue('left')).map(t=><span key={t.mm} aria-hidden="true" className={'ruler-tick '+(t.major?'ruler-centimeter':t.medium?'ruler-mid-tick':'')+(t.mm<edgeValue('left')||t.mm>width-edgeValue('right')?' ruler-outside':'')} style={{left:100*t.mm/width+'%'}}>{t.label&&<span className="ruler-number">{t.label}</span>}</span>)}
      {marks.filter(m=>!m.vertical).map(m=>markerButton(m,width))}
      {preview&&!preview.marker.vertical&&<output className="ruler-drag-value" style={{left:100*position(preview.marker)/width+'%'}}>{displayMeasure(preview.value,unit)}</output>}
    </div>
    {toolsHost&&createPortal(<div className="ruler-tools">
      <button ref={toolsTriggerRef} type="button" className="ruler-tools-trigger" aria-label="Tùy chọn thước" title="Tùy chọn thước và Tab" aria-haspopup="dialog" aria-expanded={toolsOpen} onMouseDown={event=>event.preventDefault()} onClick={event=>{
        const popup=toolsPopupRef.current;if(!popup)return;
        if(popup.matches(':popover-open')){popup.hidePopover();return;}
        const before=snapshot(),marker=marks.find(m=>m.id===(canEditLayout?'left':'indent'));
        setPrecise(before&&marker?{id:marker.id,value:String(Number(marker.value.toFixed(2))),before}:null);setFeedback('');
        const rect=event.currentTarget.getBoundingClientRect();
        popup.showPopover();
        popup.style.left=Math.max(4,Math.min(window.innerWidth-popup.offsetWidth-8,rect.right-popup.offsetWidth))+'px';
        popup.style.top=Math.max(4,Math.min(window.innerHeight-popup.offsetHeight-8,rect.bottom+4))+'px';
      }}><Ruler size={15}/><ChevronDown size={11}/></button>
      <div className="ruler-tools-popup" ref={toolsPopupRef} popover="manual" role="dialog" aria-label="Tùy chọn thước và Tab" onToggle={event=>setToolsOpen(event.currentTarget.matches(':popover-open'))}>
        <label className="ruler-tools-unit">Đơn vị đo <select className="ruler-unit" aria-label="Đơn vị trên thước" value={unit} onChange={event=>setUnit(event.target.value as RulerUnit)}><option value="cm">cm</option><option value="mm">mm</option><option value="in">in</option></select></label>
        {precise&&(canEditLayout||writable)&&<form className="ruler-precise-form" onSubmit={event=>{
          event.preventDefault();
          const m=marks.find(item=>item.id===precise.id),value=Number(precise.value);
          if(!m||!precise.value.trim()||!Number.isFinite(value)||value<m.min||value>Math.max(m.min,m.max)){setFeedback('Giá trị ngoài phạm vi cho phép.');return;}
          if(!editor||(m.isMargin?!canEditLayout:!writable)||!currentSnapshot(precise.before)){setFeedback('Tài liệu hoặc vùng chọn đã thay đổi. Mở lại tùy chọn thước.');return;}
          if(commit(m,value,precise.before))toolsPopupRef.current?.hidePopover();
        }}>
          <label>Điều chỉnh chính xác<select aria-label="Thông số trên thước" value={precise.id} onChange={event=>{const m=marks.find(item=>item.id===event.target.value);if(m){setPrecise({...precise,id:m.id,value:String(Number(m.value.toFixed(2)))});setFeedback('');}}}>
            {marks.filter(m=>!m.tab&&!m.column&&(m.isMargin?canEditLayout:writable)).map(m=><option key={m.id} value={m.id}>{m.label.replace(' trên thước','')}</option>)}
          </select></label>
          <label>Giá trị (mm)<input aria-label="Giá trị thước (mm)" type="number" step="any" required value={precise.value} onChange={event=>setPrecise({...precise,value:event.target.value})}/></label>
          {feedback&&<p role="alert">{feedback}</p>}
          <button type="submit" className="button secondary small">Áp dụng thông số</button>
        </form>}
        {canTab&&writable&&<><button className="ruler-tab-type" type="button" aria-label={"Kiểu Tab: "+({left:"Căn trái",center:"Căn giữa",right:"Căn phải"}[tabAlign])} title="Đổi kiểu Tab rồi bấm vào thước để đặt điểm dừng" data-align={tabAlign} onMouseDown={event=>event.preventDefault()} onClick={()=>setTabAlign(v=>v==="left"?"center":v==="center"?"right":"left")}><span aria-hidden="true"/><span>Kiểu Tab: {({left:"Trái",center:"Giữa",right:"Phải"}[tabAlign])}</span></button><button className="ruler-add-tab" type="button" title="Thêm điểm dừng Tab (hoặc bấm lên thước)" aria-label="+ Tab" onMouseDown={event=>event.preventDefault()} onClick={event=>{const rect=event.currentTarget.getBoundingClientRect();toolsPopupRef.current?.hidePopover();openTab(rect.x,rect.bottom,Math.max(1,contentWidth/4));}}>Thêm điểm dừng Tab…</button></>}
      </div>
    </div>,toolsHost)}
    {tabPopup&&createPortal(<form className="ruler-tab-popup" role="dialog" aria-label="Điểm dừng Tab" style={{left:tabPopup.x,top:tabPopup.y}} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setTabPopup(null);}}} onSubmit={event=>{event.preventDefault();const value=Number(tabPopup.value);if(!Number.isFinite(value)||value<1||value>contentWidth){setFeedback('Vị trí Tab không hợp lệ.');return;}if(changeTab(tabPopup.before,tabPopup.original,{position:value*PX_PER_MM,align:tabPopup.align}))setTabPopup(null);}}>
      <label>Vị trí (mm)<input aria-label="Vị trí Tab (mm)" type="number" min={1} max={contentWidth} step="any" required value={tabPopup.value} onChange={event=>setTabPopup({...tabPopup,value:event.target.value})}/></label>
      <label>Loại Tab<select aria-label="Loại Tab" value={tabPopup.align} onChange={event=>setTabPopup({...tabPopup,align:event.target.value as TabStop['align']})}><option value="left">Căn trái</option><option value="center">Căn giữa</option><option value="right">Căn phải</option></select></label>
      {feedback&&<span role="alert">{feedback}</span>}
      <div><button type="submit" className="button primary small">Áp dụng</button>{tabPopup.original&&<button type="button" onClick={()=>{if(changeTab(tabPopup.before,tabPopup.original,undefined))setTabPopup(null);}}>Xóa</button>}<button type="button" onClick={()=>setTabPopup(null)}>Hủy</button></div>
    </form>,document.body)}
    {paper && frame && createPortal(<div className="ruler-vertical" ref={verticalScale} aria-label="Thước dọc" style={{top:frame.top,height:height*PX_PER_MM,left:'calc(50% - '+(sheetWidth/2+23)+'px)'}}>
      <div className="ruler-vertical-margin" style={{top:0,height:100*edgeValue('top')/height+'%'}}/>
      <div className="ruler-vertical-margin" style={{bottom:0,height:100*edgeValue('bottom')/height+'%'}}/>
      {rulerTicks(height,unit,edgeValue('top')).map(t=><span aria-hidden="true" key={t.mm} className={'ruler-vertical-tick '+(t.major?'ruler-major':t.medium?'ruler-mid-tick':'')+(t.mm<edgeValue('top')||t.mm>height-edgeValue('bottom')?' ruler-outside':'')} style={{top:100*t.mm/height+'%'}}>{t.label}</span>)}
      {marks.filter(m=>m.vertical).map(m=>markerButton(m,height))}
      {preview?.marker.vertical&&<output className="ruler-drag-value ruler-vertical-value" style={{top:100*position(preview.marker)/height+'%'}}>{displayMeasure(preview.value,unit)}</output>}
    </div>,paper)}
    {guideRect&&createPortal(<div className="ruler-alignment-guide" style={guideRect} aria-hidden="true"/>,document.body)}
    <span role="status" className="sr-only">{feedback}</span>
  </div>;
}
