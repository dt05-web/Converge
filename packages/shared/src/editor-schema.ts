import katex from 'katex';
import {decodeNativeWordStyles} from './word-named-style';
import {CitationEntry,CitationInline,CitationBibliography,readCitationBibliography,readCitationAnchor,readCitationEntry} from './citations';
import { Extension, Mark, Node, getSchema, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskList,TaskItem } from '@tiptap/extension-list';
import { TextStyleKit } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import { TableKit } from '@tiptap/extension-table';
import { RUNNING_OPTIONS, isSectionBreakKind, readSectionOverrides, sectionBreakLabel, validateSectionBreak } from './page-layout';
import { Bookmark, isBookmarkId, isBookmarkLabel, isBookmarkLink } from './bookmarks';
import { Footnote, FootnoteParagraphBreak, isFootnoteId } from './footnotes';
import { TableAppearance, validateTableAppearance } from './table-appearance';
import { DocumentTab, TabStops, validTabStops } from './tab-stops';
import { assetReference, assetImageUrl } from './asset-reference';
import { imageEditAttributes, imageEditData, imageBlockStyle, readImageEdit } from './image-edit';
import { imageLayoutAttributes, readImageLayout, isInlineImageLayout, imageMargins, readFixedImageAnchor } from './image-layout';
import { DrawingBlock, ChartBlock, parseVisual } from './visual-objects';
import { ChartTableSource,isChartTableId } from './chart-source';
import {SmartChip,readChip} from './smart-chips';
import {DocumentPane,readPane,validatePanes} from './document-panes';

// The default catalogue is available without network access. The browser may
// additionally expose installed families on explicit permission; a single
// validated CSS family name is safe to persist across peers.
export const EDITOR_FONTS = ['Be Vietnam Pro', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Tahoma', 'Courier New', 'Calibri', 'Cambria', 'Aptos', 'Aptos Display', 'Arial Black', 'Arial Narrow', 'Book Antiqua', 'Bookman Old Style', 'Century', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Franklin Gothic Medium', 'Garamond', 'Impact', 'Lucida Console', 'Lucida Sans Unicode', 'Palatino Linotype', 'Segoe UI', 'Segoe UI Symbol', 'Trebuchet MS', 'Helvetica', 'Helvetica Neue', 'Menlo', 'Monaco', 'San Francisco', 'Noto Sans', 'Noto Serif', 'Roboto', 'Roboto Mono', 'Open Sans', 'Lato', 'Montserrat', 'Inter', 'Source Sans 3', 'Source Serif 4', 'Merriweather', 'Nunito', 'Poppins', 'Quicksand', 'Playfair Display', 'Libre Baskerville', 'Oswald', 'Raleway', 'Ubuntu', 'Fira Sans', 'Fira Code', 'IBM Plex Sans', 'IBM Plex Mono', 'Dancing Script', 'Lora', 'PT Sans', 'PT Serif', 'DM Sans', 'Work Sans', 'EB Garamond'] as const;
export function safeFontFamily(value:unknown):string|null{
 if(typeof value!=='string'||value.length>100)return null;
 const family=value.trim().replace(/^(['"])(.*)\1$/u,'$2').trim();
 if(!family||family.length>80||!/[\p{L}\p{N}]/u.test(family)||!/^[-\p{L}\p{N}\p{M} ._]+$/u.test(family)||/^(inherit|initial|unset|revert|revert-layer|default)$/i.test(family))return null;
 return EDITOR_FONTS.find(f=>f.toLowerCase()===family.toLowerCase())??family;
}
export const EDITOR_FONT_SIZES = ['12', '14', '16', '18', '20', '24', '28', '32', '36', '48'] as const;

export function isSafeLink(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (isBookmarkLink(value)) return true;
  try { return ['https:', 'http:', 'mailto:'].includes(new URL(value).protocol); } catch { return false; }
}

// Browsers can expand a fragment href into an absolute URL when writing HTML to the clipboard.
const DocumentLink = Link.extend({
  addAttributes() {
    return { ...this.parent?.(), href: {
      default: null,
      parseHTML(element) {
        const bookmark = element.getAttribute('data-bookmark-link');
        return isBookmarkLink(bookmark) ? bookmark : element.getAttribute('href');
      },
    } };
  },
  parseHTML() {
    return [{
      tag: 'a[data-bookmark-link]',
      priority: 51,
      getAttrs: element => isBookmarkLink(element.getAttribute('data-bookmark-link')) ? {} : false,
    }, ...(this.parent?.() ?? [])];
  },
  renderHTML(props) {
    const { HTMLAttributes } = props;
    return this.parent!(isBookmarkLink(HTMLAttributes.href)
      ? { ...props, HTMLAttributes: { ...HTMLAttributes, target: '_self', 'data-bookmark-link': HTMLAttributes.href } }
      : props);
  },
});

export function isSafeColor(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (/^#[\da-f]{3,4}(?:[\da-f]{3,4})?$/i.test(value)) return true;
  if (['black', 'white', 'red', 'blue', 'green', 'orange', 'yellow', 'purple', 'gray', 'grey', 'transparent'].includes(value.toLowerCase())) return true;
  const rgb = value.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0(?:\.\d+)?|1(?:\.0+)?))?\s*\)$/);
  return !!rgb && rgb.slice(1, 4).every((component) => Number(component) <= 255);
}


// Block attributes, rather than inline marks, ensure spacing survives empty
// paragraphs, export and Yjs synchronization.
const blockStyles = {
  paragraphLineHeight: { css: 'line-height', min: 1, max: 3, unit: '' },
  spaceBefore: { css: 'margin-top', min: 0, max: 96, unit: 'px' },
  spaceAfter: { css: 'margin-bottom', min: 0, max: 96, unit: 'px' },
  indentLeft: { css: 'margin-left', min: 0, max: 384, unit: 'px' },
  indentRight: { css: 'margin-right', min: 0, max: 384, unit: 'px' },
  indentFirst: { css: 'text-indent', min: -192, max: 192, unit: 'px' },
  paragraphPadding: { css: 'padding', min: 0, max: 48, unit: 'px' },
} as const;
const blockFlow = {
  pageBreakBefore: 'data-page-break-before',
  keepWithNext: 'data-keep-with-next',
  keepLinesTogether: 'data-keep-lines-together',
  widowControl: 'data-widow-control',
} as const;
function validBlockValue(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
// Mutually exclusive positions share one CRDT formatting key. Concurrent
// changes to a single range cannot produce two incompatible marks.
const ScriptPosition = Mark.create({
  name: 'scriptPosition',
  addAttributes() { return { position: { default: 'super', rendered: false } }; },
  parseHTML: () => [
    { tag: 'sup', attrs: { position: 'super' } },
    { tag: 'sub', attrs: { position: 'sub' } },
    { style: 'vertical-align=super', attrs: { position: 'super' } },
    { style: 'vertical-align=sub', attrs: { position: 'sub' } },
  ],
  renderHTML: ({ mark }) => [mark.attrs.position === 'sub' ? 'sub' : 'sup', 0],
});
const listStyles = {bulletList:['disc','circle','square'],orderedList:['decimal','lower-alpha','upper-alpha','lower-roman','upper-roman']} as const;
export const PARAGRAPH_BORDER_SIDES=['top','right','bottom','left'] as const;
export function paragraphBorderSides(value:unknown):string[]{
 if(value==='all')return [...PARAGRAPH_BORDER_SIDES];
 if(typeof value!=='string')return [];
 const sides=value.split(',');
 return sides.length>0&&sides.length<=4&&new Set(sides).size===sides.length&&sides.every(v=>(PARAGRAPH_BORDER_SIDES as readonly string[]).includes(v))?sides:[];
}
export function validBulletGlyph(value:unknown):value is string{
 return typeof value==='string'&&[...value].length>=1&&[...value].length<=8&&/^[\p{L}\p{N}\p{S}\p{P}\p{M}\uFE0F\u200D]+$/u.test(value);
}
const ListAppearance=Extension.create({
 name:'listAppearance',
 addGlobalAttributes(){
   return (['bulletList','orderedList'] as const).map(type=>({types:[type],attributes:{
     ...(type==='bulletList'?{bulletGlyph:{default:null,parseHTML:(el:HTMLElement)=>validBulletGlyph(el.dataset.bulletGlyph)?el.dataset.bulletGlyph:null,renderHTML:(a:Record<string,unknown>)=>validBulletGlyph(a.bulletGlyph)?{'data-bullet-glyph':a.bulletGlyph,style:'list-style-type: "'+[...a.bulletGlyph].map(c=>'\\'+c.codePointAt(0)!.toString(16)+' ').join('')+' "'}:{} }}:{}),
     ...(type==='orderedList'?{numberingMode:{default:null,parseHTML:(el:HTMLElement)=>el.dataset.numberingMode==='compound'?'compound':null,renderHTML:(a:Record<string,unknown>)=>({...a.numberingMode==='compound'?{'data-numbering-mode':'compound'}:{},style:'--converge-outline-start: '+(Number.isInteger(a.start)&&Number(a.start)>=1&&Number(a.start)<=99999?Number(a.start)-1:0)})}}:{}),
     listStyle:{default:null,parseHTML:(el:HTMLElement)=>{const value=el.style.listStyleType;return (listStyles[type] as readonly string[]).includes(value)?value:null;},
       renderHTML:(attrs:Record<string,unknown>)=>typeof attrs.listStyle==='string'&&(listStyles[type] as readonly string[]).includes(attrs.listStyle)?{style:'list-style-type: '+attrs.listStyle}:{}}
   }}));
 }
});
const ParagraphLayout = Extension.create({
  name: 'paragraphLayout',
  addGlobalAttributes() {
    const spacingAttributes = Object.entries(blockStyles).map(([key, spec]) => [key, {
      default: null,
      parseHTML: (element: HTMLElement) => {
        const raw = element.style.getPropertyValue(spec.css).trim();
        if (!raw || (spec.unit && !raw.endsWith(spec.unit))) return null;
        const value = Number(spec.unit ? raw.slice(0, -spec.unit.length) : raw);
        return validBlockValue(value, spec.min, spec.max) ? value : null;
      },
      renderHTML: (attributes: Record<string, unknown>) => validBlockValue(attributes[key], spec.min, spec.max)
        ? { style: spec.css + ': ' + attributes[key] + spec.unit } : {},
    }]);
    const flowAttributes = Object.entries(blockFlow).map(([key, attr]) => [key, {
      default: null,
      parseHTML(element: HTMLElement) {
        const value = element.getAttribute(attr);
        return value === 'true' ? true : value === 'false' ? false : null;
      },
      renderHTML: (attributes: Record<string, unknown>) => typeof attributes[key] === 'boolean' ? { [attr]: String(attributes[key]) } : {},
    }]);
    const appearance = {
      paragraphBackground: { default:null, parseHTML:(el:HTMLElement)=>/^#[0-9a-f]{6}$/i.test(el.dataset.paragraphBackground??'')?el.dataset.paragraphBackground:null, renderHTML:(a:Record<string,unknown>)=>typeof a.paragraphBackground==='string'&&/^#[0-9a-f]{6}$/i.test(a.paragraphBackground)?{'data-paragraph-background':a.paragraphBackground,style:'background-color: '+a.paragraphBackground}:{} },
      paragraphBorderColor: {default:null,parseHTML:(el:HTMLElement)=>/^#[0-9a-f]{6}$/i.test(el.dataset.paragraphBorderColor??'')?el.dataset.paragraphBorderColor:null,renderHTML:(a:Record<string,unknown>)=>typeof a.paragraphBorderColor==='string'&&/^#[0-9a-f]{6}$/i.test(a.paragraphBorderColor)?{'data-paragraph-border-color':a.paragraphBorderColor}:{}},
      paragraphBorderWidth: {default:null,parseHTML:(el:HTMLElement)=>{const raw=el.dataset.paragraphBorderWidth;if(!raw)return null;const v=Number(raw);return validBlockValue(v,0,8)?v:null;},renderHTML:(a:Record<string,unknown>)=>validBlockValue(a.paragraphBorderWidth,0,8)&&a.paragraphBorderWidth>0?{'data-paragraph-border-width':String(a.paragraphBorderWidth)}:{}},
      paragraphBorderStyle: {default:null,parseHTML:(el:HTMLElement)=>['solid','dashed','dotted','double'].includes(el.dataset.paragraphBorderStyle??'')?el.dataset.paragraphBorderStyle:null,renderHTML:(a:Record<string,unknown>)=>['solid','dashed','dotted','double'].includes(String(a.paragraphBorderStyle))?{'data-paragraph-border-style':String(a.paragraphBorderStyle)}:{}},
      paragraphBorderSides: {default:null,parseHTML:(el:HTMLElement)=>paragraphBorderSides(el.dataset.paragraphBorderSides).length?el.dataset.paragraphBorderSides:null,renderHTML:(a:Record<string,unknown>)=>{
        if(!validBlockValue(a.paragraphBorderWidth,0,8)||a.paragraphBorderWidth===0)return {};
        const sides=paragraphBorderSides(a.paragraphBorderSides);if(!sides.length)return {};
        const style=['solid','dashed','dotted','double'].includes(String(a.paragraphBorderStyle))?String(a.paragraphBorderStyle):'solid';
        const color=typeof a.paragraphBorderColor==='string'&&/^#[0-9a-f]{6}$/i.test(a.paragraphBorderColor)?a.paragraphBorderColor:'#000000';
        return {'data-paragraph-border-sides':String(a.paragraphBorderSides),style:sides.map(side=>'border-'+side+': '+a.paragraphBorderWidth+'px '+style+' '+color).join('; ')};
      }},
      wordStyleChain:{default:null,parseHTML:(el:HTMLElement)=>decodeNativeWordStyles(el.dataset.wordStyleChain)?el.dataset.wordStyleChain:null,renderHTML:(a:Record<string,unknown>)=>decodeNativeWordStyles(a.wordStyleChain)?{'data-word-style-chain':String(a.wordStyleChain)}:{}},
      paragraphKind:{default:null,parseHTML:(el:HTMLElement)=>['title','subtitle'].includes(el.dataset.paragraphKind??'')?el.dataset.paragraphKind:null,renderHTML:(a:Record<string,unknown>)=>['title','subtitle'].includes(String(a.paragraphKind))?{'data-paragraph-kind':String(a.paragraphKind)}:{}},
    };
    return [{ types: ['paragraph', 'heading'], attributes: { ...Object.fromEntries([...spacingAttributes, ...flowAttributes]), ...appearance } }];
  },
});

export const MAX_EMBEDDED_IMAGE_BYTES = 120_000;
export function isSafeEmbeddedImage(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_EMBEDDED_IMAGE_BYTES / 3) * 4 + 32) return false;
  // Raster only; no SVG, HTML, arbitrary network or blob URLs.
  return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
const EmbeddedImage = Node.create({
  name: 'embeddedImage', group: 'block', atom: true, draggable: true, selectable: true,
  addAttributes() {
    return {
      src: { default: null, parseHTML: element => isSafeEmbeddedImage(element.getAttribute('src')) ? element.getAttribute('src') : null },
      ...imageEditAttributes(),
      ...imageLayoutAttributes(),
      assetPending: { default: null, rendered: false, parseHTML: element=>element.getAttribute('data-asset-pending')==='true'?true:null },
      assetId: { default: null, rendered: false, parseHTML: element=>element.getAttribute('data-asset-id') },
      assetDocumentId: { default: null, rendered: false, parseHTML: element=>element.getAttribute('data-asset-document-id') },
      alt: { default: '', parseHTML: element => element.getAttribute('alt') || '' },
      width: { default: 100, parseHTML: element => Number(element.getAttribute('data-width')) || 100 },
      alignment: { default: 'center', parseHTML: element => element.getAttribute('data-alignment') || 'center' },
    };
  },
  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: element => {
      if((this.name==='inlineImage')!==isInlineImageLayout(element.getAttribute('data-image-layout')))return false;
      const src=element.getAttribute('src'), assetId=element.getAttribute('data-asset-id'), assetDocumentId=element.getAttribute('data-asset-document-id');
      if(assetId!==null || assetDocumentId!==null) return assetReference({assetId,assetDocumentId,src:null}) && !isSafeEmbeddedImage(src) ? {} : false;
      return isSafeEmbeddedImage(src) ? {} : false;
    } }];
  },
  renderHTML({ node }) {
    const { src, alt, width, alignment } = node.attrs;
    const ref=assetReference(node.attrs);
    return ['img', {
      src: ref ? assetImageUrl(ref) : isSafeEmbeddedImage(src) ? src : '',
      ...(ref?{'data-asset-id':ref.assetId,'data-asset-document-id':ref.assetDocumentId}:{}),
      ...(node.attrs.assetPending===true?{'data-asset-pending':'true'}:{}),
      alt: typeof alt === 'string' ? alt : '',
      'data-width': width, 'data-alignment': alignment,
      'data-image-edit': JSON.stringify(imageEditData(node.attrs)),
      'data-caption': readImageLayout(node.attrs).caption,
      'data-image-margin': readImageLayout(node.attrs).margin,
      'data-image-margins': JSON.stringify(imageMargins(node.attrs)),
      'data-image-layout': readImageLayout(node.attrs).layout,
      ...(node.attrs.imageLayout==='fixed'?{'data-image-fixed':JSON.stringify(readFixedImageAnchor(node.attrs))}:{}),
      style: imageBlockStyle(node.attrs),
    }];
  },
});
const InlineImage=EmbeddedImage.extend({name:'inlineImage',group:'inline',inline:true,marks:''});
const PageBreak = Node.create({
  name: 'pageBreak', group: 'block', atom: true, selectable: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: () => ['div', { 'data-page-break': 'true', class: 'document-page-break', 'aria-label': 'Ngắt trang' }],
});

// A region is a single ordered flow, not a table or independent text boxes.
// Column breaks belong to that flow and cannot occur outside a region.
const ColumnBreak=Node.create({
 name:'columnBreak',atom:true,selectable:true,
 parseHTML:()=>[{tag:'div[data-column-break]'}],
 renderHTML:()=>['div',{'data-column-break':'true',class:'document-column-break','aria-label':'Ngắt cột'}],
});
const ColumnRegion=Node.create({
 name:'columnRegion',group:'columnFlow',content:'(paragraph | heading | columnBreak)+',defining:true,isolating:true,
 addAttributes(){return {count:{default:2,rendered:false},gap:{default:12,rendered:false},separator:{default:false,rendered:false}};},
 parseHTML:()=>[{tag:'div[data-column-region]',getAttrs(element){
  const count=Number(element.getAttribute('data-column-count')),gap=Number(element.getAttribute('data-column-gap')),separator=element.getAttribute('data-column-separator')==='true';
  return Number.isInteger(count)&&count>=2&&count<=3&&Number.isFinite(gap)&&gap>=4&&gap<=30?{count,gap,separator}:false;
 }}],
 renderHTML({node}){const {count,gap,separator}=node.attrs;return ['div',{'data-column-region':'true','data-column-count':String(count),'data-column-gap':String(gap),'data-column-separator':String(separator),class:'document-column-region',style:'column-count:'+count+';column-gap:'+gap+'mm;column-rule:'+(separator?'1px solid #9aa0a6':'none')+';column-fill:balance'},0];},
});

const DocumentRoot = Node.create({
  name: 'doc', topNode: true, content: '(block | sectionBoundary | columnFlow)+ | documentPane+',
  renderHTML:()=>['div',{'data-pane-body':'true'},0],
});

const SectionBreak = Node.create({
  name: 'sectionBreak', group: 'sectionBoundary', atom: true, selectable: true,
  addAttributes() {
    return {
      kind: { default: 'continuous', rendered: false },
      header: { default: null, rendered: false },
      footer: { default: null, rendered: false },
      numbers: { default: null, rendered: false },
      geometry: { default: null, rendered: false },
      ...Object.fromEntries(RUNNING_OPTIONS.map(key => [key, { default: null, rendered: false }])),
    };
  },
  parseHTML: () => [{
    tag: 'div[data-section-break]',
    getAttrs(element) {
      const kind = element.getAttribute('data-section-break');
      if (!isSectionBreakKind(kind)) return false;
      const numbers = element.getAttribute('data-section-numbers');
      let geometry: unknown;
      try { geometry = JSON.parse(element.getAttribute('data-section-geometry') ?? 'null'); } catch { geometry = null; }
      let running: Record<string, unknown> = {};
      try { const parsed = JSON.parse(element.getAttribute('data-section-running') ?? '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) running = parsed; } catch { /* ignore invalid HTML */ }
      return { kind, ...readSectionOverrides({
        ...running,
        header: element.getAttribute('data-section-header'),
        footer: element.getAttribute('data-section-footer'),
        numbers: numbers === 'true' ? true : numbers === 'false' ? false : null,
        geometry,
      }) };
    },
  }],
  renderHTML: ({ node }) => {
    const overrides = readSectionOverrides(node.attrs);
    const { header, footer, numbers, geometry } = overrides;
    const running = Object.fromEntries(RUNNING_OPTIONS.filter(key => overrides[key] != null).map(key => [key, overrides[key]]));
    return ['div', {
      'data-section-break': node.attrs.kind,
      'data-section-header': header ?? undefined,
      'data-section-footer': footer ?? undefined,
      'data-section-numbers': numbers === null ? undefined : String(numbers),
      'data-section-geometry': geometry ? JSON.stringify(geometry) : undefined,
      'data-section-running': Object.keys(running).length ? JSON.stringify(running) : undefined,
      class: 'document-section-break',
      'aria-label': sectionBreakLabel(node.attrs.kind),
    }];
  },
});

export function isSafeEquation(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 500 && !/[\u0000-\u001f\u007f]/.test(value);
}
export function equationHTML(value: unknown, displayMode=true): string {
  if (!isSafeEquation(value)) return '';
  return katex.renderToString(value, { displayMode, throwOnError: false, trust: false, maxExpand: 100, maxSize: 10, strict: 'ignore' });
}
export function isRenderableEquation(value:unknown):value is string {
  if(!isSafeEquation(value))return false;
  try{katex.renderToString(value,{throwOnError:true,trust:false,maxExpand:100,maxSize:10,strict:'error'});return true;}catch{return false;}
}
function makeEquationNode(inline:boolean){
  const tag=inline?'span':'div',className=inline?'document-equation-inline':'document-equation';
  return Node.create({
    name:inline?'equationInline':'equationBlock',group:inline?'inline':'block',inline,atom:true,selectable:true,
    addAttributes(){return {latex:{default:'',parseHTML:el=>el.getAttribute('data-latex')||'',rendered:false}};},
    parseHTML:()=>[{tag:tag+'[data-latex]',getAttrs:el=>isSafeEquation((el as HTMLElement).getAttribute('data-latex'))?{}:false}],
    renderHTML:({node})=>[tag,{'data-latex':node.attrs.latex,class:className},node.attrs.latex],
    renderText:({node})=>node.attrs.latex,
    addNodeView(){
      return ({node})=>{
        const dom=document.createElement(tag);dom.className=className;dom.contentEditable='false';
        const render=(current:typeof node)=>{
          dom.setAttribute('data-latex',current.attrs.latex);
          dom.setAttribute('aria-label','Phương trình '+current.attrs.latex);
          try{dom.innerHTML=equationHTML(current.attrs.latex,!inline);}catch{dom.textContent=current.attrs.latex;}
        };
        render(node);
        return {dom,update(next){if(next.type!==node.type)return false;render(next);return true;},ignoreMutation:()=>true};
      };
    }
  });
}
const EquationBlock=makeEquationNode(false),EquationInline=makeEquationNode(true);
// Local-only page projection. No page numbers or generated heading lists enter Yjs.
type TocPageProjection = { doc: import('@tiptap/pm/model').Node; pages: Map<number, number> };
const tocPages = new WeakMap<object, TocPageProjection>();
const tocListeners = new WeakMap<object, Set<() => void>>();
export function publishTocPages(editor: object, doc: TocPageProjection['doc'], pages?: Map<number, number>) {
  const previous = tocPages.get(editor);
  if (!pages) { if (!previous) return; tocPages.delete(editor); }
  else {
    if (previous?.doc === doc && previous.pages.size === pages.size && [...pages].every(([pos, number]) => previous.pages.get(pos) === number)) return;
    tocPages.set(editor, { doc, pages });
  }
  tocListeners.get(editor)?.forEach(refresh => refresh());
}
const DocumentToc = Node.create({
  name: 'documentToc', group: 'block', atom: true, selectable: true,
  addAttributes() {
    return {
      minLevel: { default: 1, parseHTML: element => Number(element.getAttribute('data-toc-min') ?? 1), renderHTML: attrs => ({ 'data-toc-min': attrs.minLevel }) },
      maxLevel: { default: 6, parseHTML: element => Number(element.getAttribute('data-toc-max') ?? 6), renderHTML: attrs => ({ 'data-toc-max': attrs.maxLevel }) },
      tocStyle: { default: 'dots', parseHTML: element => element.getAttribute('data-toc-style') ?? 'dots', renderHTML: attrs => ({ 'data-toc-style': attrs.tocStyle }) },
      tocFont: { default: 'Be Vietnam Pro', parseHTML: element => element.getAttribute('data-toc-font') ?? 'Be Vietnam Pro', renderHTML: attrs => ({ 'data-toc-font': attrs.tocFont }) },
      tocSize: { default: 14, parseHTML: element => Number(element.getAttribute('data-toc-size') ?? 14), renderHTML: attrs => ({ 'data-toc-size': attrs.tocSize }) },
      tocSpacing: { default: 1.5, parseHTML: element => Number(element.getAttribute('data-toc-spacing') ?? 1.5), renderHTML: attrs => ({ 'data-toc-spacing': attrs.tocSpacing }) },
    };
  },
  parseHTML: () => [{ tag: 'div[data-document-toc]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-document-toc': 'true', class: 'document-toc' }, 'Mục lục'],
  addNodeView() {
    return ({ editor, node }) => {
      let settings = node.attrs;
      const dom = document.createElement('div'); dom.className = 'document-toc'; dom.dataset.documentToc = 'true'; dom.contentEditable = 'false';
      const refresh = () => {
        const title = document.createElement('strong'); title.textContent = 'Mục lục';
        const reload = document.createElement('button'); reload.type = 'button'; reload.className = 'document-toc-refresh'; reload.textContent = 'Làm mới mục lục';
        reload.addEventListener('mousedown', e => e.preventDefault());
        reload.addEventListener('click', () => refresh());
        const list = document.createElement('ol');
        const projection = tocPages.get(editor);
        const pageMap = projection?.doc === editor.state.doc ? projection.pages : undefined;
        dom.dataset.tocStyle = settings.tocStyle;
        dom.style.fontFamily = settings.tocFont;
        dom.style.fontSize = settings.tocSize + 'px';
        dom.style.lineHeight = String(settings.tocSpacing);
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name !== 'heading' || !node.textContent.trim()) return;
          if (node.attrs.level < settings.minLevel || node.attrs.level > settings.maxLevel) return;
          const li = document.createElement('li'); li.style.marginLeft = String(Math.min(5, Math.max(0, Number(node.attrs.level)-1))*16) + 'px';
          const button = document.createElement('button'); button.type = 'button'; button.textContent = node.textContent;
          button.dataset.tocHeadingPos = String(pos);
          button.addEventListener('mousedown', e => e.preventDefault());
          button.addEventListener('click', () => editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run());
          li.append(button);
          const number = pageMap?.get(pos);
          if (settings.tocStyle !== 'links' && number !== undefined) {
            const leader = document.createElement('span'); leader.className = 'toc-leader'; leader.setAttribute('aria-hidden', 'true');
            const page = document.createElement('span'); page.className = 'toc-page-number'; page.textContent = String(number);
            li.append(leader, page);
          }
          list.append(li);
        });
        dom.replaceChildren(title, reload, list);
      };
      refresh();
      editor.on('update', refresh);
      let listeners = tocListeners.get(editor);
      if (!listeners) { listeners = new Set(); tocListeners.set(editor, listeners); }
      listeners.add(refresh);
      return { dom, update(next) { if (next.type.name !== 'documentToc') return false; settings = next.attrs; refresh(); return true; }, stopEvent: event => event.target instanceof HTMLElement && Boolean(event.target.closest('button')), ignoreMutation: () => true, destroy: () => { editor.off('update', refresh); listeners.delete(refresh); } };
    };
  },
});

const TableRowFlow = Extension.create({
  name: 'tableRowFlow',
  addGlobalAttributes() {
    return [{ types: ['tableRow'], attributes: {
      pinHeader: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value=element.getAttribute('data-pin-header');
          return value==='true'?true:value==='false'?false:null;
        },
        renderHTML: (attrs:Record<string,unknown>)=>typeof attrs.pinHeader==='boolean'?{'data-pin-header':String(attrs.pinHeader)}:{},
      },
      splitAcrossPages: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute('data-split-across-pages');
          return value === 'true' ? true : value === 'false' ? false : null;
        },
        renderHTML: (attrs: Record<string, unknown>) => typeof attrs.splitAcrossPages === 'boolean'
          ? { 'data-split-across-pages': String(attrs.splitAcrossPages) } : {},
      },
    } }];
  },
});

/** The browser and API construct the exact same schema, including formatting attributes. */
export function makeEditorExtensions({ history = false }: { history?: boolean } = {}) {
  return [
    StarterKit.configure({
      document: false,
      trailingNode:{notAfter:['documentPane']},
      undoRedo: history ? {} : false,
      link: false,
    }),
    // Linkify already recognizes these schemes. Keep the allowlist in isSafeLink
    // so mounting another editor does not register the built-in schemes again.
    DocumentLink.configure({ openOnClick: false, autolink: true, isAllowedUri: isSafeLink }),
    DocumentRoot,
    DocumentPane,
    TextStyleKit,
    ParagraphLayout,
    ListAppearance,
    TaskList,
    TaskItem.configure({nested:true,a11y:{checkboxLabel:node=>'Đánh dấu '+node.textContent}}),
    DocumentTab,
    SmartChip,
    CitationEntry, CitationInline, CitationBibliography,
    TabStops,
    ScriptPosition,
    EmbeddedImage,
    InlineImage,
    PageBreak,
    ColumnBreak,
    ColumnRegion,
    SectionBreak,
    Bookmark,
    FootnoteParagraphBreak,
    Footnote,
    DocumentToc,
    EquationBlock, EquationInline, DrawingBlock, ChartBlock, ChartTableSource,
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
    Highlight.configure({ multicolor: true }),
    TableKit.configure({ table: { resizable: false } }),
    TableRowFlow,
    TableAppearance,
  ];
}

export const editorSchema = getSchema(makeEditorExtensions());

// TextStyleKit emits an empty string for inline CSS properties absent from
// pasted HTML. It means "unset", just like the schema's null defaults.
function hasInlineStyle(value: unknown): boolean {
  return value != null && value !== '';
}

/** Restrict values that can become inline styles or links when CRDT state is rendered. */
export function validateFormatting(content: JSONContent, depth = 0, bookmarkIds = new Set<string>()): void {
  if (depth > 50) throw new Error('Document nesting is too deep');
  const attrs = content.attrs ?? {};
  validateTableAppearance(content.type,attrs);
  if(depth===0)validatePanes(content);
  if(content.type==='columnRegion'&&(![1,3].includes(depth)||!Number.isInteger(attrs.count??2)||Number(attrs.count??2)<2||Number(attrs.count??2)>3||!Number.isFinite(attrs.gap??12)||Number(attrs.gap??12)<4||Number(attrs.gap??12)>30||typeof (attrs.separator??false)!=='boolean'))throw Error('Invalid column region');
  if(content.type==='documentPane'&&(depth!==1||!readPane(attrs)))throw Error('Invalid document pane');
  if(content.type==='citationBibliography'&&!readCitationBibliography(attrs))throw Error('Invalid bibliography');
  if(content.type==='citationEntry'&&attrs.hidden!=null&&typeof attrs.hidden!=='boolean')throw Error('Invalid citation registry');
  if(content.type==='citationEntry'&&!readCitationEntry(attrs)||content.type==='citationInline'&&!readCitationAnchor(attrs))throw new Error('Invalid citation');
  if(content.type==='smartChip'&&!readChip(attrs))throw new Error('Invalid smart chip');
  if(content.type==='table'&&attrs.chartTableId!=null&&!isChartTableId(attrs.chartTableId))throw new Error('Invalid chart table ID');
  if(attrs.numberingMode!=null&&(content.type!=='orderedList'||attrs.numberingMode!=='compound'))throw new Error('Invalid numbering mode');
  if(attrs.bulletGlyph!=null&&(content.type!=='bulletList'||!validBulletGlyph(attrs.bulletGlyph)))throw new Error('Invalid bullet glyph');
  if(content.type==='taskItem'&&attrs.checked!=null&&typeof attrs.checked!=='boolean')throw new Error('Invalid checklist state');
  if(content.type==='orderedList'&&attrs.start!=null&&(!Number.isInteger(attrs.start)||attrs.start<1||attrs.start>99999))throw new Error('Invalid list start');
  if(attrs.listStyle!=null&&(!['orderedList','bulletList'].includes(content.type??'')||!(listStyles[content.type as keyof typeof listStyles] as readonly string[]).includes(attrs.listStyle)))throw new Error('Invalid list style');
  if (content.type === 'documentToc') {
    const min = attrs.minLevel ?? 1, max = attrs.maxLevel ?? 6;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > 6 || min > max) throw new Error('Invalid TOC heading levels');
    if (!['dots', 'plain', 'links'].includes(attrs.tocStyle ?? 'dots') ||
        !safeFontFamily(attrs.tocFont ?? 'Be Vietnam Pro') ||
        !validBlockValue(attrs.tocSize ?? 14, 8, 32) ||
        !validBlockValue(attrs.tocSpacing ?? 1.5, 1, 3)) throw new Error('Invalid TOC formatting');
  }
  if (content.type === 'sectionBreak') validateSectionBreak(attrs, depth===3?1:depth);
  if (content.type === 'tableRow' && [attrs.splitAcrossPages,attrs.pinHeader].some(v=>v!=null&&typeof v!=='boolean')) throw new Error('Invalid row pagination');
  if (content.type === 'footnote') {
    if (!isFootnoteId(attrs.id) || bookmarkIds.has(attrs.id)) throw new Error('Invalid footnote ID');
    bookmarkIds.add(attrs.id);
  }
  if (content.type === 'bookmark') {
    if (!isBookmarkId(attrs.id) || !isBookmarkLabel(attrs.label) || bookmarkIds.has(attrs.id)) throw new Error('Invalid bookmark');
    bookmarkIds.add(attrs.id);
  }
  for (const [key, spec] of Object.entries(blockStyles)) if (attrs[key] != null && !validBlockValue(attrs[key], spec.min, spec.max)) throw new Error('Invalid paragraph layout');
  for (const key of ['paragraphBackground','paragraphBorderColor']) if(attrs[key]!=null&&(typeof attrs[key]!=='string'||!/^#[0-9a-f]{6}$/i.test(attrs[key])))throw new Error('Invalid paragraph color');
  if(attrs.paragraphBorderWidth!=null&&!validBlockValue(attrs.paragraphBorderWidth,0,8))throw new Error('Invalid paragraph border width');
  if(attrs.paragraphBorderStyle!=null&&!['solid','dashed','dotted','double'].includes(attrs.paragraphBorderStyle))throw new Error('Invalid paragraph border style');
  if(attrs.paragraphBorderSides!=null&&!paragraphBorderSides(attrs.paragraphBorderSides).length)throw new Error('Invalid paragraph border side');
  if(attrs.wordStyleChain!=null&&(!['paragraph','heading'].includes(content.type??'')||!decodeNativeWordStyles(attrs.wordStyleChain)))throw Error('Invalid native Word style chain');
  if(attrs.paragraphKind!=null&&!['title','subtitle'].includes(attrs.paragraphKind))throw new Error('Invalid paragraph kind');
  if (attrs.tabStops != null && (!['paragraph','heading'].includes(content.type ?? '') || !validTabStops(attrs.tabStops))) throw new Error('Invalid paragraph tab stops');
  if (Object.keys(blockFlow).some(key => attrs[key] != null && typeof attrs[key] !== 'boolean')) throw new Error('Invalid paragraph pagination');
  if (['equationBlock','equationInline'].includes(content.type??'') && !isSafeEquation(attrs.latex)) throw new Error('Invalid equation');
  if (content.type==='drawingBlock'&&!parseVisual('drawing',attrs.data)||content.type==='chartBlock'&&!parseVisual('chart',attrs.data)) throw new Error('Invalid drawing or chart');
  if (content.type === 'embeddedImage'||content.type==='inlineImage') {
    readImageEdit(attrs);
    const imageLayout=readImageLayout(attrs);
    imageMargins(attrs);
    if((content.type==='inlineImage')!==isInlineImageLayout(imageLayout.layout))throw new Error('Image node/layout mismatch');
    if(attrs.assetPending!=null&&(attrs.assetPending!==true||!assetReference(attrs)))throw new Error('Invalid pending image');
    if (attrs.assetId!=null || attrs.assetDocumentId!=null) {
      if (!assetReference(attrs)) throw new Error('Invalid image asset reference');
    } else if (!isSafeEmbeddedImage(attrs.src)) throw new Error('Invalid embedded image');
    if (attrs.alt != null && (typeof attrs.alt !== 'string' || attrs.alt.length > 300)) throw new Error('Invalid image description');
    if (attrs.width != null && !validBlockValue(attrs.width, 10, 100)) throw new Error('Invalid image width');
    if (attrs.alignment != null && !['left', 'center', 'right'].includes(attrs.alignment)) throw new Error('Invalid image alignment');
  }
  if (attrs.textAlign != null && !['left', 'center', 'right', 'justify'].includes(attrs.textAlign)) throw new Error('Invalid text alignment');
  for (const name of ['colspan', 'rowspan']) if (attrs[name] != null && (!Number.isInteger(attrs[name]) || attrs[name] < 1 || attrs[name] > 100)) throw new Error('Invalid table span');
  if (attrs.colwidth != null && (!Array.isArray(attrs.colwidth) || attrs.colwidth.length > 100 || attrs.colwidth.some((width: unknown) => typeof width !== 'number' || !Number.isFinite(width) || width < 0 || width > 2000))) throw new Error('Invalid table widths');
  for (const mark of content.marks ?? []) {
    const values = mark.attrs ?? {};
    if (mark.type === 'scriptPosition' && !['super','sub'].includes(values.position ?? 'super')) throw new Error('Invalid script position');
    if (mark.type === 'link') {
      if (!isSafeLink(values.href)) throw new Error('Unsafe link');
      if (values.target != null && !['_blank', '_self'].includes(values.target)) throw new Error('Invalid link target');
    }
    if (mark.type === 'highlight' && values.color != null && !isSafeColor(values.color)) throw new Error('Invalid highlight color');
    if (mark.type === 'textStyle') {
      if (hasInlineStyle(values.fontFamily) && !safeFontFamily(values.fontFamily)) throw new Error('Unsupported font family');
      if (hasInlineStyle(values.fontSize) && (!/^\d{1,3}(?:\.\d{1,2})?(?:px|pt)$/.test(values.fontSize) || parseFloat(values.fontSize) < 1 || parseFloat(values.fontSize) > 400)) throw new Error('Invalid font size');
      for (const property of ['color', 'backgroundColor']) if (hasInlineStyle(values[property]) && !isSafeColor(values[property])) throw new Error('Invalid text color');
      if (hasInlineStyle(values.lineHeight) && (!/^\d(?:\.\d{1,2})?$/.test(values.lineHeight) || Number(values.lineHeight) < 1 || Number(values.lineHeight) > 3)) throw new Error('Invalid line height');
    }
  }
  for (const child of content.content ?? []) validateFormatting(child, depth + 1, bookmarkIds);
}
