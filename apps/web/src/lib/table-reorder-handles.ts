import {useEffect} from 'react';
import type {Editor} from '@tiptap/react';
import {cellAround,findTable,TableMap} from '@tiptap/pm/tables';
import {axisGroups,tableArea,tableDOM,moveTableAxisAt,pinnedHeaderCount,type TableArea} from './table-tools';

export function useTableReorderHandles(editor:Editor|null,allowed:boolean){
  useEffect(()=>{
    if(!editor||!allowed||!editor.isEditable)return;
    const view=editor.view,root=view.dom;
    const controls=['row','column'].map(axis=>{
      const button=document.createElement('button');button.type='button';
      button.className='table-axis-handle';
      button.dataset.axis=axis;button.dataset.pageLayoutWidget='';
      button.setAttribute('aria-label',axis==='row'?'Kéo hàng trực tiếp':'Kéo cột trực tiếp');
      button.title=axis==='row'?'Kéo hàng hoặc nhóm hàng gộp':'Kéo cột hoặc nhóm cột gộp';
      button.textContent='⠿';button.hidden=true;document.body.append(button);
      return button;
    });
    const status=document.createElement('span');status.className='sr-only table-axis-status';status.setAttribute('role','status');document.body.append(status);
    let hover:{area:TableArea;doc:typeof view.state.doc}|null=null;
    let drag:{axis:'row'|'column';from:number;table:number;area:TableArea;doc:typeof view.state.doc;selection:typeof view.state.selection;pointer:number;button:HTMLButtonElement}|null=null;
    let frame=0;
    function active(){
      if(!editor||editor.isDestroyed||!editor.isEditable)return null;
      const a=hover?.doc===view.state.doc?hover.area:tableArea(editor);if(!a)return null;
      const table=tableDOM(editor,a.tableStart-1);
      if(!table)return null;
      const row=Array.from(table.tBodies[0]?.rows??[]).filter(r=>!r.hasAttribute('data-page-layout-widget'))[a.top];
      const col=table.querySelectorAll(':scope > colgroup > col')[a.left];
      if(!row||!col)return null;
      return {a,table,row,col};
    }
    function update(){
      frame=0;if(drag)return;
      const current=active();
      const viewport=root.closest('.document-paper-wrap')?.getBoundingClientRect()??root.getBoundingClientRect();
      for(const button of controls){
        if(!current){button.hidden=true;continue;}
        const {a,table,row,col}=current,tableRect=table.getBoundingClientRect(),rowRect=row.getBoundingClientRect(),colRect=col.getBoundingClientRect();
        const axis=button.dataset.axis, isRow=axis==='row';
        const group=axisGroups(a.table,isRow?'row':'column').find(g=>g.includes(isRow?a.top:a.left));
        const x=isRow?tableRect.left-21:colRect.left+colRect.width/2-9;
        const y=isRow?rowRect.top+rowRect.height/2-9:tableRect.top-21;
        button.hidden=!group||(isRow&&group[0]!<pinnedHeaderCount(a.table))||x<viewport.left-22||x>viewport.right||y<viewport.top||y>Math.min(viewport.bottom,window.innerHeight)-18;
        button.dataset.index=String(isRow?a.top:a.left);button.style.left=x+'px';button.style.top=y+'px';
      }
    }
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
    function cancel(){
      const old=drag;drag=null;
      if(old?.button.hasPointerCapture(old.pointer))old.button.releasePointerCapture(old.pointer);
      schedule();
    }
    function hoverCell(e:PointerEvent){
      if(drag||!(e.target instanceof Element))return;
      const cell=e.target.closest('td,th');
      if(!cell||!root.contains(cell)||cell.closest('[data-page-layout-widget]')){hover=null;schedule();return;}
      try{
        const $cell=cellAround(view.state.doc.resolve(view.posAtDOM(cell,0))),table=$cell&&findTable($cell);
        if(!table||!$cell)return;
        const map=TableMap.get(table.node);
        if(map.problems?.some(p=>p.type!=='colwidth mismatch'))return;
        hover={doc:view.state.doc,area:{...map.findCell($cell.pos-table.start),table:table.node,tableStart:table.start,map}};
        schedule();
      }catch{hover=null;schedule();}
    }
    function down(e:PointerEvent){
      const current=active();if(!current||e.button!==0||drag)return;
      const button=e.currentTarget as HTMLButtonElement,axis=button.dataset.axis as 'row'|'column';
      e.preventDefault();e.stopPropagation();
      drag={axis,from:axis==='row'?current.a.top:current.a.left,table:current.a.tableStart-1,area:current.a,doc:view.state.doc,selection:view.state.selection,pointer:e.pointerId,button};
      status.textContent='Đang kéo '+axis+' '+drag.from;
      button.setPointerCapture(e.pointerId);
    }
    function up(e:PointerEvent){
      const old=drag;if(!old||old.pointer!==e.pointerId)return;
      cancel();if(!editor||editor.isDestroyed||!editor.isEditable||view.state.doc!==old.doc||!view.state.selection.eq(old.selection)){status.textContent='Tài liệu đã thay đổi. Hãy kéo lại.';return;}
      const cell=document.elementFromPoint(e.clientX,e.clientY)?.closest('td,th');
      if(!cell||!root.contains(cell)||cell.closest('[data-page-layout-widget]')){status.textContent='Thả ngoài bảng.';return;}
      try{
        const $cell=cellAround(view.state.doc.resolve(view.posAtDOM(cell,0))),table=$cell&&findTable($cell);
        if(!$cell||!table||table.pos!==old.table){status.textContent='Thả ngoài bảng ban đầu.';return;}
        const rect=TableMap.get(table.node).findCell($cell.pos-table.start);
        if(!moveTableAxisAt(editor,old.area,old.axis,old.from,old.axis==='row'?rect.top:rect.left))throw new Error('Không thể di chuyển.');
        status.textContent='Đã di chuyển.';
      }catch(error){status.textContent=error instanceof Error?error.message:'Không thể di chuyển.';}
    }
    function key(e:KeyboardEvent){
      if(e.key==='Escape'&&drag){e.preventDefault();cancel();}
      if(!e.altKey||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)||!editor)return;
      const current=active();if(!current)return;
      e.preventDefault();
      const axis=(e.currentTarget as HTMLButtonElement).dataset.axis as 'row'|'column',groups=axisGroups(current.a.table,axis);
      const from=axis==='row'?current.a.top:current.a.left,index=groups.findIndex(g=>g.includes(from));
      const target=groups[index+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1)]?.[0];
      if(target===undefined)return;
      try{moveTableAxisAt(editor,current.a,axis,from,target);}catch(error){status.textContent=String(error);}
    }
    for(const button of controls){button.addEventListener('pointerdown',down);button.addEventListener('pointerup',up);button.addEventListener('pointercancel',cancel);button.addEventListener('lostpointercapture',cancel);button.addEventListener('keydown',key);}
    root.addEventListener('pointermove',hoverCell);
    editor.on('selectionUpdate',schedule);editor.on('update',schedule);
    window.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);
    const observer=new ResizeObserver(schedule);observer.observe(root);schedule();
    return ()=>{cancel();cancelAnimationFrame(frame);observer.disconnect();root.removeEventListener('pointermove',hoverCell);editor.off('selectionUpdate',schedule);editor.off('update',schedule);window.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);controls.forEach(b=>b.remove());status.remove();};
  },[editor,allowed]);
}
