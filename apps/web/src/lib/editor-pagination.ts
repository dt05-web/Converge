import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as DocumentNode } from '@tiptap/pm/model';
import { TableMap } from '@tiptap/pm/tables';
import type { Editor } from '@tiptap/react';
import { useLayoutEffect, useMemo, useState } from 'react';
import { listFootnotes, publishTocPages, runningOffset, type RunningDesign, RUNNING_OPTIONS, resolveRunningPage, applySectionLayout, applySectionOverrides, readSectionOverrides, samePageGeometry, type RunningPageText, type SectionBreakKind, type SectionOverrides } from '@converge/shared';
import { fillRunningRegion } from './running-region-view';
import { FOOTNOTE_SEPARATOR, measureFootnote, type FootnoteLine, type MeasuredFootnote } from './footnote-layout';
import { pageDimensions, type PageLayout, type PrintLayout } from './page-settings';

type CellCut = { pos: number; inline: boolean; left: number; width: number; padding?: number };
type CellFlow = { end: number; from?: number; to?: number; candidates: (CellCut & { top: number })[] };
type Part = { pos: number; height: number; insideRow?: boolean; inline?: boolean; cellCuts?: CellCut[]; cellFlows?: CellFlow[] };
type TableContinuation = { columns: number; headerPositions: number[]; headerHeight: number; headerKey: string };
type PageMetrics = { width: number; height: number; top: number; bottom: number; left: number; right: number };
type Block = Part & {
  pageBreak: boolean; keepWithNext?: boolean; pageBreakBefore?: boolean; widowControl?: boolean;
  notes?: MeasuredFootnote[]; end?: number; parts?: Part[]; table?: TableContinuation; section?: { kind: SectionBreakKind; overrides: SectionOverrides; metrics?: PageMetrics };
};
type PageBoundary = { pos: number; used: number; remaining: number; noteHeight: number; inline: boolean; insideRow?: boolean; cellCuts?: CellCut[]; table?: TableContinuation; closing: RunningPageText; opening: RunningPageText; before?: PageMetrics; after?: PageMetrics };
const gap = 20;
const key = new PluginKey<DecorationSet>('page-preview');
const pixelsPerMillimeter = 96 / 25.4;

function metrics(layout: PageLayout): PageMetrics {
  const { width, height } = pageDimensions(layout);
  return { width: width * pixelsPerMillimeter, height: height * pixelsPerMillimeter, top: layout.top * pixelsPerMillimeter, bottom: layout.bottom * pixelsPerMillimeter, left: layout.left * pixelsPerMillimeter, right: layout.right * pixelsPerMillimeter };
}
const capacityOf = (size: PageMetrics) => size.height - size.top - size.bottom;

/** Position-only shift of an unchanged measured block. Geometry stays local. */
export function shiftMeasuredBlock(block:Block,offset:number):Block {
 if(!offset)return block;
 const shift=(part:Part):Part=>({...part,pos:part.pos+offset,
  cellCuts:part.cellCuts?.map(cut=>({...cut,pos:cut.pos+offset})),
  cellFlows:part.cellFlows?.map(cell=>({...cell,from:cell.from===undefined?undefined:cell.from+offset,to:cell.to===undefined?undefined:cell.to+offset,candidates:cell.candidates.map(cut=>({...cut,pos:cut.pos+offset}))}))});
 return {...block,...shift(block),end:block.end===undefined?undefined:block.end+offset,
  parts:block.parts?.map(shift),
  notes:block.notes?.map(note=>({...note,pos:note.pos+offset,lines:note.lines.map(line=>({...line,pos:line.pos+offset}))})),
  table:block.table&&{...block.table,headerPositions:block.table.headerPositions.map(pos=>pos+offset)}};
}
/** Count boundaries at or before a heading, including repeated boundaries. */
export function pageBoundaryIndex(sortedPositions:number[],position:number){
 let lo=0,hi=sortedPositions.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(sortedPositions[mid]!<=position)lo=mid+1;else hi=mid;}
 return lo;
}
export function planPages(blocks: Block[], capacity: number, end: number, initial: RunningPageText, initialMetrics?: PageMetrics) {
  const breaks: PageBoundary[] = [];
  const keepHeights: number[] = [];
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index]!, next = blocks[index + 1];
    keepHeights[index] = block.height + (block.notes?.length ? FOOTNOTE_SEPARATOR + block.notes.reduce((sum, note) => sum + (note.lines[0]?.height ?? 0), 0) : 0) + (block.keepWithNext && next && !next.pageBreak && !next.section && !next.pageBreakBefore ? keepHeights[index + 1]! : 0);
  }
  let section = initial, page = initial;
  let sectionIndex = 0, pageSection = 0, pageNumber = initial.numberStart ?? 1;
  let pendingStart: number | undefined;
  let first = true;
  const pages: { running: RunningPageText; number: number; first: boolean; section: number; notes: FootnoteLine[]; noteHeight: number }[] = [];
  let notes: FootnoteLine[] = [], noteHeight = 0;
  let current = initialMetrics, upcoming = initialMetrics;
  let used = 0;
  function split(pos: number, inline = false, table?: TableContinuation, insideRow = false, cellCuts?: CellCut[]) {
    breaks.push({ pos, inline, table, insideRow, cellCuts, used, noteHeight, remaining: Math.max(0, capacity - used), closing: page, opening: section, before: current, after: upcoming });
    pages.push({ running: page, number: pageNumber, first, section: pageSection, notes, noteHeight });
    first = pageSection !== sectionIndex;
    pageSection = sectionIndex;
    pageNumber = pendingStart ?? pageNumber + 1;
    pendingStart = undefined;
    page = section;
    current = upcoming;
    if (current) capacity = capacityOf(current);
    used = table?.headerHeight ?? 0;
    notes = []; noteHeight = 0;
  }
  blocks.forEach((block, index) => {
    const next = blocks[index + 1];
    if (block.section) {
      used += block.height;
      section = applySectionOverrides(section, block.section.overrides);
      sectionIndex++;
      // A continuous boundary can be followed by another before the next sheet.
      // An inherited numbering setting must not discard a pending explicit restart.
      if (block.section.overrides.numberStart != null) pendingStart = block.section.overrides.numberStart;
      upcoming = block.section.metrics ?? current;
      if (block.section.kind === 'nextPage' || upcoming !== current) split(next?.pos ?? end);
      return;
    }
    // A chain larger than a sheet can still keep the heading with the first
    // usable part of its following block. Never force an impossible whole chain.
    let keepHeight = keepHeights[index]!;
    if (block.keepWithNext && keepHeight > capacity && next && !next.pageBreak && !next.section && !next.pageBreakBefore && next.parts?.length) {
      const minimum = next.table || next.widowControl === false ? 1 : 2;
      keepHeight = block.height + next.parts.slice(0, minimum).reduce((sum, part) => sum + part.height, 0);
    }
    if (used > 0 && (block.pageBreakBefore || (block.keepWithNext && keepHeight <= capacity + 0.5 && used + keepHeight > capacity + 0.5))) {
      split(block.pos);
    }
    const parts = block.parts;
    if (block.notes?.length && block.table && parts?.some(part=>part.cellFlows)) {
      const table=block.table;
      const placed=new Set<string>();
      const firstCost=(found:MeasuredFootnote[])=>found.reduce((sum,n)=>sum+(n.lines[0]?.height??0),0)+(found.length&&!notes.length?FOOTNOTE_SEPARATOR:0);
      function appendLine(line:FootnoteLine){const extra=line.height+(notes.length?0:FOOTNOTE_SEPARATOR);notes.push(line);noteHeight+=extra;used+=extra;}
      function put(found:MeasuredFootnote[],boundary:()=>void){
        const rest:FootnoteLine[]=[];
        let reserve=found.reduce((n,note)=>n+(note.lines[0]?.height??0),0);
        for(const note of found){
          placed.add(note.lines[0]!.id);
          reserve-=note.lines[0]?.height??0;
          let overflowing=false;
          for(const line of note.lines){
            if(!line.first&&(overflowing||used+line.height+(notes.length?0:FOOTNOTE_SEPARATOR)+reserve>capacity+.5)){rest.push(line);overflowing=true;}
            else appendLine(line);
          }
        }
        for(const line of rest){if(used+line.height+(notes.length?0:FOOTNOTE_SEPARATOR)>capacity+.5&&used>0)boundary();appendLine(line);}
      }
      for(const [i,part] of parts.entries()){
        const following=parts[i+1],resume=following?.pos??next?.pos??block.end??end;
        const start= i===0?block.pos:part.pos;
        const rowNotes=block.notes.filter(note=>note.pos>=start&&note.pos<resume);
        const atStart=()=>split(start,false,i===0?undefined:table);
        const after=()=>split(resume,!!following?.inline,following?table:undefined,following?.insideRow,following?.cellCuts);
        if(!part.cellFlows){
          const found=rowNotes.filter(n=>!placed.has(n.lines[0]!.id));
          if(used>0&&used+part.height+firstCost(found)>capacity+.5)atStart();
          used+=part.height;put(found,after);continue;
        }
        const cells=part.cellFlows.map(cell=>({...cell,cursor:0,position:cell.from??start}));
        const external=rowNotes.filter(n=>!cells.some(cell=>n.pos>=(cell.from??start)&&n.pos<(cell.to??resume)));
        let priorCuts:CellCut[]|undefined;
        let advanced=false;
        while(cells.some(cell=>cell.cursor<cell.end-.01)){
          const room=Math.max(0,capacity-used);
          const select=(budget:number)=>cells.map(cell=>{
            if(cell.end<=cell.cursor+budget+.5)return {cell,next:cell.end,position:cell.to??resume,cut:undefined};
            const cut=cell.candidates.filter(c=>c.top>cell.cursor+.01&&c.top<=cell.cursor+budget+.5).at(-1);
            return {cell,next:cut?.top??cell.cursor,position:cut?.pos??cell.position,cut};
          });
          const collect=(choices:ReturnType<typeof select>)=>rowNotes.filter(note=>!placed.has(note.lines[0]!.id)&&
            ((!advanced&&external.includes(note))||choices.some(c=>note.pos>=c.cell.position&&note.pos<c.position)));
          let choices=select(room),found=collect(choices);
          // A conservative reservation converges monotonically: never re-expand
          // a fragment after excluding a reference at its trailing edge.
          let budget=room;
          for(let attempt=0;attempt<=rowNotes.length;attempt++){
            const cost=firstCost(found);
            if(Math.max(...choices.map(c=>c.next-c.cell.cursor))+cost<=room+.5)break;
            const reduced=Math.max(0,room-cost);
            if(reduced>=budget-.01)break;
            budget=reduced;choices=select(budget);found=collect(choices);
          }
          let consumed=Math.max(...choices.map(c=>c.next-c.cell.cursor));
          const viable=()=>consumed>.01&&choices.every(c=>c.next>=c.cell.end-.01||!!c.cut);
          if(!viable()){
            const minimum=advanced||i>0?table.headerHeight:0;
            if(used>minimum+.5){
              if(priorCuts?.length)split(priorCuts[0]!.pos,priorCuts[0]!.inline,table,true,priorCuts);
              else atStart();
              continue;
            }
            // An indivisible oversized cell cannot be split safely. Keep
            // its contents rather than dropping data or looping forever.
            choices=cells.map(cell=>({cell,next:cell.end,position:cell.to??resume,cut:undefined}));
            found=collect(choices);consumed=Math.max(...choices.map(c=>c.next-c.cell.cursor));
          }
          const cuts=choices.flatMap(c=>c.cut?[{...c.cut,padding:Math.max(0,consumed-(c.next-c.cell.cursor))}]:[]);
          const boundary=()=>cuts.length?split(cuts[0]!.pos,cuts[0]!.inline,table,true,cuts):after();
          used+=consumed;
          const pageBefore=pages.length;
          put(found,boundary);
          for(const choice of choices){choice.cell.cursor=choice.next;choice.cell.position=choice.position;}
          advanced=true;priorCuts=cuts;
          if(cuts.length&&pages.length===pageBefore)boundary();
          else if(cuts.length&&used>table.headerHeight+.5)boundary();
        }
      }
      return;
    }
    if (block.notes?.length) {
      // Reserve the first line of every reference on its actual body part.
      // Continue an oversized note on successive sheets before resuming body
      // content. Each reservation consumes capacity but not editable DOM.
      const units = parts?.length ? parts : [block];
      for (const [i, part] of units.entries()) {
        const following = units[i + 1];
        const resume = following?.pos ?? next?.pos ?? block.end ?? end;
        const found = block.notes.filter(note => note.pos >= (i === 0 ? block.pos : part.pos) && note.pos < resume);
        const required = found.reduce((n,note) => n + (note.lines[0]?.height ?? 0), 0) + (found.length && !notes.length ? FOOTNOTE_SEPARATOR : 0);
        if (used > 0 && used + part.height + required > capacity + .5) {
          split(i === 0 ? block.pos : part.pos, i > 0 && (part.inline ?? !block.table), i > 0 ? block.table : undefined, part.insideRow, part.cellCuts);
        }
        used += part.height;
        const continuation: FootnoteLine[] = [];
        let firstReserve = found.reduce((sum,note)=>sum+(note.lines[0]?.height??0),0);
        const append = (line:FootnoteLine) => {
          const extra = line.height + (notes.length ? 0 : FOOTNOTE_SEPARATOR);
          notes.push(line); noteHeight += extra; used += extra;
        };
        // Keep each note's initial lines together, in reference order, while
        // reserving the first line of every later reference in this body part.
        for (const note of found) {
          firstReserve -= note.lines[0]?.height ?? 0;
          let overflowing = false;
          for (const line of note.lines) {
            const extra = line.height + (notes.length ? 0 : FOOTNOTE_SEPARATOR);
            if (!line.first && (overflowing || used + extra + firstReserve > capacity + .5)) {
              continuation.push(line); overflowing = true;
            } else append(line);
          }
        }
        for (const line of continuation) {
          const extra = line.height + (notes.length ? 0 : FOOTNOTE_SEPARATOR);
          if (used + extra > capacity + .5 && used > 0) {
            split(resume, !!following && (following.inline ?? !block.table), following ? block.table : undefined, following?.insideRow, following?.cellCuts);
          }
          append(line);
        }
      }
      return;
    }
    if (parts?.some(part => part.cellFlows) && block.table && used + block.height > capacity + .5) {
      // Independent cell fragments: each advances to a legal boundary at or
      // before the remaining page capacity. Pad earlier cuts only in view.
      // Finished cells have no remaining text and stretch naturally.
      const table = block.table;
      for (const [index, part] of parts.entries()) {
        if (used + part.height <= capacity + .5) { used += part.height; continue; }
        if (!part.cellFlows) {
          if (used > 0 && (index > 0 || used + part.height > capacity + .5)) split(index === 0 ? block.pos : part.pos, part.inline ?? false, index === 0 ? undefined : table, part.insideRow, part.cellCuts);
          used += part.height;
          continue;
        }
        const cells = part.cellFlows.map(cell => ({ ...cell, cursor: 0 }));
        const remaining = () => Math.max(...cells.map(cell => Math.max(0, cell.end - cell.cursor)));
        let fresh = false;
        while (remaining() > capacity - used + .5) {
          const room = Math.max(0, capacity - used);
          const choices = cells.map(cell => {
            if (cell.end <= cell.cursor + room + .5) return { cell, next: cell.end, cut: undefined };
            const cut = cell.candidates.filter(c => c.top >= cell.cursor - .01 && c.top <= cell.cursor + room + .5).at(-1);
            return { cell, next: cut?.top ?? cell.cursor, cut };
          });
          // A cell may have an indivisible atom taller than a fresh page.
          // Preserve it without creating an unbounded series of empty pages.
          if (choices.some(c => c.next < c.cell.end - .01 && !c.cut) || !choices.some(c => c.next > c.cell.cursor + .01)) {
            if (!fresh && used > (index === 0 ? 0 : table.headerHeight) + .5) {
              split(index === 0 ? block.pos : part.pos, false, index === 0 ? undefined : table);
              fresh = true;
              continue;
            }
            break;
          }
          const consumed = Math.max(...choices.map(c => c.next - c.cell.cursor));
          if (consumed <= .01) break;
          const anchors = choices.flatMap(c => c.cut ? [{ ...c.cut, padding: Math.max(0, consumed - (c.next - c.cell.cursor)) }] : []);
          if (!anchors.length) break;
          used += consumed;
          split(anchors[0]!.pos, anchors[0]!.inline, table, true, anchors);
          for (const choice of choices) choice.cell.cursor = choice.next;
          fresh = true;
        }
        used += remaining();
      }
      return;
    }
    if (parts && parts.length > 1 && used + block.height > capacity + 0.5) {
      const protectLines = !block.table && block.widowControl !== false;
      let start = 0;
      while (start < parts.length) {
        let end = start;
        let height = 0;
        while (end < parts.length && used + height + parts[end]!.height <= capacity + 0.5) {
          height += parts[end++]!.height;
        }
        const leavesOneLine = protectLines && end === parts.length - 1;
        if (!start && used > 0 && (end < (protectLines ? 2 : 1) || leavesOneLine && end === 2)) {
          split(block.pos);
          continue;
        }
        if (end === start) height = parts[end++]!.height;
        if (leavesOneLine && end - start > 2) height -= parts[--end]!.height;
        used += height;
        start = end;
        if (start < parts.length) {
          const part = parts[start]!;
          split(part.pos, part.inline ?? !block.table, block.table, part.insideRow, part.cellCuts);
        }
      }
      return;
    }
    if (!block.pageBreak && used > 0 && used + block.height > capacity + 0.5) split(block.pos);
    used += block.height;
    if (block.pageBreak) split(next?.pos ?? end);
  });
  pages.push({ running: page, number: pageNumber, first, section: pageSection, notes, noteHeight });
  return { pages, breaks, remaining: Math.max(0, capacity - used), used, metrics: current, last: page };
}

function sectionPresentation(doc: DocumentNode | undefined, initial: PageLayout) {
  const first = metrics(initial);
  const layouts = new Map<number, { size: PageMetrics; boundary?: PageMetrics }>();
  const printNames: string[] = ['converge_sheet_0'];
  const runs: { start: number; end: number; layout: PageLayout; printName: string }[] = [];
  const printLayouts: PrintLayout[] = [];
  let layout = initial, current = first, printName = 'converge_sheet_0', width = first.width;
  let start = 1;
  let numberGroup=0,numberStart=initial.numberStart;
  printLayouts.push({ name: printName, layout,numberGroup,numberStart });
  const continuousPrintMarkers: number[] = [];
  doc?.forEach((node, pos, index) => {
    if (node.type.name !== 'sectionBreak') { layouts.set(pos, { size: current }); return; }
    const overrides=readSectionOverrides(node.attrs);
    const next = applySectionLayout(layout, overrides);
    const newGeometry = !samePageGeometry(layout, next);
    const newMetrics = newGeometry ? metrics(next) : undefined;
    const newPrintPage = newGeometry || node.attrs.kind === 'nextPage';
    // Named page transitions already force one physical break.
    if (newPrintPage) continuousPrintMarkers.push(index + 1);
    layouts.set(pos, { size: current, boundary: newMetrics });
    runs.push({ start, end: index + 1, layout, printName });
    if (newMetrics) current = newMetrics;
    width = Math.max(width, current.width);
    if (newPrintPage) {
      printName = 'converge_sheet_' + printLayouts.length;
      if(overrides.numberStart!=null){numberGroup++;numberStart=overrides.numberStart;}
      printLayouts.push({ name: printName, layout: next,numberGroup,numberStart });
    }
    printNames.push(printName);
    start = index + 2;
    layout = next;
  });
  if (start <= (doc?.childCount ?? 0)) runs.push({ start, end: doc!.childCount, layout, printName });
  // One section with uniform geometry needs no sibling-index selectors.
  // Preserve exact filtered indices for mixed sections and print markers.
  const blocks = (start: number, end: number) => runs.length===1 && !continuousPrintMarkers.length && start===1 && end===doc?.childCount
    ? ':not([data-page-layout-widget])'
    : `:nth-child(n+${start} of :not([data-page-layout-widget])):nth-child(-n+${end} of :not([data-page-layout-widget]))`;
  const editor = '.document-paper .document-prose > ';
  const screen = runs.map(run => {
    const size = metrics(run.layout);
    return `${editor}${blocks(run.start, run.end)} { --page-content-width: ${size.width - size.left - size.right}px; --page-content-height: ${capacityOf(size)}px; --page-content-shift: ${(size.left - size.right) / 2}px; }`;
  }).join('\n');
  const printEditor = '.document-paper .document-prose:not(.reference-print-body) > ';
  const named = runs.map(run => `${printEditor}${blocks(run.start, run.end)} { --page-content-height: ${capacityOf(metrics(run.layout))}px;${printLayouts.length > 1 ? ' page: ' + run.printName + ';' : ''} }`).join('\n');
  const print = named + continuousPrintMarkers.map(index => `${printEditor}${blocks(index, index)} { display: none; }`).join('\n');
  return { first, width, layouts, screen, print, printLayouts, printNames };
}

function measureLines(view: EditorView, block: HTMLElement, total: number, blockTop: number, marginTop: number, zoom: number): Part[] | undefined {
  const document = block.ownerDocument;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => {
      const element = node instanceof HTMLElement ? node : node.parentElement;
      if (node instanceof HTMLElement && node.hasAttribute('data-footnote-id')) return NodeFilter.FILTER_ACCEPT;
      const excluded = element?.closest('[data-page-layout-widget], [contenteditable="false"], .collaboration-carets__label');
      if (excluded && block.contains(excluded)) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.TEXT_NODE || node instanceof HTMLBRElement && !node.classList.contains('ProseMirror-trailingBreak')) return NodeFilter.FILTER_ACCEPT;
      return NodeFilter.FILTER_SKIP;
    },
  });
  const range = document.createRange();
  const lines: { pos: number; top: number; bottom: number }[] = [];
  let lineHasText = false;
  function addRect(rect: DOMRect, position: () => number) {
    if (!rect.height) return true;
    const previous = lines.at(-1);
    if (previous && rect.top < previous.bottom - Math.min(rect.height, previous.bottom - previous.top) / 2) {
      previous.top = Math.min(previous.top, rect.top);
      previous.bottom = Math.max(previous.bottom, rect.bottom);
      return true;
    }
    const pos = position();
    if (previous && pos <= previous.pos) return false;
    lines.push({ pos, top: rect.top, bottom: rect.bottom });
    return true;
  }
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLElement && node.hasAttribute('data-footnote-id')) {
      const parent=node.parentNode!;
      const offset=Array.from(parent.childNodes).indexOf(node);
      if(!addRect(node.getBoundingClientRect(),()=>view.posAtDOM(parent,offset,1)))return undefined;
      lineHasText=true;
      continue;
    }
    if (node instanceof HTMLBRElement) {
      if (!lineHasText) {
        const parent = node.parentNode!;
        const offset = Array.from(parent.childNodes).indexOf(node);
        if (!addRect(node.getBoundingClientRect(), () => view.posAtDOM(parent, offset, 1))) return undefined;
      }
      lineHasText = false;
      continue;
    }
    const length = node.textContent?.length ?? 0;
    function rectAt(offset: number) {
      range.setStart(node!, offset);
      range.setEnd(node!, offset + 1);
      return range.getBoundingClientRect();
    }
    for (let start = 0; start < length;) {
      const rect = rectAt(start);
      if (!rect.height) { start++; continue; }
      lineHasText = true;
      if (!addRect(rect, () => view.posAtDOM(node!, start, 1))) return undefined;
      // Text within one DOM node has a consistent font. Locate the next displayed line by bisection.
      let low = start + 1, high = length;
      while (low < high) {
        const middle = low + Math.floor((high - low) / 2);
        if (rectAt(middle).top > rect.top + rect.height / 2) high = middle;
        else low = middle + 1;
      }
      start = low;
    }
  }
  if (lines.length < 2) return undefined;
  const heights = lines.map((line, index) => {
    const next = lines[index + 1];
    const start = index === 0 ? 0 : marginTop + (line.top - blockTop) / zoom;
    const end = next ? marginTop + (next.top - blockTop) / zoom : total;
    return { pos: line.pos, height: end - start };
  });
  return heights.every(line => line.height > 0) ? heights : undefined;
}

/** Measure ordinary items as intact units; descend only into items which
 * cannot fit a physical page together with their note reserve. Reuse the
 * exact line positions of rich paragraphs, never cut an atomic object. */
function measureContainer(view:EditorView,node:DocumentNode,pos:number,total:number,top:number,margin:number,zoom:number,capacity:number,notes:MeasuredFootnote[]):Part[]|undefined{
  const containerTypes=new Set(['bulletList','orderedList','taskList','blockquote','listItem']);
  const starts:{pos:number;top:number;inline:boolean}[]=[];
  let supported=true;
  function walk(parent:DocumentNode,parentPos:number,start:number,end:number){
    const children:{node:DocumentNode;pos:number;top:number;el:HTMLElement}[]=[];
    parent.forEach((child,offset,index)=>{
      const at=parentPos+1+offset,el=view.nodeDOM(at);
      if(!(el instanceof HTMLElement)){supported=false;return;}
      const style=getComputedStyle(el),y=index===0?start:margin+(el.getBoundingClientRect().top-top)/zoom-(parseFloat(style.marginTop)||0);
      children.push({node:child,pos:at,top:y,el});
    });
    children.forEach((child,index)=>{
      const stop=children[index+1]?.top??end,height=stop-child.top;
      if(height<=0){supported=false;return;}
      const reserve=notes.filter(n=>n.pos>=child.pos&&n.pos<child.pos+child.node.nodeSize).reduce((sum,n)=>sum+(n.lines[0]?.height??0),0);
      const oversized=height+reserve+(reserve?FOOTNOTE_SEPARATOR:0)>capacity+.5;
      if(oversized&&containerTypes.has(child.node.type.name)){
        walk(child.node,child.pos,child.top,stop);
      }else if(oversized&&child.node.isTextblock&&Array.from({length:child.node.childCount},(_,i)=>child.node.child(i)).every(n=>n.isText||['hardBreak','footnote'].includes(n.type.name))){ 
        const rect=child.el.getBoundingClientRect();
        const lines=measureLines(view,child.el,height,rect.top,margin+(rect.top-top)/zoom-child.top,zoom);
        starts.push({pos:child.pos,top:child.top,inline:false});
        if(lines){
          let y=child.top+lines[0]!.height;
          for(const line of lines.slice(1)){starts.push({pos:line.pos,top:y,inline:true});y+=line.height;}
        }
      }else starts.push({pos:child.pos,top:child.top,inline:false});
    });
  }
  walk(node,pos,0,total);
  if(!supported||!starts.length)return;
  const parts=starts.map((entry,i)=>({pos:entry.pos,height:(starts[i+1]?.top??total)-entry.top,inline:entry.inline}));
  return parts.every(part=>part.height>0)?parts:undefined;
}

function measureRows(view: EditorView, table: DocumentNode, pos: number, total: number, blockTop: number, marginTop: number, zoom: number, capacity: number, withNotes = false) {
  const rows: { pos: number; top: number; startsGroup: boolean; node: DocumentNode; element: HTMLTableRowElement }[] = [];
  let supported = true;
  let coveredThrough = -1;
  const headerRows: DocumentNode[] = [];
  table.forEach((row, offset, index) => {
    const startsGroup = index > coveredThrough;
    let header = true;
    row.forEach(cell => {
      coveredThrough = Math.max(coveredThrough, index + (Number(cell.attrs.rowspan) || 1) - 1);
      if (cell.type.name !== 'tableHeader') header = false;
    });
    if ((row.attrs.pinHeader === true || row.attrs.pinHeader !== false && header) && headerRows.length === index) headerRows.push(row);
    const rowPos = pos + offset + 1;
    const element = view.nodeDOM(rowPos);
    if (!(element instanceof HTMLTableRowElement)) { supported = false; return; }
    rows.push({ pos: rowPos, top: marginTop + (element.getBoundingClientRect().top - blockTop) / zoom, startsGroup, node: row, element });
  });
  if (!supported || !rows.length || coveredThrough >= rows.length) return undefined;
  const map = TableMap.get(table);
  if (!map.width || map.problems) return undefined;
  const allowed = rows.filter((row, index) => index === 0 || row.startsGroup && index > headerRows.length);
  const cuts: { pos: number; top: number; insideRow?: boolean; inline?: boolean; cellCuts?: CellCut[]; cellFlows?: CellFlow[] }[] = allowed.map((row, index) => ({ pos: row.pos, top: index === 0 ? 0 : row.top }));
  // Split only where every occupied cell has a measured legal boundary.
  // Cells whose content ends earlier need no widget; their row naturally
  // stretches to the tallest cell. A rowspan group remains indivisible.
  rows.forEach((row, index) => {
    if (index < headerRows.length || !row.startsGroup || rows[index + 1] && !rows[index + 1]!.startsGroup
      || row.node.attrs.splitAcrossPages !== true) return;
    const end = rows[index + 1]?.top ?? total;
    const bounds = row.element.closest('table')?.getBoundingClientRect();
    if (!bounds) return;
    const cells: CellFlow[] = [];
    row.node.forEach((cell, cellOffset) => {
      const cellPos = row.pos + 1 + cellOffset;
      const cellDOM = view.nodeDOM(cellPos);
      if (!(cellDOM instanceof HTMLTableCellElement)) return;
      const cellBounds = cellDOM.getBoundingClientRect();
      const left = (bounds.left - cellBounds.left) / zoom - (parseFloat(getComputedStyle(cellDOM).paddingLeft) || 0);
      const width = bounds.width / zoom;
      const candidates: (CellCut & { top: number })[] = [];
      let contentEnd = row.top;
      cell.forEach((child, offset, childIndex) => {
        const childPos = cellPos + 1 + offset;
        const element = view.nodeDOM(childPos);
        if (!(element instanceof HTMLElement)) return;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const margin = parseFloat(style.marginTop) || 0;
        const top = marginTop + (rect.top - blockTop) / zoom - margin;
        const height = rect.height / zoom + margin + (parseFloat(style.marginBottom) || 0);
        contentEnd = Math.max(contentEnd, top + height);
        if (top >= row.top && top < end) candidates.push({ pos: childPos, top, inline: false, left, width });
        if (!child.isTextblock || child.attrs.keepLinesTogether === true) return;
        const lines = measureLines(view, element, height, rect.top, margin, zoom);
        let lineTop = top;
        lines?.forEach((line, lineIndex) => {
          if (lineIndex > 0 && lineTop > row.top && lineTop < end) candidates.push({ pos: line.pos, top: lineTop, inline: true, left, width });
          lineTop += line.height;
        });
      });
      cells.push({ end: contentEnd, from: cellPos+1, to: cellPos+cell.nodeSize-1, candidates });
    });
    if (cells.length !== row.node.childCount) return;
    const driver = cells.reduce((a,b) => a.end >= b.end ? a : b);
    const common = driver.candidates.filter(candidate => candidate.top > row.top + .25 &&
      cells.every(cell => cell.end <= candidate.top + .25 || cell.candidates.some(cut => Math.abs(cut.top - candidate.top) < .25)));
    // Use the existing aligned cut path when possible. Otherwise switch this
    // row to independent fragments; the page planner chooses actual cuts.
    const shared = [row.top, ...common.map(c => c.top), end];
    if (withNotes || cells.length > 1 && shared.some((value,i) => i > 0 && value - shared[i-1]! > capacity * .85)) {
      // The initial part includes the table's margin and any repeating
      // headers: don't introduce a page break between header and first row.
      const startCut = cuts.find(c => c.pos === row.pos) ?? (index === headerRows.length ? cuts[0] : undefined);
      if (startCut) {
        const tail = Math.max(0,end-driver.end);
        startCut.cellFlows = cells.map(cell => ({
          from:cell.from,to:cell.to,
          end: cell.end - startCut.top + tail,
          candidates: cell.candidates.map(c => ({ ...c, top: c.top-startCut.top })),
        }));
        return;
      }
    }
    for (const candidate of driver.candidates) {
      if (candidate.top <= row.top + .25) continue;
      const anchors: CellCut[] = [];
      let safe = true;
      for (const cell of cells) {
        if (cell.end <= candidate.top + .25) continue;
        const match = cell.candidates.find(cut => Math.abs(cut.top - candidate.top) < .25);
        if (!match) { safe = false; break; }
        anchors.push({ pos: match.pos, inline: match.inline, left: match.left, width: match.width });
      }
      if (!safe || !anchors.length) continue;
      // The driver supplies the monotonically increasing model position.
      cuts.push({ pos: candidate.pos, top: candidate.top, insideRow: true, inline: candidate.inline,
        ...(cells.length > 1 ? { cellCuts: anchors } : {}) });
    }
  });
  cuts.sort((a, b) => a.top - b.top || a.pos - b.pos);
  const ordered = cuts.filter((cut, index) => index === 0 || cut.top > cuts[index - 1]!.top + 0.1 && cut.pos > cuts[index - 1]!.pos);
  const parts = ordered.map((cut, index): Part => ({ pos: cut.pos, height: (ordered[index + 1]?.top ?? total) - cut.top, insideRow: cut.insideRow, inline: cut.inline, cellCuts: cut.cellCuts, cellFlows: cut.cellFlows }));
  if (parts.some(row => row.height <= 0)) return undefined;
  const headerHeight = headerRows.length ? (rows[headerRows.length]?.top ?? total) - rows[0]!.top : 0;
  // A very tall header would crowd out its related data on each continuation.
  const repeat = headerHeight > 0 && headerHeight < capacity / 2 && rows[headerRows.length]?.startsGroup;
  return { parts, table: {
    columns: map.width,
    headerHeight: repeat ? headerHeight : 0,
    headerPositions: repeat ? rows.slice(0, headerRows.length).map(row => row.pos) : [],
    headerKey: repeat ? JSON.stringify(headerRows.map(row => row.toJSON())) : '',
  } };
}

function repeatTableHeader(view: EditorView, positions: number[]): HTMLTableElement | null {
  if (!positions.length) return null;
  const first = view.nodeDOM(positions[0]!);
  if (!(first instanceof HTMLTableRowElement)) return null;
  const document = view.dom.ownerDocument;
  const table = document.createElement('table');
  table.className = 'page-preview-repeated-header';
  const source = first.closest('table');
  const columns = source?.querySelector(':scope > colgroup');
  if (columns) table.append(columns.cloneNode(true));
  const header = table.createTHead();
  for (const pos of positions) {
    const row = view.nodeDOM(pos);
    if (!(row instanceof HTMLTableRowElement)) return null;
    const clone = row.cloneNode(true) as HTMLTableRowElement;
    clone.querySelectorAll('.ProseMirror-widget, .collaboration-carets__caret').forEach(item => item.remove());
    clone.querySelectorAll('[id]').forEach(item => item.removeAttribute('id'));
    header.append(clone);
  }
  table.inert = true;
  return table;
}

function decoration(pos: number, height: number, id: string, content: { top: number; bottom: number; header: string; footer: string; headerAlign: string; footerAlign: string; headerNumber:number;footerNumber:number;total:number;headerDesign?:RunningDesign;footerDesign?:RunningDesign;headerPlain:string;footerPlain:string;headerLabel:string;footerLabel:string;headerDistance:number;footerDistance:number; inline: boolean; insideRow?: boolean; table?: TableContinuation; multiCell?: CellCut; primary?: boolean }) {
  return Decoration.widget(pos, view => {
    const document = view.dom.ownerDocument;
    const tag = content.inline ? 'span' : 'div';
    const node = document.createElement(tag);
    node.className = `page-preview-spacer${content.inline ? ' page-preview-line' : ''}`;
    node.dataset.pageLayoutWidget = '';
    node.style.height = `${height}px`;
    node.setAttribute('aria-hidden', 'true');
    const footer = document.createElement(tag);
    footer.className = 'page-preview-running-text';
    fillRunningRegion(footer,content.footerPlain,content.footerDesign,content.footerLabel,content.footerNumber,content.total);
    footer.style.alignContent='end';footer.style.paddingBottom=content.footerDistance+'mm';
    footer.style.justifyContent = content.footerAlign === 'left' ? 'start' : content.footerAlign === 'right' ? 'end' : 'center';
    footer.style.bottom = `${content.top + gap}px`;
    footer.style.height = `${content.bottom}px`;
    const gutter = document.createElement(tag);
    gutter.className = 'page-preview-gap';
    gutter.style.bottom = `${content.top}px`;
    gutter.style.height = `${gap}px`;
    const header = document.createElement(tag);
    header.className = 'page-preview-running-text';
    fillRunningRegion(header,content.headerPlain,content.headerDesign,content.headerLabel,content.headerNumber,content.total);
    header.style.alignContent='start';header.style.paddingTop=content.headerDistance+'mm';
    header.style.justifyContent = content.headerAlign === 'left' ? 'start' : content.headerAlign === 'right' ? 'end' : 'center';
    header.style.bottom = '0';
    header.style.height = `${content.top}px`;
    node.append(footer, gutter, header);
    if (content.insideRow) {
      const container = document.createElement(tag);
      container.className = 'page-preview-inner-row';
      container.dataset.pageLayoutWidget = '';
      container.setAttribute('aria-hidden', 'true');
      if (content.multiCell) {
        container.classList.add('page-preview-multi-cell');
        container.style.position = 'relative';
        container.dataset.cellCutPadding = String(content.multiCell.padding ?? 0);
        container.style.height = (height + (content.table?.headerHeight ?? 0) + (content.multiCell.padding ?? 0)) + 'px';
        if (content.primary) {
          node.style.position = 'absolute';
          node.style.left = content.multiCell.left + 'px';
          node.style.top = (content.multiCell.padding ?? 0) + 'px';
          node.style.width = content.multiCell.width + 'px';
          container.append(node);
          const repeated = content.table && repeatTableHeader(view, content.table.headerPositions);
          if (repeated) {
            repeated.style.position = 'absolute';
            repeated.style.top = (height + (content.multiCell.padding ?? 0)) + 'px';
            repeated.style.left = content.multiCell.left + 'px';
            repeated.style.width = content.multiCell.width + 'px';
            container.append(repeated);
          }
        }
      } else {
        container.append(node);
        if (content.table) {
          const repeated = repeatTableHeader(view, content.table.headerPositions);
          if (repeated) container.append(repeated);
        }
      }
      return container;
    }
    if (content.table) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      row.className = 'page-preview-table-row';
      row.dataset.pageLayoutWidget = '';
      row.setAttribute('aria-hidden', 'true');
      cell.colSpan = content.table.columns;
      cell.append(node);
      const repeated = repeatTableHeader(view, content.table.headerPositions);
      if (repeated) cell.append(repeated);
      row.append(cell);
      return row;
    }
    return node;
  }, { side: 1, key: id, ignoreSelection: true, marks: [] });
}

type PrintFrame = { top: number; height: number; width: number; paddingTop: number; paddingBottom: number; left: number; right: number };
type PageProjection = {doc:DocumentNode; plan:ReturnType<typeof planPages>; frames:PrintFrame[]; headingPages:Map<number,number>; printNames:string[]; named:boolean;color:string };
const printProjections = new WeakMap<Editor,PageProjection>();
export function readPrintProjection(editor:Editor) {
  const projection=printProjections.get(editor);
  return projection?.doc===editor.state.doc ? projection : undefined;
}

export function useEditorPagination(editor: Editor | null, layout: PageLayout, zoom: number, enabled: boolean) {
  const [pagination, setPagination] = useState<{ count: number; last: RunningPageText | null; pages: ReturnType<typeof planPages>['pages']; frames: Array<{ top: number; height: number; width: number; paddingTop: number; paddingBottom: number; left: number; right: number }> }>({ count: 1, last: null, pages: [], frames: [] });
  const contentDoc = editor?.state.doc;
  const presentation = useMemo(() => sectionPresentation(contentDoc, layout), [contentDoc, layout]);
  useLayoutEffect(() => {
    setPagination({ count: 1, last: null, pages: [], frames: [] });
    if (!editor || editor.isDestroyed) return;
    const view = editor.view;
    const paper = view.dom.closest<HTMLElement>('.document-paper');
    if (!paper) return;
    let frame = 0;
    let signature = '';
    let measurements = new WeakMap<DocumentNode, { pos: number; width: number; capacity: number; block: Block }>();
    function recalculate() {
      frame = 0;
      if (!paper || editor!.isDestroyed || view.composing || !view.dom.clientWidth) return;
      const started = performance.now();
      const { doc } = view.state;
      const footnotes = listFootnotes(doc);
      const hasReferences = footnotes.length > 0 || Array.from({length:doc.childCount},(_,i)=>doc.child(i)).some(node=>node.type.name==='documentToc');
      let hasFixedImages=false;doc.descendants(node=>{if(node.type.name==='inlineImage'&&node.attrs.imageLayout==='fixed')hasFixedImages=true;});
      if (!enabled && !hasReferences&&!hasFixedImages&&!layout.pdfWatermark) return;
      const geometry = sectionPresentation(doc, layout);
      const capacity = capacityOf(geometry.first);
      const blocks: Block[] = [];
      let noteIndex=0;
      const font = getComputedStyle(view.dom).fontFamily;
      let measured = 0;
      // Pageless keeps a physical print plan locally, measured with the real
      // paper width in the same frame; no screen page widgets are dispatched.
      const originalPaged=paper.dataset.paged;
      if (!enabled) paper.dataset.paged='true';
      paper.classList.add('measuring-page-layout');
      try {
        doc.forEach((node, pos) => {
          const page = geometry.layouts.get(pos)!;
          const contentHeight = capacityOf(page.size);
          const contentWidth = page.size.width - page.size.left - page.size.right;
          // listFootnotes is in document order; consume each reference once
          // instead of scanning all references for every top-level block.
          while(noteIndex<footnotes.length&&footnotes[noteIndex]!.pos<pos)noteIndex++;
          const noteStart=noteIndex;
          while(noteIndex<footnotes.length&&footnotes[noteIndex]!.pos<pos+node.nodeSize)noteIndex++;
          const blockNotes=footnotes.slice(noteStart,noteIndex);
          const cached = blockNotes.length ? undefined : measurements.get(node);
          if (cached && node.type.name !== 'sectionBreak' && node.type.name !== 'documentToc' && cached.width === contentWidth && cached.capacity === contentHeight) {
            const { block } = cached;
            const offset = pos - cached.pos;
            blocks.push(shiftMeasuredBlock(block,offset));
            return;
          }
          // DOM resolution is necessary only for uncached blocks. Looking up
          // every unchanged node repeatedly scans the view's child descriptors.
          const element = view.nodeDOM(pos);
          if (!(element instanceof HTMLElement)) return;
          measured++;
          const blockStyle = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          const marginTop = parseFloat(blockStyle.marginTop) || 0;
          const scale = zoom / 100;
          const blockHeight = rect.height / scale + marginTop + (parseFloat(blockStyle.marginBottom) || 0);
          // Keep ordinary short blocks together. An oversized paragraph can continue at a measured text line.
          const lines = node.type.name === 'paragraph' && (blockNotes.length > 0 || blockHeight > contentHeight || (node.attrs.keepLinesTogether !== true && (node.attrs.keepLinesTogether === false || typeof node.attrs.widowControl === 'boolean')))
            ? measureLines(view, element, blockHeight, rect.top, marginTop, scale) : undefined;
          const measuredNotes=blockNotes.map(note=>measureFootnote(note.node,note.pos,note.number,contentWidth,view.dom.ownerDocument,font));
          const containerParts=blockNotes.length&&['bulletList','orderedList','taskList','blockquote'].includes(node.type.name)?measureContainer(view,node,pos,blockHeight,rect.top,marginTop,scale,contentHeight,measuredNotes):undefined;
          const rows = node.type.name === 'table' && (blockNotes.length > 0 || blockHeight > contentHeight || Array.from({ length: node.childCount }, (_, i) => node.child(i)).some(row => row.attrs.splitAcrossPages === true)) ? measureRows(view, node, pos, blockHeight, rect.top, marginTop, scale, contentHeight, blockNotes.length > 0) : undefined;
          const section = node.type.name === 'sectionBreak'
            ? { kind: node.attrs.kind as SectionBreakKind, overrides: readSectionOverrides(node.attrs), metrics: page.boundary } : undefined;
          const block: Block = {
            pos, end: pos + node.nodeSize, height: blockHeight, pageBreak: node.type.name === 'pageBreak', section,
            notes: measuredNotes,
            keepWithNext: node.attrs.keepWithNext ?? node.type.name === 'heading',
            pageBreakBefore: node.attrs.pageBreakBefore === true,
            widowControl: node.attrs.widowControl ?? undefined,
            ...(rows ?? { parts: containerParts??lines }),
          };
          measurements.set(node, { pos, width: contentWidth, capacity: contentHeight, block });
          blocks.push(block);
        });
      } finally {
        paper.classList.remove('measuring-page-layout');
        if (!enabled) { if(originalPaged===undefined)delete paper.dataset.paged;else paper.dataset.paged=originalPaged; }
      }
      const plan = planPages(blocks, capacity, doc.content.size, layout, geometry.first);
      const headingPages = new Map<number, number>();
      const boundaryPositions=plan.breaks.map(boundary=>boundary.pos).sort((a,b)=>a-b);
      doc.descendants((node, pos) => {
        if (node.type.name === 'heading') {
          const index = pageBoundaryIndex(boundaryPositions,pos);
          headingPages.set(pos, plan.pages[Math.min(index, plan.pages.length - 1)]?.number ?? 1);
        }
      });
      if (enabled) publishTocPages(editor!, doc, headingPages);
      const frames: typeof pagination.frames = [];
      let top = 0;
      const decorations = plan.breaks.flatMap(({ pos, used, remaining, noteHeight, inline, insideRow, cellCuts, table, closing, opening, before, after }, index) => {
        const paddingBottom = before!.bottom, paddingTop = after!.top;
        const height = before!.top + used + remaining + paddingBottom;
        frames.push({ top, height, width: before!.width, paddingTop:before!.top, paddingBottom:before!.bottom, left:before!.left, right:before!.right });
        top += height + gap;
        const spacer = remaining + noteHeight + paddingBottom + gap + paddingTop;
        const currentPage = plan.pages[index]!, nextPage = plan.pages[index + 1]!;
        const currentText = resolveRunningPage(currentPage.running, index + 1, currentPage.number, currentPage.first, plan.pages.length);
        const nextText = resolveRunningPage(nextPage.running, index + 2, nextPage.number, nextPage.first, plan.pages.length);
        const footerText = [currentText.footer, currentText.position === 'footer' ? currentText.label : ''].filter(Boolean).join(' · ');
        const headerText = [nextText.header, nextText.position === 'header' ? nextText.label : ''].filter(Boolean).join(' · ');
        const footerAlign = currentText.position === 'footer' && currentText.label ? currentText.align : currentText.footerDesign?.align??'center';
        const headerAlign = nextText.position === 'header' && nextText.label ? nextText.align : nextText.headerDesign?.align??'center';
        const runningContent={headerNumber:nextPage.number,footerNumber:currentPage.number,total:plan.pages.length,headerDesign:nextText.headerDesign,footerDesign:currentText.footerDesign,headerPlain:nextText.header,footerPlain:currentText.footer,headerLabel:nextText.position==='header'?nextText.label:'',footerLabel:currentText.position==='footer'?currentText.label:'',headerDistance:runningOffset(nextText.headerDistance,paddingTop/pixelsPerMillimeter),footerDistance:runningOffset(currentText.footerDistance,paddingBottom/pixelsPerMillimeter)};
        const identity = JSON.stringify([index,runningContent,pos, inline, insideRow, cellCuts, table?.columns, table?.headerKey, spacer, paddingTop, paddingBottom, footerText, headerText, footerAlign, headerAlign]);
        const content = { ...runningContent, top: paddingTop, bottom: paddingBottom, header: headerText, footer: footerText, headerAlign, footerAlign, inline, insideRow, table };
        return cellCuts?.length
          ? cellCuts.map((cut, cellIndex) => decoration(cut.pos, spacer, identity + ':' + cellIndex, { ...content, inline: cut.inline, multiCell: cut, primary: cellIndex === 0 }))
          : [decoration(pos, spacer, identity, content)];
      });
      const last = plan.metrics!;
      frames.push({ top, height: last.top + plan.used + plan.remaining + last.bottom, width: last.width, paddingTop:last.top,paddingBottom:last.bottom,left:last.left,right:last.right });
      printProjections.set(editor!,{doc,plan,frames,headingPages,printNames:geometry.printNames,named:geometry.printLayouts.length>1,color:layout.color});
      if (!enabled) return;
      const tail = Math.round((plan.remaining + (plan.pages.at(-1)?.noteHeight ?? 0)) * 10) / 10;
      const nextSignature = JSON.stringify([tail, plan.pages, frames, ...decorations.map(item => item.spec.key)]);
      if (performance.getEntriesByName('converge:pagination').length >= 32) performance.clearMeasures('converge:pagination');
      performance.measure('converge:pagination', { start: started, detail: { blocks: blocks.length, measured, pages: frames.length } });
      if (nextSignature === signature) return;
      signature = nextSignature;
      // The blank part of the final page belongs outside contenteditable so it
      // cannot become a browser Home/End or selection endpoint.
      paper.style.setProperty('--page-preview-tail', `${tail}px`);
      paper.style.setProperty('--page-preview-bottom', `${last.bottom}px`);
      view.dispatch(view.state.tr.setMeta(key, DecorationSet.create(doc, decorations)).setMeta('addToHistory', false));
      setPagination({ count: plan.breaks.length + 1, last: plan.last, pages: plan.pages, frames });
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(recalculate);
    }
    function invalidateMeasurements() {
      measurements = new WeakMap();
      schedule();
    }
    const plugin = new Plugin({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, previous) => transaction.getMeta(key) ?? previous.map(transaction.mapping, transaction.doc),
      },
      props: { decorations: state => key.getState(state) },
      view: () => ({ update: (current, previous) => { if (current.state.doc !== previous.doc) schedule(); } }),
    });
    editor.registerPlugin(plugin);
    const observer = new ResizeObserver(schedule);
    if (enabled) observer.observe(view.dom);
    view.dom.addEventListener('load', invalidateMeasurements, true);
    view.dom.addEventListener('converge-tab-layout', invalidateMeasurements);
    view.dom.addEventListener('compositionend', schedule);
    document.fonts.addEventListener('loadingdone', invalidateMeasurements);
    document.addEventListener('converge-web-font-ready', invalidateMeasurements);
    window.addEventListener('resize', invalidateMeasurements);
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (!editor.isDestroyed) publishTocPages(editor, editor.state.doc);
      printProjections.delete(editor);
      view.dom.removeEventListener('load', invalidateMeasurements, true);
      view.dom.removeEventListener('converge-tab-layout', invalidateMeasurements);
      view.dom.removeEventListener('compositionend', schedule);
      document.fonts.removeEventListener('loadingdone', invalidateMeasurements);
      document.removeEventListener('converge-web-font-ready', invalidateMeasurements);
      window.removeEventListener('resize', invalidateMeasurements);
      paper.style.removeProperty('--page-preview-tail');
      paper.style.removeProperty('--page-preview-bottom');
      if (!editor.isDestroyed) editor.unregisterPlugin(key);
    };
  }, [editor, enabled, zoom, layout]);
  return { count: pagination.count, last: pagination.last ?? layout, pages: pagination.pages, frames: pagination.frames, presentation };
}
