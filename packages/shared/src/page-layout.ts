import type { Doc } from 'yjs';
import {validPdfWatermark} from './pdf-watermark';
import {decodeParagraphStyles,encodeParagraphStyles,mergeParagraphStyles,isParagraphStylePreset,PARAGRAPH_STYLE_NAMES,type ParagraphStylePresets} from './paragraph-styles';
import { RUNNING_DESIGN_KEYS, RUNNING_TEXT_FIELDS, decodeRunningDesign, runningDesignKey, runningField, type RunningDesignKey } from './running-region';

export const PAPER_SIZES = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B5: [176, 250],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  Tabloid: [279.4, 431.8],
  Executive: [184.15, 266.7],
} as const;

export type PageGeometry = {
  size: keyof typeof PAPER_SIZES | 'Custom';
  customWidth: number;
  customHeight: number;
  landscape: boolean;
  top: number;
  bottom: number;
  left: number;
  right: number;
};

export type PageLayout = PageGeometry & {
  paged: boolean;
  color: string;
  numbers: boolean;
  header: string;
  footer: string;
  numberPosition: 'header' | 'footer';
  numberAlign: 'left' | 'center' | 'right';
  numberFirst: boolean;
  numberTotal: boolean;
  numberStart: number;
  differentFirst: boolean;
  firstHeader: string;
  firstFooter: string;
  differentEven: boolean;
  evenHeader: string;
  evenFooter: string;
  headerDistance: number;
  footerDistance: number;
  paragraphStyles?: string;
  /** Document-wide text watermark for page preview and PDF only. */
  pdfWatermark?: string;
} & Record<RunningDesignKey,string>;

export type SectionBreakKind = 'continuous' | 'nextPage';
export const RUNNING_OPTIONS = ['numberPosition', 'numberAlign', 'numberFirst', 'numberTotal', 'numberStart', 'differentFirst', 'firstHeader', 'firstFooter', 'differentEven', 'evenHeader', 'evenFooter', 'headerDistance', 'footerDistance', ...RUNNING_DESIGN_KEYS] as const;
export type RunningOption = typeof RUNNING_OPTIONS[number];
export type RunningPageText = Pick<PageLayout, 'header' | 'footer' | 'numbers'> & Partial<Pick<PageLayout, RunningOption>>;
export type SectionOverrides = { [Key in keyof RunningPageText]: RunningPageText[Key] | null } & { geometry?: PageGeometry | null };

export function isSectionBreakKind(value: unknown): value is SectionBreakKind {
  return value === 'continuous' || value === 'nextPage';
}

export function sectionBreakLabel(kind: unknown): string {
  return kind === 'nextPage' ? 'Ngắt phần sang trang mới' : 'Ngắt phần liên tục';
}

export const DEFAULT_PAGE: Readonly<PageLayout> = {
  size: 'A4', customWidth: 210, customHeight: 297, landscape: false, top: 25, bottom: 25, left: 25, right: 25,
  paged: true, color: '#ffffff',
  numbers: true, header: '', footer: '',
  numberPosition: 'footer', numberAlign: 'center', numberFirst: true, numberTotal: false, numberStart: 1,
  differentFirst: false, firstHeader: '', firstFooter: '', differentEven: false, evenHeader: '', evenFooter: '',
  headerDistance: 5, footerDistance: 5, paragraphStyles:'', pdfWatermark:'',
  headerDesign:'',footerDesign:'',firstHeaderDesign:'',firstFooterDesign:'',evenHeaderDesign:'',evenFooterDesign:'',
};

const field = 'pageLayout';
const stylePrefix='paragraphStyle:';
const keys = Object.keys(DEFAULT_PAGE) as (keyof PageLayout)[];
const geometryKeys = ['size', 'customWidth', 'customHeight', 'landscape', 'top', 'bottom', 'left', 'right'] as const;

function validField(key: keyof PageLayout, value: unknown): boolean {
  if(key==='paragraphStyles')return decodeParagraphStyles(value)!==null;
  if(key==='pdfWatermark')return validPdfWatermark(value);
  if (RUNNING_DESIGN_KEYS.includes(key as RunningDesignKey)) return value === '' || !!decodeRunningDesign(value);
  if (key === 'headerDistance' || key === 'footerDistance') return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 41;
  if (key === 'numberPosition') return value === 'header' || value === 'footer';
  if (key === 'numberAlign') return value === 'left' || value === 'center' || value === 'right';
  if (key === 'numberFirst' || key === 'numberTotal' || key === 'differentFirst' || key === 'differentEven') return typeof value === 'boolean';
  if (key === 'numberStart') return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 999999;
  if (key === 'size') return value === 'Custom' || typeof value === 'string' && Object.hasOwn(PAPER_SIZES, value);
  if (key === 'header' || key === 'footer' || key === 'firstHeader' || key === 'firstFooter' || key === 'evenHeader' || key === 'evenFooter') return typeof value === 'string' && value.length <= 180;
  if (key === 'landscape' || key === 'numbers' || key === 'paged') return typeof value === 'boolean';
  if (key === 'color') return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  if (key === 'customWidth' || key === 'customHeight') return typeof value === 'number' && Number.isFinite(value) && value >= 70 && value <= 560;
  return typeof value === 'number' && Number.isFinite(value) && value >= 8 && value <= 45;
}

export function pageGeometry(layout: PageGeometry): PageGeometry {
  const { size, customWidth, customHeight, landscape, top, bottom, left, right } = layout;
  return { size, customWidth, customHeight, landscape, top, bottom, left, right };
}

export function isValidPageGeometry(value: unknown): value is PageGeometry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (geometryKeys.some(key => !validField(key, record[key]))) return false;
  const geometry = record as PageGeometry;
  const { width, height } = pageDimensions(geometry);
  return geometry.customWidth <= geometry.customHeight
    && width - geometry.left - geometry.right >= 20 && height - geometry.top - geometry.bottom >= 20;
}

export function isValidPageLayout(value: unknown): value is PageLayout {
  return isValidPageGeometry(value) && keys.every(key => (key==='paragraphStyles'||key==='pdfWatermark')&&(value as PageLayout)[key]===undefined||validField(key, (value as PageLayout)[key]));
}

export function readSectionOverrides(attrs: Record<string, unknown>): SectionOverrides {
  return {
    header: typeof attrs.header === 'string' && validField('header', attrs.header) ? attrs.header : null,
    footer: typeof attrs.footer === 'string' && validField('footer', attrs.footer) ? attrs.footer : null,
    numbers: typeof attrs.numbers === 'boolean' ? attrs.numbers : null,
    ...Object.fromEntries(RUNNING_OPTIONS.map(key => [key, validField(key, attrs[key]) ? attrs[key] : null])),
    geometry: isValidPageGeometry(attrs.geometry) ? pageGeometry(attrs.geometry) : null,
  };
}

export function validateSectionBreak(attrs: Record<string, unknown>, depth: number): void {
  if (depth !== 1 || (attrs.kind !== undefined && !isSectionBreakKind(attrs.kind))) throw new Error('Invalid section break');
  for (const key of ['header', 'footer', 'numbers', ...RUNNING_OPTIONS] as const) {
    if (attrs[key] != null && !validField(key, attrs[key])) throw new Error('Invalid section setting');
  }
  if (attrs.geometry != null && !isValidPageGeometry(attrs.geometry)) throw new Error('Invalid section geometry');
}

export function applySectionOverrides(previous: RunningPageText, overrides: SectionOverrides): RunningPageText {
  return {
    ...previous,
    ...Object.fromEntries(RUNNING_OPTIONS.filter(key => overrides[key] != null).map(key => [key, overrides[key]])),
    ...Object.fromEntries(RUNNING_TEXT_FIELDS.filter(key=>overrides[key]!=null&&overrides[runningDesignKey(key)]==null&&previous[runningDesignKey(key)]!=null).map(key=>[runningDesignKey(key),''])),
    header: overrides.header ?? previous.header,
    footer: overrides.footer ?? previous.footer,
    numbers: overrides.numbers ?? previous.numbers,
  };
}

export function applySectionLayout(previous: PageLayout, overrides: SectionOverrides): PageLayout {
  // Running options may inherit from a full layout. Geometry overrides must win.
  return { ...previous, ...applySectionOverrides(previous, overrides), ...overrides.geometry };
}

export function samePageGeometry(a: PageGeometry, b: PageGeometry) {
  const first = pageDimensions(a), second = pageDimensions(b);
  return first.width === second.width && first.height === second.height
    && a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right;
}

export function normalizePage(value: unknown): PageLayout {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const layout = { ...DEFAULT_PAGE, ...Object.fromEntries(keys.filter(key => validField(key, item[key])).map(key => [key, item[key]])) };
  return isValidPageGeometry(layout as unknown) ? layout : { ...layout, ...pageGeometry(DEFAULT_PAGE) };
}

export function basePaperDimensions(layout: PageGeometry): readonly [number, number] {
  return layout.size === 'Custom' ? [layout.customWidth, layout.customHeight] : PAPER_SIZES[layout.size];
}

export function pageDimensions(layout: PageGeometry) {
  const [width, height] = basePaperDimensions(layout);
  return layout.landscape ? { width: height, height: width } : { width, height };
}

export function readPageLayout(doc: Doc): PageLayout {
  const map = doc.getMap(field);
  const styles:ParagraphStylePresets=decodeParagraphStyles(map.get('paragraphStyles'))??{};
  for(const name of PARAGRAPH_STYLE_NAMES){
    const raw=map.get(stylePrefix+name);
    if(raw===undefined)continue;
    if(raw===''){delete styles[name];continue;}
    try{const value=JSON.parse(String(raw));if(isParagraphStylePreset(value))styles[name]=value;}catch{}
  }
  return normalizePage({...Object.fromEntries(keys.map(key => [key, map.get(key)])),paragraphStyles:encodeParagraphStyles(styles)});
}

export function observePageLayout(doc: Doc, listener: () => void): () => void {
  const map = doc.getMap(field);
  map.observe(listener);
  return () => map.unobserve(listener);
}

export function validatePageLayout(doc: Doc): void {
  for (const [key, value] of doc.getMap(field)) {
    if(key.startsWith(stylePrefix)){
      if(!(PARAGRAPH_STYLE_NAMES as readonly string[]).includes(key.slice(stylePrefix.length))||typeof value!=='string'||value.length>12000)throw Error('Invalid paragraph style field');
      if(value!==''){let preset:unknown;try{preset=JSON.parse(value);}catch{throw Error('Invalid paragraph style field');}if(!isParagraphStylePreset(preset))throw Error('Invalid paragraph style field');}
      continue;
    }
    if (!Object.hasOwn(DEFAULT_PAGE, key) || !validField(key as keyof PageLayout, value)) {
      throw new Error('Invalid page layout setting');
    }
  }
  if (!isValidPageGeometry({ ...DEFAULT_PAGE, ...Object.fromEntries(doc.getMap(field)) })) throw new Error('Invalid page geometry');
}

export function writePageLayout(doc: Doc, layout: PageLayout): boolean {
  if (!isValidPageLayout(layout)) throw new Error('Invalid page layout setting');
  const before = readPageLayout(doc);
  const changes = keys.filter(key => !((key==='paragraphStyles'||key==='pdfWatermark')&&layout[key]===undefined)&&before[key] !== layout[key]);
  if (!changes.length) return false;
  const map = doc.getMap(field);
  doc.transact(() => {
    for (const key of changes){
      if(key!=='paragraphStyles'){map.set(key,layout[key]);continue;}
      const previous=decodeParagraphStyles(before.paragraphStyles??'')??{},next=decodeParagraphStyles(layout.paragraphStyles??'')??{};
      for(const name of PARAGRAPH_STYLE_NAMES){const a=previous[name]?JSON.stringify(previous[name]):'',b=next[name]?JSON.stringify(next[name]):'';if(a!==b)map.set(stylePrefix+name,b);}
    }
  }, 'page-layout');
  return true;
}

/** Apply only changed fields and reject divergent changes to the same field. */
export function mergePageLayout(base: PageLayout, source: PageLayout, target: PageLayout): PageLayout | null {
  const styles=mergeParagraphStyles(base.paragraphStyles??'',source.paragraphStyles??'',target.paragraphStyles??'');if(styles===null)return null;
  const get=(layout:PageLayout,key:keyof PageLayout)=>key==='pdfWatermark'?layout.pdfWatermark??'':layout[key];
  const changes = keys.filter(key => key!=='paragraphStyles'&&get(source,key) !== get(base,key));
  // Text and rich design describe the same logical region. Reject conflicting cross-field changes.
  for(const key of RUNNING_TEXT_FIELDS){const design=runningDesignKey(key);const src=source[key]!==base[key]||source[design]!==base[design];const dst=target[key]!==base[key]||target[design]!==base[design];if(src&&dst&&(source[key]!==target[key]||source[design]!==target[design]))return null;}
  if (changes.some(key => get(target,key) !== get(base,key) && get(target,key) !== get(source,key))) return null;
  const merged = { ...target, ...Object.fromEntries(changes.map(key => [key, get(source,key)])),paragraphStyles:styles };
  return isValidPageGeometry(merged) ? merged : null;
}


/** Resolve display text without writing derived page numbers into a CRDT. */
export function resolveRunningPage(running: RunningPageText, physical: number, number: number, first: boolean, total: number) {
  const config = { ...DEFAULT_PAGE, ...running };
  const variant = first && config.differentFirst ? 'first' : physical % 2 === 0 && config.differentEven ? 'even' : 'default';
  const header = variant === 'first' ? config.firstHeader : variant === 'even' ? config.evenHeader : config.header;
  const footer = variant === 'first' ? config.firstFooter : variant === 'even' ? config.evenFooter : config.footer;
  const label = config.numbers && (!first || config.numberFirst) ? String(number) + (config.numberTotal ? '/' + total : '') : '';
  return { header, footer, label, position: config.numberPosition, align: config.numberAlign, variant,
    headerDesign: decodeRunningDesign(config[runningDesignKey(runningField('header',variant))],header),
    footerDesign: decodeRunningDesign(config[runningDesignKey(runningField('footer',variant))],footer),
    headerDistance: config.headerDistance,footerDistance: config.footerDistance };
}
