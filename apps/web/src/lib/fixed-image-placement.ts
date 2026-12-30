import {useLayoutEffect} from 'react';
import type {Editor} from '@tiptap/react';
import {fixedImageBox,readFixedImageAnchor,imageBlockStyle} from '@converge/shared';
type Frame={top:number; width:number;height:number;left:number;right:number; paddingTop:number;paddingBottom:number};

/** Position actual editable NodeViews, not a second CRDT copy. The offset
 * parent may be the text block; compensate its moving rectangle against the
 * physical sheet. Geometry is measured in CSS pixels before zoom. */
export function useFixedImagePlacement(editor:Editor|null,frames:Frame[],zoom:number,paged:boolean){
  useLayoutEffect(()=>{
    if(!editor||editor.isDestroyed)return;
    const view=editor.view,paper=view.dom.closest<HTMLElement>('.document-paper');
    if(!paper)return;
    let pending=0;
    function place(){
      pending=0;
      if(editor!.isDestroyed||!paper)return;
      const sheets=Array.from(paper.querySelectorAll<HTMLElement>('.document-sheet'));
      view.state.doc.descendants((node,pos)=>{
        if(node.type.name!=='inlineImage'||node.attrs.imageLayout!=='fixed')return;
        const img=view.nodeDOM(pos);
        if(!(img instanceof HTMLImageElement))return;
        if(!paged){
          img.style.cssText=imageBlockStyle(node.attrs);
          delete img.dataset.fixedActualPage;delete img.dataset.fixedClamped;
          return;
        }
        if(!frames.length||!sheets.length)return;
        const [requested]=readFixedImageAnchor(node.attrs),index=Math.min(requested-1,frames.length-1,sheets.length-1);
        const sheet=sheets[index]!,frame=frames[index]!,target=sheet.getBoundingClientRect();
        const parent=img.offsetParent as HTMLElement|null;
        if(!parent||!target.width)return;
        const scale=target.width/frame.width;
        if(!Number.isFinite(scale)||scale<=0)return;
        const parentRect=parent.getBoundingClientRect();
        const box=fixedImageBox(node.attrs,frame,img.naturalWidth,img.naturalHeight);
        const styles={
          left:(target.left-parentRect.left)/scale-parent.clientLeft+parent.scrollLeft+box.x+'px',
          top:(target.top-parentRect.top)/scale-parent.clientTop+parent.scrollTop+box.y+'px',
          width:box.width+'px',height:box.height+'px',margin:'0px',maxWidth:'none',maxHeight:'none',transform:'none',
        };
        for(const [name,value] of Object.entries(styles))if(img.style[name as keyof CSSStyleDeclaration]!==value)img.style.setProperty(name.replace(/[A-Z]/g,x=>'-'+x.toLowerCase()),value);
        img.dataset.fixedActualPage=String(index+1);
        img.dataset.fixedClamped=String(box.clamped||index+1!==requested);
        if(index+1!==requested)img.title='Trang cố định không còn; đang hiển thị trên trang cuối. Tọa độ gốc vẫn được giữ.';
      });
    }
    function schedule(){if(!pending)pending=requestAnimationFrame(place);}
    editor.on('transaction',schedule);
    view.dom.addEventListener('load',schedule,true);
    view.dom.addEventListener('converge-tab-layout',schedule);
    window.addEventListener('resize',schedule);
    const observer=new ResizeObserver(schedule);observer.observe(view.dom);observer.observe(paper);
    schedule();
    return()=>{cancelAnimationFrame(pending);editor.off('transaction',schedule);view.dom.removeEventListener('load',schedule,true);view.dom.removeEventListener('converge-tab-layout',schedule);window.removeEventListener('resize',schedule);observer.disconnect();};
  },[editor,frames,zoom,paged]);
}
