import type { Editor } from '@tiptap/react';
import type * as Y from 'yjs';
import { useEffect, useRef } from 'react';
import { DOMSerializer, Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { decodePdfWatermark, watermarkSize, type PdfWatermark, equationHTML, listFootnotes, RUNNING_TEXT_FIELDS, runningDesignKey, decodeRunningDesign, fixedImageBox, readFixedImageAnchor,experimentalExportSnapshot,validateContent,editorSchema } from '@converge/shared';
import { readPrintProjection } from './editor-pagination';
import { projectedRunningPageCSS } from './page-settings';
import { renderFootnoteArea } from './footnote-layout';

function projectedReferencePages(editor:Editor,watermark:PdfWatermark|null): {pages:HTMLElement[];css:string} | undefined {
  const projection=readPrintProjection(editor);
  if(!projection)return;
  const {doc,plan,frames,headingPages,printNames,named}=projection;
  // The editable preview may grow to accommodate an indivisible row group
  // or object. PDF must still use the physical paper dimensions. Reserve
  // the note area unscaled and fit only the print-copy body on that sheet.
  const notes=listFootnotes(doc);
  const fixedImages:{node:PMNode;image:HTMLImageElement;page:number}[]=[];
  doc.descendants((node,pos)=>{
    if(node.type.name!=='inlineImage'||node.attrs.imageLayout!=='fixed')return;
    const image=editor.view.nodeDOM(pos);
    if(image instanceof HTMLImageElement)fixedImages.push({node,image,page:Math.min(readFixedImageAnchor(node.attrs)[0],frames.length)});
  });
  const hasToc=Array.from({length:doc.childCount},(_,i)=>doc.child(i)).some(node=>node.type.name==='documentToc');
  const continuous=Array.from({length:doc.childCount},(_,i)=>doc.child(i)).some(node=>node.type.name==='sectionBreak'&&node.attrs.kind==='continuous');
  const specialRunning=plan.pages.some(page=>page.section>0&&(continuous||page.first&&(page.running.differentFirst||page.running.numberFirst===false))||RUNNING_TEXT_FIELDS.some(field=>{const d=decodeRunningDesign(page.running[runningDesignKey(field)],page.running[field]);return d?.paragraphAligns||d?.runs.some(r=>r.field&&Object.keys(r).some(k=>k!=='text'&&k!=='field'));}));
  if(!notes.length&&!hasToc&&!specialRunning&&!fixedImages.length&&!watermark)return;
  // Reconstruct table fragments for reference pages as well as running pages.
  const projectTables=notes.length>0||hasToc||specialRunning||fixedImages.length>0||!!watermark;
  const owner=editor.view.dom.ownerDocument;
  const serializer=DOMSerializer.fromSchema(editor.state.schema);
  const noteMap=new Map(notes.map(note=>[note.id,note]));
  const result:HTMLElement[]=[];
  const rules:string[]=[];
  const printedNotes=new Set<string>();
  let supported=true;
  for(const [index,page] of plan.pages.entries()) {
    const from=index===0?0:plan.breaks[index-1]!.pos;
    const to=plan.breaks[index]?.pos??doc.content.size;
    const preview=frames[index]!,physical=plan.breaks[index]?.before??plan.metrics;
    if(!physical)return;
    const oversized=preview.height>physical.height+1;
    const frame=oversized?{...preview,height:physical.height}:preview;
    const bodyHeight=preview.height-preview.paddingTop-preview.paddingBottom-page.noteHeight;
    const available=frame.height-frame.paddingTop-frame.paddingBottom-page.noteHeight-8;
    if(oversized&&(!notes.length||available<=0||bodyHeight<=0)){supported=false;break;}
    const fit=oversized?Math.min(1,available/bodyHeight):1;
    const sheet=owner.createElement('section');
    sheet.className='reference-print-page';sheet.dataset.printPage=String(index+1);
    sheet.style.height=Math.max(1,frame.height-frame.paddingTop-frame.paddingBottom-1)+'px';
    sheet.style.width=Math.max(1,frame.width-frame.left-frame.right-1)+'px';
    sheet.style.setProperty('--page-content-height',Math.max(1,frame.height-frame.paddingTop-frame.paddingBottom-page.noteHeight)+'px');
    if(specialRunning||fixedImages.length){const name='converge_running_sheet_'+index;sheet.style.setProperty('page',name);sheet.style.setProperty('--running-print-page',name);sheet.dataset.runningPrintPage='true';rules.push(projectedRunningPageCSS(name,frame,page,index,plan.pages.length,projection.color));}
    else if(named)sheet.style.setProperty('page',printNames[page.section]??printNames[0]!);
    const body=owner.createElement('div');body.className='document-prose reference-print-body';
    if(fit<1){
      sheet.dataset.printOversizeFit='true';
      body.dataset.printFitScale=String(fit);
      body.style.setProperty('width',Math.max(1,frame.width-frame.left-frame.right-1)+'px','important');
      body.style.setProperty('zoom',String(fit));
      body.style.setProperty('flex','none','important');
      body.style.setProperty('height','auto','important');
      body.style.setProperty('transform-origin','top left');
    }
    doc.forEach((node,pos)=>{
      const end=pos+node.nodeSize;
      const partialTable=projectTables&&node.type.name==='table'&&(plan.breaks[index-1]?.insideRow&&from>pos&&from<end||plan.breaks[index]?.insideRow&&to>pos&&to<end);
      if(from===to&&JSON.stringify(plan.breaks[index-1]?.cellCuts)===JSON.stringify(plan.breaks[index]?.cellCuts))return;
      if(!partialTable&&(from>=end||to<=pos||from===to)||['pageBreak','sectionBreak'].includes(node.type.name))return;
      let element:globalThis.Node;
      if(!partialTable&&from<=pos&&to>=end) {
        const original=editor.view.nodeDOM(pos);
        element=original instanceof HTMLElement?original.cloneNode(true):serializer.serializeNode(node,{document:owner});
      } else if(node.type.name==='table'&&projectTables) {
        // Row-boundary fragments preserve the original column widths and the
        // header repetition from the pagination planner. Cell-specific cuts
        // still take the native path rather than omitting cell content.
        const original=editor.view.nodeDOM(pos);
        if(!(original instanceof HTMLElement)){supported=false;return;}
        const clone=original.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('[data-page-layout-widget],.page-preview-table-row').forEach(n=>n.remove());
        const table=clone instanceof HTMLTableElement?clone:clone.querySelector('table');
        if(!table){supported=false;return;}
        const rows=Array.from(table.rows).filter(row=>row.closest('table')===table);
        const positions:number[]=[];node.forEach((_row,offset)=>positions.push(pos+1+offset));
        if(rows.length!==positions.length){supported=false;return;}
        const containingRow=(point:number)=>positions.findIndex((start,i)=>point>=start&&point<start+node.child(i).nodeSize);
        const before=plan.breaks[index-1],after=plan.breaks[index];
        const startInside=!!before?.insideRow&&from>pos&&from<end;
        const endInside=!!after?.insideRow&&to>pos&&to<end;
        const start=from<=pos?0:startInside?containingRow(from):positions.indexOf(from);
        const stop=to>=end?positions.length:endInside?containingRow(to)+1:positions.indexOf(to);
        if(start<0||stop<0||start>=stop){supported=false;return;}
        if(start>0||startInside){table.style.marginTop='0';clone.style.marginTop='0';}
        if(stop<rows.length||endInside){table.style.marginBottom='0';clone.style.marginBottom='0';}
        const repeated=start>0||startInside?new Set(before?.table?.headerPositions??[]):new Set<number>();
        function sliceCell(cell:PMNode,cellPos:number,lo:number,hi:number){
          const children:PMNode[]=[];
          if(lo<hi)cell.forEach((child,offset)=>{
            const childPos=cellPos+1+offset,childEnd=childPos+child.nodeSize;
            if(lo>=childEnd||hi<=childPos)return;
            if(lo<=childPos&&hi>=childEnd){children.push(child);return;}
            if(!child.isTextblock){supported=false;return;}
            const first=Math.max(0,lo-childPos-1),last=Math.min(child.content.size,hi-childPos-1);
            if(first<last)children.push(child.cut(first,last));
          });
          if(!children.length)children.push(editor.state.schema.nodes.paragraph!.create());
          return cell.copy(Fragment.fromArray(children));
        }
        for(let i=0;i<rows.length;i++){
          const keep=i>=start&&i<stop;
          if(!keep&&!repeated.has(positions[i]!)){rows[i]!.remove();continue;}
          const cutStart=keep&&startInside&&i===start,cutEnd=keep&&endInside&&i===stop-1;
          if(!cutStart&&!cutEnd)continue;
          const row=node.child(i),rowDOM=rows[i]!;
          if(rowDOM.cells.length!==row.childCount){supported=false;return;}
          rowDOM.style.height='auto';rowDOM.style.minHeight='0';
          row.forEach((cell,offset,j)=>{
            const cp=positions[i]!+1+offset,ce=cp+cell.nodeSize;
            const cut=(boundary:typeof before)=>{const anchors=boundary?.cellCuts?.length?boundary.cellCuts:boundary?[{pos:boundary.pos}]:[];return anchors.find(anchor=>anchor.pos>=cp+1&&anchor.pos<ce)?.pos;};
            const lo=cutStart?cut(before)??ce:cp+1;
            const hi=cutEnd?cut(after)??ce:ce;
            const fragment=sliceCell(cell,cp,lo,hi);
            const cellDOM=rowDOM.cells[j]!;
            cellDOM.replaceChildren(serializer.serializeFragment(fragment.content,{document:owner}));
            if(cutStart){cellDOM.style.paddingTop='0';const first=cellDOM.firstElementChild;if(first instanceof HTMLElement)first.style.marginTop='0';}
            if(cutEnd){cellDOM.style.paddingBottom='0';const last=cellDOM.lastElementChild;if(last instanceof HTMLElement)last.style.marginBottom='0';}
          });
        }
        element=clone;
      } else if(['bulletList','orderedList','taskList','blockquote'].includes(node.type.name)) {
        // Clip only the print copy. A continuation may start inside a long
        // item/quote paragraph at a measured text-line position.
        function sliceContainer(part:PMNode,at:number):HTMLElement|undefined {
          const stop=at+part.nodeSize;
          if(from>=stop||to<=at)return;
          if(from<=at&&to>=stop){
            const dom=editor.view.nodeDOM(at);
            return dom instanceof HTMLElement?dom.cloneNode(true) as HTMLElement:serializer.serializeNode(part,{document:owner}) as HTMLElement;
          }
          if(part.isTextblock){
            const lo=Math.max(0,from-at-1),hi=Math.min(part.content.size,to-at-1);
            if(hi<=lo)return;
            const el=serializer.serializeNode(part.cut(lo,hi),{document:owner}) as HTMLElement;
            if(lo>0){el.style.marginTop='0';el.style.textIndent='0';}
            if(hi<part.content.size)el.style.marginBottom='0';
            return el;
          }
          if(!['bulletList','orderedList','taskList','blockquote','listItem'].includes(part.type.name)){supported=false;return;}
          const original=editor.view.nodeDOM(at);
          if(!(original instanceof HTMLElement)){supported=false;return;}
          const clone=original.cloneNode(true) as HTMLElement;
          clone.querySelectorAll('[data-page-layout-widget]').forEach(el=>el.remove());
          const children=Array.from(clone.children);
          if(children.length!==part.childCount){supported=false;return;}
          let first=-1;
          part.forEach((child,offset,i)=>{
            const start=at+1+offset,fragment=sliceContainer(child,start);
            if(!fragment){children[i]!.remove();return;}
            if(first<0)first=i;
            children[i]!.replaceWith(fragment);
          });
          if(first<0)return;
          if(part.type.name==='orderedList'&&first>0){
            const start=Number(part.attrs.start??1)+first;
            clone.setAttribute('start',String(start));clone.style.setProperty('--converge-outline-start',String(start-1));
          }
          if(from>at){clone.style.marginTop='0';if(part.type.name==='listItem'){clone.dataset.printListContinuation='true';clone.style.listStyleType='none';}}
          if(to<stop)clone.style.marginBottom='0';
          return clone;
        }
        const slice=sliceContainer(node,pos);if(!slice)return;
        element=slice;
      } else if(node.isTextblock) {
        const start=Math.max(0,from-pos-1),stop=Math.min(node.content.size,to-pos-1);
        if(stop<=start)return;
        element=serializer.serializeNode(node.cut(start,stop),{document:owner});
      } else {supported=false;return;}
      if(element instanceof HTMLElement&&node.type.name==='heading'&&from<=pos+1)element.id='converge-print-heading-'+pos;
      if(element instanceof HTMLElement&&node.type.name==='documentToc') {
        element.querySelectorAll<HTMLElement>('li').forEach(li=>{
          const button=li.querySelector<HTMLElement>('[data-toc-heading-pos]');
          if(!button)return;
          const headingPos=Number(button.dataset.tocHeadingPos),number=headingPages.get(headingPos);
          const link=owner.createElement('a');link.className='toc-print-link';link.href='#converge-print-heading-'+headingPos;link.textContent=button.textContent;button.replaceWith(link);
          li.querySelectorAll('.toc-leader,.toc-page-number').forEach(item=>item.remove());
          if(node.attrs.tocStyle!=='links'&&number!==undefined){
            const leader=owner.createElement('span');leader.className='toc-leader';
            const label=owner.createElement('span');label.className='toc-page-number';label.textContent=String(number);
            li.append(leader,label);
          }
        });
      }
      body.append(element);
    });
    // DOMSerializer emits safe LaTeX attributes for split paragraphs and cells;
    // restore rendered math on the print-only projection, never mutate the CRDT.
    body.querySelectorAll<HTMLElement>('[data-latex]').forEach(el=>{
      if(!el.querySelector('.katex'))el.innerHTML=equationHTML(el.dataset.latex,el.tagName==='DIV');
    });
    body.querySelectorAll('[data-page-layout-widget],.collaboration-carets__caret,.ProseMirror-gapcursor,.document-toc-refresh').forEach(node=>node.remove());
    body.querySelectorAll<HTMLElement>('[data-bookmark-id]').forEach(anchor=>{anchor.id='converge-print-'+anchor.dataset.bookmarkId;});
    body.querySelectorAll<HTMLAnchorElement>('a[href^="#bm_"]').forEach(link=>{
      const href=link.getAttribute('href')!;
      link.href='#converge-print-'+href.slice(1);
    });
    body.querySelectorAll<HTMLElement>('[data-footnote-id]').forEach(anchor=>{
      const note=noteMap.get(anchor.dataset.footnoteId??'');
      if(!note)return;
      const ref=owner.createElement('a');ref.className='footnote-print-reference';if(!printedNotes.has(note.id)){ref.id='print-footnote-ref-'+note.id;printedNotes.add(note.id);}
      ref.href='#print-footnote-body-'+note.id;ref.textContent=String(note.number);anchor.replaceWith(ref);
    });
    // Remove in-flow anchors from all projected slices, then paint each
    // physical image once on its requested page, using the live raster URL.
    body.querySelectorAll('img[data-image-layout="fixed"]').forEach(img=>img.remove());
    if(watermark){
      const width=frame.width-frame.left-frame.right-1,height=frame.height-frame.paddingTop-frame.paddingBottom-1;
      const mark=printWatermark(owner,watermark,width,height);
      sheet.dataset.watermark='true';sheet.append(mark);
    }
    sheet.append(body);
    for(const {node,image} of fixedImages.filter(item=>item.page===index+1)){
      if(!image.naturalWidth||!image.naturalHeight){supported=false;continue;}
      const box=fixedImageBox(node.attrs,frame,image.naturalWidth,image.naturalHeight);
      const clone=image.cloneNode(true) as HTMLImageElement;
      clone.classList.remove('ProseMirror-selectednode');clone.classList.add('fixed-print-image');
      clone.style.cssText='position:absolute;display:block;left:'+(box.x-frame.left)+'px;top:'+(box.y-frame.paddingTop)+'px;width:'+box.width+'px;height:'+box.height+'px;margin:0;z-index:3';
      sheet.dataset.fixedImages='true';sheet.append(clone);
    }
    if(page.notes.length){sheet.dataset.printNotes='true';sheet.append(renderFootnoteArea(editor,page.notes,false,'print-'));}
    result.push(sheet);
  }
  return supported?{pages:result,css:rules.join('\n')}:undefined;
}

/** Count rendered lines without including ephemeral pagination or caret widgets. */
function shortParagraph(element: HTMLElement): boolean {
  const owner = element.ownerDocument;
  const walker = owner.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const parent = node instanceof HTMLElement ? node : node.parentElement;
      const excluded = parent?.closest('[data-page-layout-widget], .collaboration-carets__caret, [contenteditable="false"]');
      if (excluded && element.contains(excluded)) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.TEXT_NODE || node instanceof HTMLBRElement && !node.classList.contains('ProseMirror-trailingBreak')) return NodeFilter.FILTER_ACCEPT;
      return NodeFilter.FILTER_SKIP;
    },
  });
  const rects: DOMRect[] = [];
  const range = owner.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLBRElement) rects.push(node.getBoundingClientRect());
    else {
      range.selectNodeContents(node);
      rects.push(...Array.from(range.getClientRects()));
    }
  }
  rects.sort((a,b) => a.top-b.top);
  const lines: { top: number; bottom: number }[] = [];
  for (const rect of rects) {
    if (rect.height <= 0) continue;
    const last = lines.at(-1);
    if (last && rect.top < last.bottom - Math.min(rect.height,last.bottom-last.top)/2) last.bottom = Math.max(last.bottom,rect.bottom);
    else lines.push({top:rect.top,bottom:rect.bottom});
    if (lines.length > 3) return false;
  }
  return lines.length >= 2 && lines.length <= 3;
}

function printWatermark(owner:Document,design:PdfWatermark,width?:number,height?:number){
  const clip=owner.createElement('div');clip.className=width===undefined?'document-watermark-clip document-watermark-fallback':'document-watermark-clip';
  const mark=owner.createElement(design.kind==='image'?'img':'div');mark.className='document-watermark-print';mark.setAttribute('aria-hidden','true');
  if(mark instanceof HTMLImageElement){mark.src=design.src;mark.alt='';mark.style.objectFit='contain';}
  else mark.textContent=design.text;
  Object.assign(mark.style,{color:design.color,opacity:String(design.opacity/100),transform:'translate(-50%,-50%) rotate('+design.angle+'deg)'});
  if(width!==undefined&&height!==undefined){
    const ctx=owner.createElement('canvas').getContext('2d');if(ctx)ctx.font='700 64px "Be Vietnam Pro", Arial, sans-serif';
    const size=watermarkSize(design,width,height,ctx?.measureText(design.text).width??design.text.length*64);
    Object.assign(mark.style,{position:'absolute',left:'50%',top:'50%',maxWidth:'none',fontSize:size.fontSize+'px',...(design.kind==='image'?{width:size.width+'px',height:size.height+'px'}:{})});
  }else Object.assign(mark.style,{position:'absolute',width:design.kind==='image'?Math.min(70,design.scale*.7)+'%':'auto',maxHeight:design.kind==='image'?'60%':'none',fontSize:'clamp(12px,'+(design.scale/20)+'vw,48px)'});
  clip.append(mark);return clip;
}

/** The print DOM may regroup table headers without touching the editable table. */
export function usePrintableEditor(editor: Editor | null,allowed=true,watermark='',experimentalDoc?:Y.Doc) {
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = target.current;
    if (!editor || !host) return;
    let runningStyle:HTMLStyleElement|undefined;
    let printRoot:HTMLElement|undefined;
    const clear = () => {
      runningStyle?.remove();runningStyle=undefined;
      printRoot?.remove();printRoot=undefined;host.ownerDocument.body.removeAttribute('data-converge-printing');
      host.replaceChildren();
      host.closest<HTMLElement>('.document-paper')?.removeAttribute('data-print-projection');
    };
    function prepare() {
      if (!host || !editor || editor.isDestroyed) return;
      if(!allowed){clear();return;}
      runningStyle?.remove();runningStyle=undefined;
      printRoot?.remove();printRoot=undefined;host.ownerDocument.body.removeAttribute('data-converge-printing');
      const design=decodePdfWatermark(watermark);
      if(experimentalDoc){
        try{
          const content=experimentalExportSnapshot(experimentalDoc,validateContent(editor.getJSON()));
          if(content){
            // Do not use page offsets or DOM coordinates measured from the
            // physical order. Browser fragmentation handles this bounded
            // simple-document projection. More complex features fail closed.
            const snapshot=editorSchema.nodeFromJSON(content);
            const supported=new Set(['doc','paragraph','heading','text','hardBreak','table','tableRow','tableCell','tableHeader']);
            let unsupported=!!design;
            snapshot.descendants(node=>{if(!supported.has(node.type.name))unsupported=true;});
            if(unsupported)throw Error('In thử nghiệm thứ tự logic chỉ hỗ trợ đoạn văn, tiêu đề và bảng không chứa đối tượng phức tạp.');
            const prose=host.ownerDocument.createElement('div');
            prose.className='document-prose';prose.dataset.experimentalOrderPrint='true';
            prose.append(DOMSerializer.fromSchema(editorSchema).serializeFragment(snapshot.content,{document:host.ownerDocument}));
            host.replaceChildren(prose);
            host.closest<HTMLElement>('.document-paper')?.setAttribute('data-print-projection','true');
            return;
          }
        }catch(error){
          // A native browser print can also enter here without using the menu.
          // Never fall back to the physical document on a failed logical print.
          printRoot=host.ownerDocument.createElement('div');
          printRoot.className='document-print-projection converge-print-root';
          printRoot.textContent=error instanceof Error?error.message:'Không xác minh được thứ tự bảng.';
          printRoot.dataset.experimentalOrderBlocked='true';
          host.ownerDocument.body.append(printRoot);
          host.ownerDocument.body.dataset.convergePrinting='true';
          return;
        }
      }
      const projection=projectedReferencePages(editor,design);
      if(projection?.pages.length){
        if(projection.css){runningStyle=host.ownerDocument.createElement('style');runningStyle.media='print';runningStyle.textContent=projection.css;host.ownerDocument.body.append(runningStyle);}
        // Dedicated physical print root keeps responsive application widths and
        // hidden editor layers out of Chromium's shrink-to-fit computation.
        printRoot=host.ownerDocument.createElement('div');printRoot.className='document-print-projection converge-print-root';printRoot.append(...projection.pages);host.ownerDocument.body.append(printRoot);host.ownerDocument.body.dataset.convergePrinting='true';
        return;
      }
      const source = editor.view.dom;
      const prose = source.cloneNode(true) as HTMLElement;
      // If the exact physical projection is unsupported, keep the raster in
      // flow rather than silently clipping or duplicating an absolute image.
      prose.querySelectorAll<HTMLImageElement>('img[data-image-layout="fixed"]').forEach(img=>{
        img.style.position='static';img.style.left='auto';img.style.top='auto';img.style.transform='none';img.style.display='inline-block';img.style.maxWidth='100%';img.removeAttribute('data-fixed-actual-page');
      });
      const selector = 'p,h1,h2,h3,h4,h5,h6';
      const originalParagraphs = Array.from(source.querySelectorAll<HTMLElement>(selector));
      const printParagraphs = Array.from(prose.querySelectorAll<HTMLElement>(selector));
      for (let index = 0; index < originalParagraphs.length; index++) {
        const paragraph = originalParagraphs[index]!;
        if (paragraph.closest('[data-page-layout-widget]') || paragraph.dataset.widowControl === 'false') continue;
        // A two- or three-line paragraph cannot split with two lines on each
        // sheet. Chromium may violate widows/orphans on hard-break lines.
        if (shortParagraph(paragraph)) printParagraphs[index]?.setAttribute('data-print-widow-short','true');
      }
      // Give cloned destinations their own IDs so internal links never point
      // at the hidden editor or at an equally named heading elsewhere.
      const headingTargets = new Map<string, string>();
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'heading') return;
        const original = editor.view.nodeDOM(pos);
        const index = original instanceof HTMLElement ? originalParagraphs.indexOf(original) : -1;
        if (index < 0 || !printParagraphs[index]) return;
        const id = 'converge-print-heading-' + pos;
        printParagraphs[index]!.id = id;
        headingTargets.set(String(pos), id);
      });
      const bookmarkTargets = new Map<string, string>();
      prose.querySelectorAll<HTMLElement>('[data-bookmark-id]').forEach(anchor => {
        const original = anchor.dataset.bookmarkId;
        if (!original) return;
        anchor.id = 'converge-print-' + original;
        bookmarkTargets.set(original, anchor.id);
      });
      prose.querySelectorAll<HTMLAnchorElement>('a[href^="#bm_"]').forEach(link => {
        const target = bookmarkTargets.get((link.getAttribute('href') ?? '').slice(1));
        if (target) link.href = '#' + target;
        else link.removeAttribute('href');
      });
      prose.querySelectorAll<HTMLElement>('[data-toc-heading-pos]').forEach(button => {
        const id = headingTargets.get(button.dataset.tocHeadingPos ?? '');
        if (!id) return;
        const link = prose.ownerDocument.createElement('a');
        link.href = '#' + id; link.className = 'toc-print-link'; link.textContent = button.textContent;
        button.replaceWith(link);
      });
      // In unsupported independent table-cell cuts, retain the full note text
      // rather than silently hiding it with the screen-only reference styling.
      const noteMap=new Map(listFootnotes(editor.state.doc).map(note=>[note.id,note]));
      const serializer=DOMSerializer.fromSchema(editor.state.schema);
      prose.querySelectorAll<HTMLElement>('[data-footnote-id]').forEach(anchor=>{
        const note=noteMap.get(anchor.dataset.footnoteId??'');if(!note)return;
        const fallback=prose.ownerDocument.createElement('span');fallback.className='footnote-print-fallback';
        fallback.append(' ['+note.number+': ',serializer.serializeFragment(note.node.content,{document:prose.ownerDocument}),']');anchor.replaceWith(fallback);
      });
      prose.classList.remove('ProseMirror-focused');
      prose.removeAttribute('contenteditable');
      prose.querySelectorAll('[data-page-layout-widget], .collaboration-carets__caret, .ProseMirror-gapcursor, .document-toc-refresh').forEach(node => node.remove());
      prose.querySelectorAll('table').forEach(table => {
        if (table.tHead || !table.tBodies[0]) return;
        const body = table.tBodies[0];
        const rows: HTMLTableRowElement[] = [];
        for (const row of body.rows) {
          if (!row.cells.length || row.dataset.pinHeader==='false' || row.dataset.pinHeader!=='true' && Array.from(row.cells).some(cell => cell.tagName !== 'TH')) break;
          rows.push(row);
        }
        if (!rows.length || rows.length === body.rows.length || rows.some((row, index) =>
          Array.from(row.cells).some(cell => index + cell.rowSpan > rows.length))) return;
        const head = table.createTHead();
        head.append(...rows);
      });
      host.replaceChildren(...(design?[printWatermark(host.ownerDocument,design),prose]:[prose]));
      host.closest<HTMLElement>('.document-paper')?.setAttribute('data-print-projection', 'true');
    }
    window.addEventListener('beforeprint', prepare);
    window.addEventListener('afterprint', clear);
    return () => {
      window.removeEventListener('beforeprint', prepare);
      window.removeEventListener('afterprint', clear);
      clear();
    };
  }, [editor,allowed,watermark,experimentalDoc]);
  return target;
}
