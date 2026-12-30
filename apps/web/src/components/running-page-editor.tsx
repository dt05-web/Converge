"use client";
import { useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { decodeRunningDesign, encodeRunningDesign, runningPlain, type RunningDesign, runningDesignKey, resolveRunningPage, validateContent, type PageLayout, type RunningPageText } from '@converge/shared';
import { RunningInlineEditor } from './running-inline-editor';
import { sectionLayouts } from '@/lib/section-geometry';

type Frame = {top:number;height:number;width:number;paddingTop:number;paddingBottom:number;left:number;right:number};
type Page = {running:RunningPageText;number:number;first:boolean;section:number};
type Region = 'header'|'footer';
type TextField = Region|'firstHeader'|'firstFooter'|'evenHeader'|'evenFooter';
type Editing = {physical:number;region:Region;field:TextField;doc:PMNode;marker:number|null;base:PageLayout;original:string;originalDesign:string;initial:RunningDesign;section:number};

export function RunningPageEditor({editor,layout,frames,pages,writable,onLayout,onError}:{
  editor:Editor|null;layout:PageLayout;frames:Frame[];pages:Page[];writable:boolean;
  onLayout:(next:PageLayout,base:PageLayout)=>boolean;onError:(message:string)=>void;
}) {
  const [editing,setEditing]=useState<Editing|null>(null);
  if(!writable||!editor||editor.isDestroyed)return null;

  function start(index:number,region:Region){
    if(!editor?.isEditable || editor.isDestroyed)return;
    const page=pages[index];
    if(!page)return;
    const sections=sectionLayouts(editor.state.doc,layout);
    if(!sections[page.section])return;
    const display=resolveRunningPage(page.running,index+1,page.number,page.first,pages.length);
    const field:TextField=display.variant==='first'?(region==='header'?'firstHeader':'firstFooter'):display.variant==='even'?(region==='header'?'evenHeader':'evenFooter'):region;
    const effective=sections[page.section]!.layout[field];
    // Refuse an activation made on stale layout geometry.
    if(effective!==display[region]){onError('Bố cục vừa thay đổi. Hãy chọn lại đầu hoặc chân trang.');return;}
    let owner=page.section;
    while(owner>0&&editor.state.doc.nodeAt(sections[owner]!.marker!)?.attrs[field]==null)owner--;
    const originalDesign=sections[page.section]!.layout[runningDesignKey(field)];
    const initial=decodeRunningDesign(originalDesign,effective)??{runs:effective.split('\n').flatMap((text,i)=>i?[{text:'\n'},{text}]:[{text}])};
    setEditing({physical:index,region,field,doc:editor.state.doc,marker:sections[owner]!.marker,base:layout,original:effective,originalDesign,initial,section:page.section});
  }

  function finish(design:RunningDesign){
    if(!editing)return;
    const current=editing;
    setEditing(null);
    const draft=runningPlain(design);
    const rich=design.logo||design.align||design.paragraphAligns||design.runs.some(r=>r.text==='\n'||Object.keys(r).some(k=>k!=='text'))?encodeRunningDesign(design):'';
    if(draft===current.original&&rich===current.originalDesign)return;
    if(!editor?.isEditable || editor.isDestroyed || !writable)return;
    try {
      if(current.marker===null) {
        if(!onLayout({...current.base,[current.field]:draft,[runningDesignKey(current.field)]:rich},current.base))throw Error('Đầu hoặc chân trang vừa đổi. Hãy mở lại để tránh ghi đè.');
      }else{
        if(editor.state.doc!==current.doc)throw Error('Phần tài liệu vừa thay đổi. Hãy mở lại để tránh ghi đè.');
        const node=editor.state.doc.nodeAt(current.marker);
        if(node?.type.name!=='sectionBreak')throw Error('Không tìm thấy phần tài liệu.');
        const tr=editor.state.tr.setNodeMarkup(current.marker,undefined,{...node.attrs,[current.field]:draft,[runningDesignKey(current.field)]:rich});
        validateContent(tr.doc.toJSON());editor.view.dispatch(tr);
      }
    }catch(error){onError(error instanceof Error?error.message:'Không lưu được đầu/chân trang.');}
  }

  return <div className="running-edit-layer">
    {frames.map((frame,index)=>(['header','footer'] as const).map(region=>{
      if(!pages[index])return null;
      const active=editing?.physical===index&&editing.region===region;
      const height=region==='header'?frame.paddingTop:frame.paddingBottom;
      const top=region==='header'?frame.top:frame.top+frame.height-height;
      const label=region==='header'?'Đầu trang':'Chân trang';
      return <div key={index+region} className={'running-edit-hit'+(active?' running-edit-active':'')}
        style={{top,height,width:Math.max(20,frame.width-frame.left-frame.right),marginLeft:(frame.left-frame.right)/2}}
        role={active?undefined:'button'} tabIndex={active?-1:0} aria-label={label+' — trang '+(index+1)}
        onDoubleClick={()=>{if(!active)start(index,region);}} onKeyDown={e=>{if(!active&&(e.key==='Enter'||e.key===' ')){e.preventDefault();start(index,region);}}}>
        {active&&<><label className="running-edit-caption">{label} · Phần {editing.section+1}</label>
          <RunningInlineEditor key={editing.physical+editing.region} label={label} initial={editing.initial} onSave={finish} onCancel={()=>setEditing(null)}/>
        </>}
      </div>;
    }))}
  </div>;
}
