import {useEffect} from 'react';
import type {Editor} from '@tiptap/react';
import {cellAround,findTable,TableMap,CellSelection} from '@tiptap/pm/tables';
import {resizeColumnWidths,applyTableWidths,MIN_COLUMN_PX} from './ruler-table';
import {applyTransaction,readGeometry,type TableArea} from './table-tools';

type Edge={axis:'x'|'y';tablePos:number;rowPos:number;boundary:number;columns:number[];height:number;scale:number;rect:DOMRect;coordinate:number};
export function useTableResize(editor:Editor|null,locked:boolean){
  useEffect(()=>{
    if(!editor||locked||!editor.isEditable)return;
    const view=editor.view,root=view.dom;
    let active:{edge:Edge;doc:typeof editor.state.doc;pointer:number;start:number;delta:number;guide:HTMLDivElement}|null=null;
    function detect(e:PointerEvent):Edge|null{
      if(!editor||!editor.isEditable||!(e.target instanceof Element))return null;
      const cell=e.target.closest<HTMLTableCellElement>('td,th');
      if(!cell||!root.contains(cell)||cell.closest('[data-page-layout-widget]'))return null;
      const tr=cell.parentElement;
      if(!(tr instanceof HTMLTableRowElement))return null;
      const box=cell.getBoundingClientRect(),rowBox=tr.getBoundingClientRect();
      const x=Math.abs(e.clientX-box.right)<=5,y=Math.abs(e.clientY-rowBox.bottom)<=5;
      if(!x&&!y)return null;
      try{
        const $cell=cellAround(view.state.doc.resolve(view.posAtDOM(cell,0)));
        if(!$cell)return null;
        const found=findTable($cell);
        if(!found)return null;
        const map=TableMap.get(found.node),offset=$cell.pos-found.start,rect=map.findCell(offset);
        if(map.problems?.some(p=>p.type!=='colwidth mismatch'))return null;
        const area:TableArea={...rect,table:found.node,tableStart:found.start,map};
        const g=readGeometry(editor,area);
        if(!g||g.columns.length!==map.width)return null;
        if(x&&rect.right<map.width&&g.columns.every(w=>w>=MIN_COLUMN_PX)){
          return {axis:'x',tablePos:found.pos,rowPos:0,boundary:rect.right,columns:g.columns,height:0,scale:g.scale,rect:g.dom.getBoundingClientRect(),coordinate:box.right};
        }
        if(y&&rect.bottom-rect.top===1&&!tr.querySelector('[data-page-layout-widget]')){
          let rowPos=found.start;
          for(let i=0;i<rect.top;i++)rowPos+=found.node.child(i).nodeSize;
          return {axis:'y',tablePos:found.pos,rowPos,boundary:0,columns:[],height:rowBox.height/g.scale,scale:g.scale,rect:rowBox,coordinate:rowBox.bottom};
        }
      }catch{}
      return null;
    }
    function clear(){
      active?.guide.remove();active=null;root.style.cursor='';
    }
    function move(e:PointerEvent){
      if(!active){const edge=detect(e);root.style.cursor=edge?.axis==='x'?'col-resize':edge?.axis==='y'?'row-resize':'';return;}
      if(e.pointerId!==active.pointer)return;
      e.preventDefault();
      const {edge}=active;
      const delta=((edge.axis==='x'?e.clientX:e.clientY)-active.start)/edge.scale;
      if(edge.axis==='x'){
        const next=resizeColumnWidths(edge.columns,edge.boundary,delta);
        if(!next)return;
        active.delta=next[edge.boundary-1]!-edge.columns[edge.boundary-1]!;
        active.guide.style.left=(edge.coordinate+active.delta*edge.scale)+'px';
      }else{
        active.delta=Math.max(-edge.height,Math.min(1200-edge.height,delta));
        active.guide.style.top=(edge.coordinate+active.delta*edge.scale)+'px';
      }
    }
    function down(e:PointerEvent){
      if(e.button!==0||active)return;
      const edge=detect(e);if(!edge)return;
      e.preventDefault();e.stopPropagation();
      const guide=document.createElement('div');guide.className='table-resize-guide';guide.dataset.pageLayoutWidget='';
      Object.assign(guide.style,edge.axis==='x'?{left:edge.coordinate+'px',top:edge.rect.top+'px',height:edge.rect.height+'px',width:'2px'}:{top:edge.coordinate+'px',left:edge.rect.left+'px',width:edge.rect.width+'px',height:'2px'});
      document.body.append(guide);
      active={edge,doc:view.state.doc,pointer:e.pointerId,start:edge.axis==='x'?e.clientX:e.clientY,delta:0,guide};
      root.setPointerCapture?.(e.pointerId);
    }
    function up(e:PointerEvent){
      if(!active||active.pointer!==e.pointerId)return;
      const drag=active;
      clear();if(root.hasPointerCapture?.(e.pointerId))root.releasePointerCapture(e.pointerId);
      if(!editor?.isEditable||view.state.doc!==drag.doc||Math.abs(drag.delta)<.5)return;
      const tr=view.state.tr;
      try{
        if(drag.edge.axis==='x'){
          const widths=resizeColumnWidths(drag.edge.columns,drag.edge.boundary,drag.delta);
          if(!widths)return;
          applyTableWidths(tr,drag.edge.tablePos,widths);
        }else{
          const node=tr.doc.nodeAt(drag.edge.rowPos);
          if(node?.type.name!=='tableRow')return;
          tr.setNodeMarkup(drag.edge.rowPos,undefined,{...node.attrs,rowMinHeight:Math.round(drag.edge.height+drag.delta)});
        }
        applyTransaction(editor,tr);
      }catch{/* Invalid geometry is discarded, never partially applied. */}
    }
    function cancel(){if(active&&root.hasPointerCapture?.(active.pointer))root.releasePointerCapture(active.pointer);clear();}
    function key(e:KeyboardEvent){if(e.key==='Escape'&&active){e.preventDefault();cancel();}}
    // Native tableEditing uses posAtCoords, which can resolve the wrong cell
    // in a scaled, paginated editor. Keep the original DOM cell identity as
    // a fallback for a genuine mouse drag between cells in the same table.
    let cellDrag:{doc:typeof view.state.doc;anchor:number;table:number;x:number;y:number}|null=null;
    let selectionFrame=0;
    function cellHit(target:EventTarget|null){
      if(!(target instanceof Element))return null;
      const cell=target.closest<HTMLTableCellElement>('td,th');
      if(!cell||!root.contains(cell)||cell.closest('[data-page-layout-widget]'))return null;
      try{
        const $cell=cellAround(view.state.doc.resolve(view.posAtDOM(cell,0)));
        const table=$cell&&findTable($cell);
        return $cell&&table?{pos:$cell.pos,table:table.pos}:null;
      }catch{return null;}
    }
    function cellStart(e:MouseEvent){
      cellDrag=null;
      if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||active||!editor?.isEditable)return;
      const cell=cellHit(e.target);
      if(cell)cellDrag={doc:view.state.doc,anchor:cell.pos,table:cell.table,x:e.clientX,y:e.clientY};
    }
    function cellEnd(e:MouseEvent){
      const start=cellDrag;cellDrag=null;
      if(!start||e.button!==0||view.state.doc!==start.doc||Math.hypot(e.clientX-start.x,e.clientY-start.y)<4)return;
      const hit=cellHit(e.target);
      if(!hit||hit.table!==start.table||hit.pos===start.anchor)return;
      cancelAnimationFrame(selectionFrame);
      selectionFrame=requestAnimationFrame(()=>{
        if(!editor||editor.isDestroyed||!editor.isEditable||view.state.doc!==start.doc)return;
        if(view.state.selection instanceof CellSelection)return;
        try{
          const selection=CellSelection.create(view.state.doc,start.anchor,hit.pos);
          view.dispatch(view.state.tr.setSelection(selection).setMeta('addToHistory',false));
        }catch{/* Ignore stale or invalid cell positions. */}
      });
    }
    function lostCapture(){if(active)clear();}
    root.addEventListener('pointerdown',down,true);
    root.addEventListener('pointermove',move);
    root.addEventListener('lostpointercapture',lostCapture);
    root.addEventListener('mousedown',cellStart,true);
    document.addEventListener('mouseup',cellEnd);
    window.addEventListener('pointerup',up);
    window.addEventListener('pointercancel',cancel);
    window.addEventListener('keydown',key);
    return ()=>{cancel();cancelAnimationFrame(selectionFrame);cellDrag=null;root.removeEventListener('pointerdown',down,true);root.removeEventListener('pointermove',move);root.removeEventListener('lostpointercapture',lostCapture);root.removeEventListener('mousedown',cellStart,true);document.removeEventListener('mouseup',cellEnd);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',cancel);window.removeEventListener('keydown',key);};
  },[editor,locked]);
}
