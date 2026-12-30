import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/react';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import {listFootnotes} from '@converge/shared';

export type FootnoteLine = { id: string; pos: number; number: number; from: number; to: number; height: number; first: boolean; paragraphStart?: boolean };
export type MeasuredFootnote = { pos: number; lines: FootnoteLine[] };
export const FOOTNOTE_SEPARATOR = 8;
const LABEL_WIDTH = 32;
const MIN_LINE = 18;

/** Measure at the actual content width, with the same typography as the
 * projection. Each fragment is a range in the original rich inline tree;
 * layout never copies content into CRDT attributes or strips marks. */
export function measureFootnote(note: PMNode, pos: number, number: number, width: number, owner: Document, font: string): MeasuredFootnote {
  const serializer = DOMSerializer.fromSchema(note.type.schema);
  const measure = owner.createElement('div');
  measure.className = 'footnote-measure';
  Object.assign(measure.style, { position:'fixed', visibility:'hidden', pointerEvents:'none', top:'0', left:'-100000px',
    width: Math.max(20,width-LABEL_WIDTH)+'px', fontFamily:font, fontSize:'12px', lineHeight:'1.5', whiteSpace:'pre-wrap', overflowWrap:'anywhere', boxSizing:'border-box' });
  measure.append(serializer.serializeFragment(note.content, { document:owner }));
  owner.body.append(measure);
  const lines: { from:number; to:number; top:number; bottom:number }[] = [];
  const paragraphStarts=new Set<number>([0]);
  const range = owner.createRange();
  const walker = owner.createTreeWalker(measure, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: n => n.nodeType === Node.TEXT_NODE || n instanceof HTMLBRElement ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  });
  let cursor=0, current: typeof lines[number] | undefined;
  function finish() { if(current) lines.push(current); current=undefined; }
  function add(from:number,to:number,rect:DOMRect) {
    if(current && rect.height && rect.top >= current.bottom-Math.min(rect.height,current.bottom-current.top)/2) finish();
    if(!current) current={from,to,top:rect.top,bottom:rect.bottom};
    else {current.to=to;current.top=Math.min(current.top,rect.top);current.bottom=Math.max(current.bottom,rect.bottom);}
  }
  try {
    for(let node=walker.nextNode();node;node=walker.nextNode()) {
      if(node instanceof HTMLBRElement) {
        const rect=node.getBoundingClientRect();
        if(!current) current={from:cursor,to:cursor,top:rect.top,bottom:rect.bottom};
        finish();cursor++;if(node.hasAttribute('data-footnote-paragraph-break'))paragraphStarts.add(cursor);continue;
      }
      const value=node.textContent??'';
      // Grapheme boundaries avoid cutting surrogate pairs/combining marks.
      const segments=Array.from(new Intl.Segmenter('vi',{granularity:'grapheme'}).segment(value),s=>s.index);
      segments.push(value.length);
      function rectAt(i:number) {range.setStart(node!,segments[i]!);range.setEnd(node!,segments[i+1]!);return range.getBoundingClientRect();}
      for(let i=0;i<segments.length-1;) {
        const rect=rectAt(i);
        let lo=i+1,hi=segments.length-1;
        while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);const candidate=rectAt(mid);if(candidate.top>=rect.bottom-rect.height/2)hi=mid;else lo=mid+1;}
        const end=Math.max(i+1,lo);
        add(cursor+segments[i]!,cursor+segments[end]!,rect);
        i=end;
      }
      cursor+=value.length;
    }
    finish();
    if(!lines.length || note.lastChild?.type.name==='hardBreak'||note.lastChild?.type.name==='footnoteParagraphBreak') lines.push({from:cursor,to:cursor,top:0,bottom:0});
    return {pos,lines:lines.map((line,index)=>({
      id:note.attrs.id,pos,number,from:line.from,to:line.to,first:index===0,
      paragraphStart:paragraphStarts.has(line.from),
      height:Math.max(MIN_LINE,Math.ceil(line.bottom-line.top+3))+(index>0&&paragraphStarts.has(line.from)?4:0),
    }))};
  } finally {measure.remove();}
}

export function renderFootnoteArea(editor:Editor, lines:FootnoteLine[], interactive:boolean, prefix='') {
  const owner=editor.view.dom.ownerDocument;
  const area=owner.createElement('div');area.className='footnote-page-area';
  const serializer=DOMSerializer.fromSchema(editor.state.schema);
  let last='';
  for(const line of lines) {
    const note=editor.state.doc.nodeAt(line.pos);
    if(note?.type.name!=='footnote'||note.attrs.id!==line.id)continue;
    const row=owner.createElement('div');row.className='footnote-body-line';
    row.dataset.footnoteBody=line.id;row.dataset.footnoteFrom=String(line.from);row.style.minHeight=line.height+'px';
    const label=owner.createElement(interactive?'button':'a');label.className='footnote-body-label';
    if(line.id!==last)label.textContent=String(line.number)+(line.first?'':' (tt)');
    if(line.first)row.id=prefix+'footnote-body-'+line.id;
    const body=owner.createElement(line.paragraphStart?'p':'span');body.className='footnote-body-content';
    if(line.paragraphStart){body.dataset.footnoteParagraph='true';body.style.margin='0';if(!line.first)body.style.paddingTop='4px';}
    // A document transaction can render before the next measured page plan arrives.
    // Never cut outside the live note; the scheduled pagination pass replaces stale lines.
    const from=Math.min(line.from,note.content.size), to=Math.min(line.to,note.content.size);
    body.append(serializer.serializeFragment(note.content.cut(from,to),{document:owner}));
    if(interactive){
      (label as HTMLButtonElement).type='button';
      label.setAttribute('aria-label','Về tham chiếu '+line.number);
      // A remote transaction can move/delete the reference between measuring
      // and clicking its projected body. Resolve the live stable ID, not the
      // position captured by the old page plan. Ambiguous IDs fail closed.
      const liveNote=()=>{
        if(editor.isDestroyed)return undefined;
        const matches=listFootnotes(editor.state.doc).filter(item=>item.id===line.id);
        return matches.length===1?matches[0]:undefined;
      };
      label.addEventListener('click',()=>{
        const current=liveNote();if(!current)return;
        const anchor=editor.view.nodeDOM(current.pos);
        if(anchor instanceof HTMLElement)anchor.scrollIntoView({block:'center'});
        editor.view.dispatch(editor.state.tr.setSelection(Selection.near(editor.state.doc.resolve(current.pos+current.node.nodeSize),1)).setMeta('addToHistory',false));editor.view.focus();
      });
      body.addEventListener('click',()=>{const current=liveNote();if(current&&editor.isEditable){editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc,current.pos)).setMeta('addToHistory',false));}});
    } else { (label as HTMLAnchorElement).href='#'+prefix+'footnote-ref-'+line.id; }
    row.append(label,body);area.append(row);last=line.id;
  }
  return area;
}
