import { Extension, Node } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

export type TabStop = { position: number; align: 'left' | 'center' | 'right' };
export function validTabStops(value: unknown): value is TabStop[] {
  if(!Array.isArray(value)||value.length>32)return false;
  let previous=-1;
  for(const stop of value) {
    if(!stop||typeof stop!=='object'||Object.keys(stop).length!==2||typeof stop.position!=='number'||!Number.isFinite(stop.position)||stop.position<=previous||stop.position<1||stop.position>2000||!['left','center','right'].includes(stop.align))return false;
    previous=stop.position;
  }
  return true;
}
export function parseTabStops(value:string|null):TabStop[]|null {
  try {const parsed=JSON.parse(value??'null');return validTabStops(parsed)?parsed:null;}catch{return null;}
}
export function nextTabWidth(stops:TabStop[],current:number,following:number,limit:number) {
  if(![current,following,limit].every(Number.isFinite))return 0;
  const available=Math.max(0,limit-current);
  for(const stop of stops) {
    const adjustment=stop.align==='center'?following/2:stop.align==='right'?following:0;
    const target=stop.position-adjustment;
    if(target-current>=1 && stop.position<=limit && target+following<=limit+.5)return target-current;
  }
  // Default half-inch positions when custom targets are exhausted or would overlap.
  return Math.max(0,Math.min(available,(Math.floor(current/48)+1)*48-current));
}

export const DocumentTab = Node.create({
  name:'documentTab',inline:true,group:'inline',atom:true,selectable:false,
  parseHTML:()=>[{tag:'span[data-document-tab="true"]'}],
  renderHTML:()=>['span',{'data-document-tab':'true',class:'document-tab'},'\t'],
  renderText:()=> '\t',
  addNodeView() {
    return ()=>{
      const dom=document.createElement('span');
      dom.dataset.documentTab='true';dom.className='document-tab';dom.contentEditable='false';
      dom.setAttribute('aria-label','Tab');dom.textContent='\t';
      return {dom,ignoreMutation:()=>true};
    };
  },
});

/** Formatting is stored in shared paragraph attributes. The visible width of a
 * tab is derived from the DOM and never enters the CRDT or the undo stack. */
export const TabStops = Extension.create({
  name:'documentTabStops',priority:50,
  addGlobalAttributes() {
    return [{types:['paragraph','heading'],attributes:{tabStops:{
      default:null,
      parseHTML:element=>parseTabStops(element.getAttribute('data-tab-stops')),
      renderHTML:attrs=>validTabStops(attrs.tabStops)&&attrs.tabStops.length?{'data-tab-stops':JSON.stringify(attrs.tabStops)}:{},
    }}}];
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      props:{handleKeyDown(view,event){
        if(event.key!=='Tab'||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.isComposing||!view.editable)return false;
        const {$from}=view.state.selection;
        if(!$from.parent.isTextblock||!['paragraph','heading'].includes($from.parent.type.name))return false;
        for(let depth=1;depth<$from.depth;depth++)if(['listItem','taskItem','tableCell','tableHeader','footnote'].includes($from.node(depth).type.name))return false;
        if(!validTabStops($from.parent.attrs.tabStops)||!$from.parent.attrs.tabStops.length)return false;
        const type=view.state.schema.nodes.documentTab;
        if(!type)return false;
        event.preventDefault();view.dispatch(view.state.tr.replaceSelectionWith(type.create(),false).scrollIntoView());return true;
      }},
      view(view){
        let frame=0;
        let signature='';
        let destroyed=false;
        const schedule=()=>{if(!destroyed&&!frame)frame=requestAnimationFrame(measure);};
        function measure(){
          frame=0;if(destroyed||view.composing)return;
          const tabs=Array.from(view.dom.querySelectorAll<HTMLElement>('span[data-document-tab="true"]'));
          const groups=new Map<HTMLElement,HTMLElement[]>();
          for(const tab of tabs) {
            if(tab.closest('[data-page-layout-widget]'))continue;
            const p=tab.closest<HTMLElement>('p,h1,h2,h3,h4,h5,h6');
            if(!p)continue;
            groups.set(p,[...(groups.get(p)??[]),tab]);
          }
          const widths:number[]=[];
          for(const [p,items] of groups) {
            const ratio=p.offsetWidth?p.getBoundingClientRect().width/p.offsetWidth:1;
            if(!(ratio>0))continue;
            const style=getComputedStyle(p),indent=parseFloat(style.marginLeft)||0;
            const stops=parseTabStops(p.getAttribute('data-tab-stops'))??[];
            const rect=p.getBoundingClientRect(),start=rect.left-indent*ratio;
            const limit=(rect.right-start)/ratio;
            // Reset once and measure sequentially, so later tabs see the widths
            // of earlier ones. No writes to the logical document are made.
            for(const tab of items)tab.style.width='0px';
            for(let index=0;index<items.length;index++){
              const tab=items[index]!,next=items[index+1];
              const range=document.createRange();
              range.setStartAfter(tab);
              if(next)range.setEndBefore(next);else range.setEnd(p,p.childNodes.length);
              const clone=range.cloneContents();
              const walker=document.createTreeWalker(clone,NodeFilter.SHOW_ELEMENT);
              let br:globalThis.Node|null=null;
              while(walker.nextNode())if((walker.currentNode as Element).tagName==='BR'){br=walker.currentNode;break;}
              if(br){const tail=document.createRange();tail.setStartBefore(br);tail.setEnd(clone,clone.childNodes.length);tail.deleteContents();}
              clone.querySelectorAll('[data-page-layout-widget], .collaboration-carets__caret, .ProseMirror-gapcursor').forEach(node=>node.remove());
              const sample=document.createElement('span');
              sample.style.cssText='position:fixed;visibility:hidden;pointer-events:none;white-space:pre;width:max-content;display:inline-block;left:-100000px;top:0;';
              // Computed font shorthand may be empty (mixed longhand values).
              // Use the actual paragraph font and spacing when measuring a tab field.
              for(const property of ['font-family','font-size','font-weight','font-style','font-stretch','font-variant','font-kerning','font-feature-settings','font-variation-settings','letter-spacing','word-spacing','text-transform']) sample.style.setProperty(property,style.getPropertyValue(property));
              sample.append(clone);document.body.append(sample);
              const following=sample.getBoundingClientRect().width;sample.remove();
              const current=(tab.getBoundingClientRect().left-start)/ratio;
              const width=Math.round(nextTabWidth(stops,current,following,limit)*100)/100;
              tab.style.width=width+'px';widths.push(width);
            }
          }
          const next=JSON.stringify(widths);
          if(next!==signature){signature=next;view.dom.dispatchEvent(new CustomEvent('converge-tab-layout'));}
        }
        const observer=new ResizeObserver(schedule);observer.observe(view.dom);
        window.addEventListener('resize',schedule);document.fonts.addEventListener('loadingdone',schedule);
        view.dom.addEventListener('compositionend',schedule);
        schedule();
        return {update:(_view:EditorView)=>schedule(),destroy(){destroyed=true;cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',schedule);document.fonts.removeEventListener('loadingdone',schedule);view.dom.removeEventListener('compositionend',schedule);}};
      },
    })];
  },
});
