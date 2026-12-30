import {makeEditorExtensions,assetReference,isSafeEmbeddedImage,imageBlockStyle,imageEditData,imageEditChanged,readImageEdit,writeImageEdit,readImageLayout,imageMargins,isInlineImageLayout,readFixedImageAnchor} from '@converge/shared';
import {Node as TiptapNode} from '@tiptap/core';
import type {NodeViewConstructor} from '@tiptap/pm/view';
import {NodeSelection} from '@tiptap/pm/state';
import {readAssetBlob} from './asset-cache';
import {readStagedAsset} from './asset-outbox-store';
import {loadImageBytes} from './asset-client';
import {renderImageBlob} from './image-render';

export function makeAssetEditorExtensions(userId:string,documentId:string,history=false){
  const render=createAssetNodeView(userId,documentId);
  return makeEditorExtensions({history}).map(extension=>['embeddedImage','inlineImage'].includes(extension.name)
    ?(extension as TiptapNode).extend({addNodeView(){return ({node,editor,getPos,decorations,innerDecorations})=>render(node,editor.view,getPos,decorations,innerDecorations);}})
    :extension);
}

/** Only presentation changes here; no bytes, object URLs or cache state enter Yjs. */
export function createAssetNodeView(userId:string,documentId:string):NodeViewConstructor{
  return (node,view,getPos)=>{
    const dom=view.dom.ownerDocument.createElement('img');
    dom.draggable=true;
    dom.contentEditable='false';
    dom.addEventListener('mousedown',event=>{
      if(current.attrs.imageLayout!=='fixed'||event.button!==0||!view.editable)return;
      const pos=getPos();if(pos===undefined)return;
      event.preventDefault();view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc,pos)));view.focus();
    });
    const captioned=!!readImageLayout(node.attrs).caption;
    const wrapper=captioned?view.dom.ownerDocument.createElement('figure'):null;
    const caption=captioned?view.dom.ownerDocument.createElement('figcaption'):null;
    if(wrapper&&caption){wrapper.className='asset-captioned-image';wrapper.contentEditable='false';wrapper.draggable=true;wrapper.append(dom,caption);}
    const root=wrapper??dom;
    let current=node, source='', objectUrl='', run=0, controller:AbortController|undefined;
    let selected=false,dragging=false,cleanupDrag:(()=>void)|undefined;
    const handle=view.dom.ownerDocument.createElement('button');
    handle.type='button';handle.className='asset-resize-handle';handle.setAttribute('aria-label','Kéo thay đổi kích thước ảnh');
    handle.title='Kéo để thay đổi kích thước ảnh';handle.hidden=true;
    view.dom.ownerDocument.body.append(handle);
    function place(){
      if(dragging)return;
      const r=dom.getBoundingClientRect();
      handle.hidden=!selected||!view.editable||!dom.isConnected||!r.width||!r.height||r.bottom<0||r.top>innerHeight||r.right<0||r.left>innerWidth;
      if(!handle.hidden){handle.style.left=(r.right-7)+'px';handle.style.top=(r.bottom-7)+'px';}
    }
    const resizeObserver=new ResizeObserver(place);resizeObserver.observe(dom);
    window.addEventListener('scroll',place,true);window.addEventListener('resize',place);
    handle.addEventListener('pointerdown',event=>{
      const pos=getPos();if(pos===undefined||!view.editable||event.button!==0)return;
      event.preventDefault();event.stopPropagation();
      const initial=current,rect=dom.getBoundingClientRect(),startX=event.clientX,startY=event.clientY;
      const width=Number(initial.attrs.width??100),available=rect.width*100/width;
      if(available<=0)return;
      const edit=readImageEdit(initial.attrs),scale=rect.height/Math.max(1,dom.offsetHeight);
      let nextWidth=width,nextHeight=edit.heightPx;
      dragging=true;handle.setPointerCapture(event.pointerId);
      const move=(e:PointerEvent)=>{
        nextWidth=Math.max(10,Math.min(100,Math.round(width+(e.clientX-startX)*100/available)));
        if(!edit.lockRatio)nextHeight=Math.max(10,Math.min(2000,Math.round((rect.height+e.clientY-startY)/scale)));
        handle.style.left=(rect.left+available*nextWidth/100-7)+'px';
        handle.style.top=(edit.lockRatio?rect.top+rect.height*nextWidth/width:rect.top+(nextHeight??dom.offsetHeight)*scale)-7+'px';
      };
      const finish=(commit:boolean)=>{
        cleanupDrag?.();dragging=false;
        const at=getPos();
        if(commit&&at!==undefined&&view.editable&&view.state.doc.nodeAt(at)?.eq(initial)){
          const tr=view.state.tr.setNodeMarkup(at,undefined,{...initial.attrs,...writeImageEdit({...edit,heightPx:nextHeight}),width:nextWidth});
          tr.setSelection(NodeSelection.create(tr.doc,at));view.dispatch(tr);view.focus();
        }
        place();
      };
      const up=()=>finish(true),cancel=()=>finish(false);
      cleanupDrag=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);handle.removeEventListener('pointercancel',cancel);cleanupDrag=undefined;};
      handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);handle.addEventListener('pointercancel',cancel);
    });
    handle.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight'].includes(event.key)||!view.editable)return;
      const pos=getPos();if(pos===undefined)return;event.preventDefault();
      const width=Math.max(10,Math.min(100,Number(current.attrs.width??100)+(event.key==='ArrowRight'?5:-5)));
      view.dispatch(view.state.tr.setNodeMarkup(pos,undefined,{...current.attrs,width}));
    });
    const clear=()=>{if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl='';}dom.removeAttribute('src');};
    function display(force=false){
      const a=current.attrs, ref=assetReference(a);
      const width=Number(a.width)>=10&&Number(a.width)<=100?Number(a.width):100;
      dom.alt=dom.dataset.assetState==='missing'?'Ảnh không khả dụng — '+String(a.alt??''):typeof a.alt==='string'?a.alt:'';
      dom.dataset.width=String(width);
      dom.dataset.alignment=a.alignment;
      dom.style.cssText=imageBlockStyle(a);
      const layout=readImageLayout(a);
      dom.dataset.caption=layout.caption;
      dom.dataset.imageMargin=String(layout.margin);
      dom.dataset.imageLayout=layout.layout;
      if(layout.layout==='fixed')dom.dataset.imageFixed=JSON.stringify(readFixedImageAnchor(a));else {delete dom.dataset.imageFixed;delete dom.dataset.fixedActualPage;delete dom.dataset.fixedClamped;}
      dom.dataset.imageMargins=JSON.stringify(imageMargins(a));
      if(!isInlineImageLayout(layout.layout))root.style.marginBlock=layout.margin+'px';
      if(wrapper&&caption){
        dom.style.marginBlock='0';
        caption.textContent=layout.caption;
        caption.style.textAlign=['left','right'].includes(a.alignment)?a.alignment:'center';
        caption.style.width=width+'%';
        caption.style.marginLeft=a.alignment==='left'?'0':'auto';
        caption.style.marginRight=a.alignment==='right'?'0':'auto';
      }
      dom.dataset.lockRatio=String(readImageEdit(a).lockRatio);
      queueMicrotask(place);
      dom.dataset.imageEdit=JSON.stringify(imageEditData(a));
      const edit=readImageEdit(a),pixelEdit={...edit,heightPx:null,lockRatio:true};
      const next=(ref?ref.assetDocumentId+':'+ref.assetId+':'+String(a.assetPending===true):String(a.src??''))+JSON.stringify(pixelEdit);
      if(!force&&next===source)return;
      source=next;controller?.abort();const generation=++run;clear();
      delete dom.dataset.assetCache;delete dom.dataset.assetState;delete dom.dataset.assetPending;dom.removeAttribute('title');dom.alt=typeof a.alt==='string'?a.alt:'';
      if(!ref){
        delete dom.dataset.assetId;delete dom.dataset.assetDocumentId;
        if(isSafeEmbeddedImage(a.src)){
          if(!imageEditChanged(edit))dom.src=a.src;
          else void loadImageBytes(a).then(blob=>renderImageBlob(blob,a)).then(blob=>{if(generation===run){objectUrl=URL.createObjectURL(blob);dom.src=objectUrl;}}).catch(()=>{if(generation===run)dom.dataset.assetState='missing';});
        }
        return;
      }
      dom.dataset.assetId=ref.assetId;dom.dataset.assetDocumentId=ref.assetDocumentId;
      if(ref.assetDocumentId!==documentId){dom.dataset.assetState='missing';dom.title='Ảnh thuộc tài liệu khác.';return;}
      dom.dataset.assetState='loading';
      controller=new AbortController();
      if(a.assetPending===true){
        dom.dataset.assetPending='true';
        void readStagedAsset(userId,ref).then(blob=>renderImageBlob(blob,a)).then(blob=>{
          if(generation!==run)return;
          objectUrl=URL.createObjectURL(blob);dom.src=objectUrl;dom.dataset.assetState='pending';dom.dataset.assetCache='ready';dom.title='Ảnh đã lưu trên thiết bị, chờ tải lên máy chủ.';
        }).catch(error=>{if(generation===run){dom.dataset.assetState='missing';dom.title=String(error);dom.alt='Ảnh chờ đồng bộ không khả dụng — '+String(a.alt??'');}});
        return;
      }
      void readAssetBlob(ref,userId,controller.signal).then(async result=>({...result,blob:await renderImageBlob(result.blob,a)})).then(result=>{
        if(generation!==run)return;
        objectUrl=URL.createObjectURL(result.blob);dom.src=objectUrl;
        dom.dataset.assetState=result.offline?'offline':'ready';
        dom.dataset.assetCache=result.cached?'ready':'unavailable';
      }).catch(error=>{
        if(generation!==run)return;
        dom.dataset.assetState='missing';
        dom.title=error instanceof Error?error.message:'Không đọc được ảnh.';
        dom.alt='Ảnh không khả dụng — '+String(current.attrs.alt??'');
      });
    }
    const refresh=()=>{if(assetReference(current.attrs))display(true);};
    window.addEventListener('online',refresh);
    window.addEventListener('offline',refresh);
    window.addEventListener('converge:asset-refresh',refresh);
    display();
    return {dom:root,update(next){if(next.type!==current.type||!!readImageLayout(next.attrs).caption!==captioned)return false;current=next;display();return true;},
      selectNode(){selected=true;dom.classList.add('ProseMirror-selectednode');place();},deselectNode(){selected=false;dom.classList.remove('ProseMirror-selectednode');place();},
      ignoreMutation(mutation){return mutation.type!=='selection';},
      destroy(){++run;controller?.abort();cleanupDrag?.();resizeObserver.disconnect();handle.remove();window.removeEventListener('scroll',place,true);window.removeEventListener('resize',place);clear();window.removeEventListener('online',refresh);window.removeEventListener('offline',refresh);window.removeEventListener('converge:asset-refresh',refresh);}
    };
  };
}
