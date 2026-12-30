'use client';
import { useLayoutEffect, useRef } from 'react';
import type { Editor } from '@tiptap/react';
import type { FootnoteLine } from '@/lib/footnote-layout';
import { renderFootnoteArea } from '@/lib/footnote-layout';

export function FootnoteLayer({editor, frames, pages}:{
  editor:Editor|null;
  frames:{top:number;height:number;width:number;paddingBottom:number;left:number;right:number}[];
  pages:{notes:FootnoteLine[];noteHeight:number}[];
}) {
  const host=useRef<HTMLDivElement>(null);
  const doc=editor?.state.doc;
  useLayoutEffect(()=>{
    const root=host.current;
    if(!root||!editor||editor.isDestroyed)return;
    root.replaceChildren();
    for(const [index,page] of pages.entries()) {
      const frame=frames[index];if(!frame||!page.notes.length)continue;
      const area=renderFootnoteArea(editor,page.notes,true);
      area.dataset.footnotePage=String(index+1);
      const width=frame.width-frame.left-frame.right;
      Object.assign(area.style,{position:'absolute',width:width+'px',left:'calc(50% + '+((frame.left-frame.right)/2)+'px)',
        transform:'translateX(-50%)',top:(frame.top+frame.height-frame.paddingBottom-page.noteHeight)+'px',height:page.noteHeight+'px'});
      root.append(area);
    }
    root.closest('.document-paper')?.dispatchEvent(new Event('converge-footnote-layout'));
    return ()=>{root.replaceChildren();};
  },[editor,doc,frames,pages]);
  return <div className="footnote-page-layer" ref={host}/>;
}
