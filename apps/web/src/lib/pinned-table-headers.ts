import {useEffect} from 'react';
import type {Editor} from '@tiptap/react';
import {Plugin,PluginKey} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import {pinnedHeaderCount,tableDOM} from './table-tools';
const key=new PluginKey<DecorationSet>('converge-pinned-headers');
export function usePinnedTableHeaders(editor:Editor|null){
  useEffect(()=>{
    if(!editor)return;
    const view=editor.view,root=view.dom;
    let frame=0,signature='',paper:HTMLElement|null=null;
    const mode=new MutationObserver(schedule);
    const plugin=new Plugin({
      key,state:{init:()=>DecorationSet.empty,apply:(tr,old)=>tr.getMeta(key)??old.map(tr.mapping,tr.doc)},
      props:{decorations:state=>key.getState(state)},
    });
    editor.registerPlugin(plugin);
    function refresh(){
      frame=0;
      if(!editor||editor.isDestroyed)return;
      const host=root.closest<HTMLElement>('.document-paper');
      if(host!==paper){mode.disconnect();paper=host;if(paper)mode.observe(paper,{attributes:true,attributeFilter:['data-paged']});}
      const decorations:Decoration[]=[],keys:string[]=[];
      if(paper?.dataset.paged==='false'){
        editor.state.doc.descendants((node,pos)=>{
          if(node.type.name!=='table')return;
          const dom=tableDOM(editor,pos),count=pinnedHeaderCount(node);
          if(!dom||!count)return;
          const rows=Array.from(dom.tBodies[0]?.rows??[]).filter(row=>!row.hasAttribute('data-page-layout-widget'));
          let top=0;
          node.forEach((row,offset,index)=>{
            if(index>=count||!rows[index])return;
            const start=pos+1+offset;
            const style='--table-sticky-top:'+top+'px';
            keys.push(start+':'+row.nodeSize+':'+top);
            decorations.push(Decoration.node(start,start+row.nodeSize,{'data-pinned-preview':'true',style}));
            top+=rows[index]!.offsetHeight;
          });
        });
      }
      const next=keys.join('|');
      if(signature===next)return;
      signature=next;
      view.dispatch(view.state.tr.setMeta(key,DecorationSet.create(view.state.doc,decorations)).setMeta('addToHistory',false));
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(refresh);}
    editor.on('transaction',schedule);
    const resize=new ResizeObserver(schedule);resize.observe(root);
    schedule();
    return()=>{cancelAnimationFrame(frame);resize.disconnect();mode.disconnect();editor.off('transaction',schedule);if(!editor.isDestroyed)editor.unregisterPlugin(key);};
  },[editor]);
}
