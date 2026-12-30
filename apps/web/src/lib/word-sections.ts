import { decodeNativeWordStyles,builtinWordStyle,type NativeWordStyle,safeFontFamily, validTabStops, type TabStop, EDITOR_FONTS, encodeRunningDesign, isRunningDesign, RUNNING_FONTS, type RunningAlignment, type RunningRun, type RunningLogo, type RunningDesign, DEFAULT_PAGE, readSectionOverrides, type PageLayout, isValidPageGeometry, PAPER_SIZES, pageGeometry, type PageGeometry, type SectionBreakKind, type SectionOverrides } from '@converge/shared';
import JSZip from 'jszip';

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const relationNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';

export type WordColumns={count:number;gap:number;separator:boolean};
type ImportedSection = SectionOverrides & { kind: SectionBreakKind; columns?:WordColumns|null; columnOnly?:boolean };
function columnsFromWord(section:Element|undefined):WordColumns|null{
 const cols=child(section,'cols');if(!cols)return null;
 const count=Number(cols.getAttributeNS(wordNamespace,'num')??1);
 if(count===1)return null;
 const gap=Math.round(Number(cols.getAttributeNS(wordNamespace,'space')??720)*25.4/1440*100)/100;
 if(!Number.isInteger(count)||count<2||count>3||!Number.isFinite(gap)||gap<4||gap>30||['0','false','off'].includes(cols.getAttributeNS(wordNamespace,'equalWidth')??'')||cols.getElementsByTagNameNS(wordNamespace,'col').length)throw Error('Word có bố cục cột không đều hoặc ngoài phạm vi 2–3 cột.');
 return {count,gap,separator:['1','true','on'].includes(cols.getAttributeNS(wordNamespace,'sep')??'')};
}
export type ImportedWordImage={alt:string;width:number;height:number;layout:'block'|'inline'|'wrap'|'front'|'behind'|'fixed';fixed?:[number,number,number];displayWidth:number;alignment:'left'|'center'|'right';margins:number[];edit?:Record<string,unknown>};
type ImportedToc = { minLevel: number; maxLevel: number; tocStyle: 'dots' | 'plain' | 'links'; tocFont?: string; tocSize?: number; tocSpacing?: number };
import {readWordNumbering,type WordListFormat} from './word-list-format';
export type ParagraphFlow = { text: string; flags: Record<string, boolean>; metrics: Record<string, number>; appearance?: Record<string,string>; tabStops?: TabStop[]; list?:WordListFormat; runs?: {text:string;fontFamily?:string;fontSize?:string;color?:string;highlight?:string;bold?:boolean;italic?:boolean;strike?:boolean}[] };

function parseXml(source: string): XMLDocument {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('XML của tệp Word chứa khai báo không được hỗ trợ.');
  const result = new DOMParser().parseFromString(source, 'application/xml');
  if (result.querySelector('parsererror')) throw new Error('Không đọc được XML bố cục của tệp Word.');
  return result;
}

function child(element: Element | undefined, tag: string) {
  return element && Array.from(element.children).find(item => item.namespaceURI === wordNamespace && item.localName === tag);
}

type WordTableAppearance={attrs:Record<string,string>;rows:{attrs:Record<string,string>;cells:{span:number;attrs:Record<string,string>}[]}[]};
function tableAppearanceFromWord(table:Element):WordTableAppearance{
  const attr=(e:Element|undefined,n='val')=>e?.getAttributeNS(wordNamespace,n)??undefined;
  const measure=(e:Element|undefined,n:string,div:number,max:number)=>{
    const raw=attr(e,n); if(raw===undefined||!/^\d+$/.test(raw))return undefined;
    const v=Number(raw)/div;return v<=max?String(Math.round(v*100)/100):undefined;
  };
  const set=(o:Record<string,string>,k:string,v:string|undefined)=>{if(v!==undefined)o[k]=v;};
  const hex=(v:string|undefined)=>v&&/^[\da-f]{6}$/i.test(v)?'#'+v.toLowerCase():undefined;
  const properties=child(table,'tblPr'),attrs:Record<string,string>={};
  const align=attr(child(properties,'jc'));
  if(['left','right','center'].includes(align??''))set(attrs,'data-table-align',align);
  const indent=child(properties,'tblInd');if(attr(indent,'type')==='dxa')set(attrs,'data-table-indent',measure(indent,'w',15,384));
  const rows=Array.from(table.children).filter(e=>e.namespaceURI===wordNamespace&&e.localName==='tr').map(row=>{
    const rowAttrs:Record<string,string>={};
    const height=child(child(row,'trPr'),'trHeight');
    if(attr(height,'hRule')==='atLeast')set(rowAttrs,'data-row-min-height',measure(height,'val',15,1200));
    const cells=Array.from(row.children).filter(e=>e.namespaceURI===wordNamespace&&e.localName==='tc').flatMap(cell=>{
      const pr=child(cell,'tcPr'),merge=child(pr,'vMerge');
      if(merge&&attr(merge)!=='restart')return [];
      const a:Record<string,string>={},vertical=attr(child(pr,'vAlign'));
      if(['top','center','bottom'].includes(vertical??''))set(a,'data-cell-vertical',vertical==='center'?'middle':vertical);
      set(a,'data-cell-background',hex(attr(child(pr,'shd'),'fill')));
      const margins=child(pr,'tcMar'),borders=child(pr,'tcBorders');
      const styles:Record<string,string>={single:'solid',dashed:'dashed',dotted:'dotted',double:'double',nil:'none',none:'none'};
      for(const side of ['top','right','bottom','left']){
        const m=child(margins,side)??child(margins,side==='left'?'start':side==='right'?'end':side);
        if(attr(m,'type')==='dxa')set(a,'data-cell-padding-'+side,measure(m,'w',15,96));
        const b=child(borders,side)??child(borders,side==='left'?'start':side==='right'?'end':side);
        const style=styles[attr(b)??''];
        if(style){set(a,'data-border-'+side+'-style',style);set(a,'data-border-'+side+'-width',style==='none'?'0':measure(b,'sz',6,12));set(a,'data-border-'+side+'-color',hex(attr(b,'color')));}
      }
      const span=Number(attr(child(pr,'gridSpan'))??1);
      return [{span,attrs:a}];
    });
    return {attrs:rowAttrs,cells};
  });
  return {attrs,rows};
}

function geometryFromWord(section: Element | undefined): PageGeometry | undefined {
  const size = child(section, 'pgSz');
  if (!size) return undefined;
  const mm = (element: Element | undefined, name: string) => {
    const value = element?.getAttributeNS(wordNamespace, name);
    return value ? Math.round(Number(value) * 25.4 / 14.4) / 100 : undefined;
  };
  const width = mm(size, 'w'), height = mm(size, 'h');
  if (!width || !height) return undefined;
  const [short, long] = [width, height].sort((a, b) => a - b) as [number, number];
  const preset = (Object.keys(PAPER_SIZES) as (keyof typeof PAPER_SIZES)[]).find(key => {
    const [w, h] = PAPER_SIZES[key];
    return Math.abs(short - w) < 0.03 && Math.abs(long - h) < 0.03;
  });
  const margin = child(section, 'pgMar');
  const geometry = {
    ...pageGeometry(DEFAULT_PAGE),
    size: preset ?? 'Custom' as const,
    landscape: width > height,
    ...(preset ? {} : { customWidth: short, customHeight: long }),
    top: mm(margin, 'top') ?? DEFAULT_PAGE.top, bottom: mm(margin, 'bottom') ?? DEFAULT_PAGE.bottom,
    left: mm(margin, 'left') ?? DEFAULT_PAGE.left, right: mm(margin, 'right') ?? DEFAULT_PAGE.right,
  };
  return isValidPageGeometry(geometry) ? geometry : undefined;
}

async function runningText(zip: JSZip, relationships: XMLDocument | undefined, section: Element | undefined, region: 'header' | 'footer', variant: 'default' | 'first' | 'even' = 'default') {
  const reference = section && Array.from(section.children).find(item => item.namespaceURI === wordNamespace
    && item.localName === region + 'Reference' && item.getAttributeNS(wordNamespace, 'type') === variant);
  const id = reference?.getAttributeNS(relationNamespace, 'id');
  if (!id || !relationships) return null;
  const match = Array.from(relationships.getElementsByTagNameNS(packageNamespace, 'Relationship')).find(item => item.getAttribute('Id') === id);
  const target = match?.getAttribute('Target');
  if (!target || match?.getAttribute('TargetMode') === 'External' || !target.startsWith(region) || !/^\d+\.xml$/u.test(target.slice(region.length))) return null;
  const part = zip.file('word/' + target);
  if (!part) return null;
  const xml = parseXml(await part.async('string'));
  // Cached field results are not literal user text. Ignore them when importing.
  let depth = 0, text = '';
  const runs:RunningRun[]=[];
  const codes: string[] = [];
  const paragraphAligns:RunningAlignment[]=[];
  const alignment=(element:Element|undefined):RunningAlignment=>{const jc=child(child(element,'pPr'),'jc')?.getAttributeNS(wordNamespace,'val');return jc==='left'||jc==='right'?jc:'center';};
  function styled(run:RunningRun,props:Element|undefined){
    if(on(child(props,'b')))run.bold=true;
    if(on(child(props,'i')))run.italic=true;
    if(on(child(props,'strike')))run.strike=true;
    const underline=child(props,'u')?.getAttributeNS(wordNamespace,'val');
    if(underline&&underline!=='none')run.underline=true;
    const color=child(props,'color')?.getAttributeNS(wordNamespace,'val');if(color&&/^[0-9a-f]{6}$/i.test(color))run.color='#'+color;
    const font=child(props,'rFonts')?.getAttributeNS(wordNamespace,'ascii');if(RUNNING_FONTS.includes(font as typeof RUNNING_FONTS[number]))run.font=font as RunningRun['font'];
    const size=Number(child(props,'sz')?.getAttributeNS(wordNamespace,'val'))/2;if(size>=8&&size<=24)run.size=size;
    return run;
  }
  for(const item of Array.from(xml.getElementsByTagNameNS(wordNamespace,'*'))) {
    if(item.localName==='p'&&item.parentElement===xml.documentElement){
      if(paragraphAligns.length){text+='\n';runs.push({text:'\n',paragraph:true});}
      paragraphAligns.push(alignment(item));
    }else if(item.localName === 'fldChar') {
      const type = item.getAttributeNS(wordNamespace,'fldCharType');
      if(type === 'begin') depth++;
      else if(type === 'end') depth = Math.max(0,depth-1);
    } else if(item.localName === 'instrText') codes.push(item.textContent ?? '');
    else if(item.localName === 'fldSimple') {
      const code=item.getAttributeNS(wordNamespace,'instr')?.trim();
      if(code==='PAGE'||code==='NUMPAGES')runs.push(styled({text:'',field:code},child(child(item,'r'),'rPr')));
    }
    else if(item.localName==='br'&&!depth){text+='\n';runs.push({text:'\n'});}
    else if(item.localName === 't' && !depth) {
      let parent=item.parentElement,field=false;
      while(parent){if(parent.localName==='fldSimple'){field=true;break;}parent=parent.parentElement;}
      if(!field){const value=item.textContent??'';text+=value;if(value)runs.push(styled({text:value},child(item.parentElement??undefined,'rPr')));}
    }
  }
  const numbers = codes.some(code => /^\s*PAGE\s*$/i.test(code));
  const total = codes.some(code => /^\s*NUMPAGES\s*$/i.test(code));
  if(numbers && total) text = text.replace(/\/$/u,'');
  if(numbers) text = text.replace(/ · $/u,'');
  const jc = xml.getElementsByTagNameNS(wordNamespace,'jc')[0]?.getAttributeNS(wordNamespace,'val');
  const align = jc === 'left' || jc === 'right' ? jc : 'center';
  const plain=text.slice(0,180);
  // Trim field separators from the collected formatted runs as well.
  let remaining=plain.length;
  const trimmed=runs.flatMap(run=>{if(run.field)return [run];const value=run.text.slice(0,remaining);remaining-=value.length;return value?[{...run,text:value}]:[];});
  let logo:RunningLogo|undefined;
  const drawing=xml.getElementsByTagNameNS(wordNamespace,'drawing')[0];
  if(drawing){
    const blip=drawing.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main','blip')[0];
    const embed=blip?.getAttributeNS(relationNamespace,'embed');
    const relPart=zip.file('word/_rels/'+target+'.rels');
    if(embed&&relPart){
      const rel=parseXml(await relPart.async('string'));
      const item=Array.from(rel.getElementsByTagNameNS(packageNamespace,'Relationship')).find(x=>x.getAttribute('Id')===embed);
      const media=item?.getAttribute('Target');
      if(media&&item?.getAttribute('TargetMode')!=='External'&&/^media\/[A-Za-z0-9_.-]+\.(png|jpe?g)$/i.test(media)){
        const source=zip.file('word/'+media);
        if(source){
          const extent=drawing.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing','extent')[0];
          const width=Number(extent?.getAttribute('cx'))/9525,height=Number(extent?.getAttribute('cy'))/9525;
          const ratio=Math.min(1,160/width,48/height);
          const description=drawing.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing','docPr')[0]?.getAttribute('descr')??'Logo';
          const raw=await source.async('base64');
          const candidate={src:'data:image/'+(/\.png$/i.test(media)?'png':'jpeg')+';base64,'+raw,alt:description.slice(0,120),width:Math.round(width*ratio),height:Math.round(height*ratio)};
          if(isRunningDesign({runs:[],logo:candidate}))logo=candidate;
        }
      }
    }
  }
  const design:RunningDesign={runs:trimmed,align,...(paragraphAligns.length>1?{paragraphAligns}:{}), ...(logo?{logo}:{})};
  return {text:plain,numbers,total,align,design:isRunningDesign(design)?encodeRunningDesign(design):''};
}
const on = (element: Element | undefined) => !!element && !['0','false','off'].includes(element.getAttributeNS(wordNamespace,'val') ?? '');
async function sectionRunning(zip: JSZip, relationships: XMLDocument | undefined, section: Element | undefined, differentEven: boolean, previous:Partial<PageLayout> = {}): Promise<Partial<PageLayout>> {
  const [header,footer,firstHeader,firstFooter,evenHeader,evenFooter] = await Promise.all([
    runningText(zip,relationships,section,'header'),runningText(zip,relationships,section,'footer'),
    runningText(zip,relationships,section,'header','first'),runningText(zip,relationships,section,'footer','first'),
    runningText(zip,relationships,section,'header','even'),runningText(zip,relationships,section,'footer','even'),
  ]);
  const differentFirst = on(child(section,'titlePg'));
  const inheritedNumber=previous.numbers && (previous.numberPosition==='header'?!header:!footer);
  const numbered = header?.numbers ? header : footer?.numbers ? footer : undefined;
  const inheritedFirst=previous.numberFirst && (previous.numberPosition==='header'?!firstHeader:!firstFooter);
  const start = child(section,'pgNumType')?.getAttributeNS(wordNamespace,'start');
  const numberStart = start == null ? undefined : Number(start);
  const margins=child(section,'pgMar');
  const distance=(key:string)=>{const raw=margins?.getAttributeNS(wordNamespace,key);const mm=raw==null?NaN:Math.round(Number(raw)*25.4/14.4)/100;return Number.isFinite(mm)&&mm>=0&&mm<=41?mm:undefined;};
  return {
    ...(distance('header')!==undefined?{headerDistance:distance('header')}:{}),...(distance('footer')!==undefined?{footerDistance:distance('footer')}:{}),
    ...(header ? {header:header.text,headerDesign:header.design} : {}), ...(footer ? {footer:footer.text,footerDesign:footer.design} : {}),
    ...(header || footer ? {numbers:!!numbered||!!inheritedNumber} : {}),
    ...(numbered ? {numberPosition:header?.numbers ? 'header' : 'footer', numberAlign:numbered.align as PageLayout['numberAlign'], numberTotal:numbered.total} : {}),
    differentFirst, differentEven,
    ...(differentFirst ? {numberFirst:Boolean(firstHeader?.numbers || firstFooter?.numbers || inheritedFirst)} : {numberFirst:true}),
    ...(firstHeader ? {firstHeader:firstHeader.text,firstHeaderDesign:firstHeader.design} : {}), ...(firstFooter ? {firstFooter:firstFooter.text,firstFooterDesign:firstFooter.design} : {}),
    ...(evenHeader ? {evenHeader:evenHeader.text,evenHeaderDesign:evenHeader.design} : {}), ...(evenFooter ? {evenFooter:evenFooter.text,evenFooterDesign:evenFooter.design} : {}),
    ...(Number.isInteger(numberStart) && numberStart! >= 0 && numberStart! <= 999999 ? {numberStart} : {}),
  };
}

/** Mark Word's section boundaries so Mammoth can retain their place among converted blocks. */
export async function prepareWordSections(buffer: ArrayBuffer): Promise<{ buffer: ArrayBuffer; markers?: Map<string, ImportedSection>; initialGeometry?: PageGeometry; initialRunning?: Partial<PageLayout>; rowPagination?: boolean[][]; rowPins?: boolean[][]; tableGrids?: (number[] | null)[]; tableAppearance?: WordTableAppearance[]; paragraphFlow?: ParagraphFlow[]; imageMarkers?:Map<string,ImportedWordImage>; equationMarkers?: Map<string,{latex:string;inline:boolean}>; pageBreakMarkers?: Set<string>; columnBreakMarkers?:Set<string>; initialColumns?:WordColumns|null; tocMarkers?: Map<string, ImportedToc> }> {
  const zip = await JSZip.loadAsync(buffer);
  const part = zip.file('word/document.xml');
  if (!part) return { buffer };
  const xml = parseXml(await part.async('string'));
  const body = child(xml.documentElement, 'body');
  if (!body) return { buffer };
  // Preserve native Word equations through Mammoth, which otherwise discards OMML.
  const equationMarkers=new Map<string,{latex:string;inline:boolean}>();
  const mathNamespace='http://schemas.openxmlformats.org/officeDocument/2006/math';
  const {latexFromWordEquation}=await import('./word-equations');
  const equations=Array.from(body.getElementsByTagNameNS(mathNamespace,'oMath'));
  for(const equation of equations){
    const parent=equation.parentElement;
    const display=parent?.namespaceURI===mathNamespace&&parent.localName==='oMathPara';
    const target=display?parent!:equation;
    if(display&&Array.from(parent!.children).filter(el=>el.localName==='oMath').length!==1)throw new Error('Word có nhóm phương trình nhiều dòng chưa hỗ trợ.');
    const paragraph=target.parentElement;
    const inParagraph=paragraph?.namespaceURI===wordNamespace&&paragraph.localName==='p';
    const onlyMath=inParagraph&&Array.from(paragraph!.children).every(el=>el===target||el.namespaceURI===wordNamespace&&el.localName==='pPr');
    if(!inParagraph&&!display)throw new Error('Vị trí phương trình Word chưa hỗ trợ.');
    const token='CONVERGEMATH'+crypto.randomUUID().replaceAll('-','')+'END';
    equationMarkers.set(token,{latex:latexFromWordEquation(equation),inline:!display&&!onlyMath});
    const run=xml.createElementNS(wordNamespace,'w:r'),text=xml.createElementNS(wordNamespace,'w:t');text.textContent=token;run.append(text);
    if(inParagraph)target.replaceWith(run);
    else{const p=xml.createElementNS(wordNamespace,'w:p');p.append(run);target.replaceWith(p);}
  }
  // Native Word TOC content controls contain a cached field result. Restore the
  // live node instead of importing stale entries as ordinary paragraphs.
  const tocMarkers = new Map<string, ImportedToc>();
  for (const control of Array.from(body.children)) {
    if (control.namespaceURI !== wordNamespace || control.localName !== 'sdt') continue;
    const gallery = child(child(child(control, 'sdtPr'), 'docPartObj'), 'docPartGallery');
    if (gallery?.getAttributeNS(wordNamespace, 'val') !== 'Table of Contents') continue;
    const instruction = Array.from(control.getElementsByTagNameNS(wordNamespace, 'instrText')).map(item => item.textContent ?? '').join(' ');
    if (!/^\s*TOC(?:\s|$)/i.test(instruction)) continue;
    const range = instruction.match(/\\o\s+"([1-6])-([1-6])"/i);
    const minLevel = range ? Number(range[1]) : 1, maxLevel = range ? Number(range[2]) : 6;
    if (minLevel > maxLevel) continue;
    const tab = Array.from(control.getElementsByTagNameNS(wordNamespace, 'tab')).find(item => item.hasAttributeNS(wordNamespace, 'leader'));
    const tocStyle = /\\n(?:\s|$)/i.test(instruction) ? 'links' : tab?.getAttributeNS(wordNamespace, 'leader') === 'none' ? 'plain' : 'dots';
    const marker = 'CONVERGETOC' + crypto.randomUUID();
    const tag = child(child(control, 'sdtPr'), 'tag')?.getAttributeNS(wordNamespace, 'val') ?? '';
    const [, font, size, spacing] = tag.split('|');
    const valid = tag.startsWith('converge-toc|') && EDITOR_FONTS.some(value => value === font) && Number(size) >= 8 && Number(size) <= 32 && Number(spacing) >= 1 && Number(spacing) <= 3;
    tocMarkers.set(marker, { minLevel, maxLevel, tocStyle, ...(valid ? { tocFont: font, tocSize: Number(size), tocSpacing: Number(spacing) } : {}) });
    const paragraph = xml.createElementNS(wordNamespace, 'w:p');
    const run = xml.createElementNS(wordNamespace, 'w:r');
    const text = xml.createElementNS(wordNamespace, 'w:t'); text.textContent = marker;
    run.append(text); paragraph.append(run); control.replaceWith(paragraph);
  }
  // A standalone Word page break is otherwise discarded by Mammoth.
  const pageBreakMarkers = new Set<string>(),columnBreakMarkers=new Set<string>();
  const columnBreaks=Array.from(body.getElementsByTagNameNS(wordNamespace,'br')).filter(br=>br.getAttributeNS(wordNamespace,'type')==='column');
  for(const br of columnBreaks){const p=br.parentElement?.parentElement;if(!p||p.localName!=='p'||p.parentElement!==body||child(child(p,'pPr'),'sectPr')||Array.from(p.getElementsByTagNameNS(wordNamespace,'t')).some(t=>t.textContent)||p.getElementsByTagNameNS(wordNamespace,'drawing').length||p.getElementsByTagNameNS(wordNamespace,'br').length!==1)throw Error('Ngắt cột Word trong dòng hoặc bảng chưa hỗ trợ; không nhập để tránh mất nội dung.');const marker='CONVERGECOLUMN'+crypto.randomUUID();columnBreakMarkers.add(marker);const run=xml.createElementNS(wordNamespace,'w:r'),text=xml.createElementNS(wordNamespace,'w:t');text.textContent=marker;run.append(text);p.replaceChildren(run);}
  for(const paragraph of Array.from(body.children)){
    if(paragraph.namespaceURI!==wordNamespace||paragraph.localName!=='p'||child(child(paragraph,'pPr'),'sectPr'))continue;
    const breaks=Array.from(paragraph.getElementsByTagNameNS(wordNamespace,'br')).filter(br=>br.getAttributeNS(wordNamespace,'type')==='page');
    if(!breaks.length||Array.from(paragraph.getElementsByTagNameNS(wordNamespace,'t')).some(t=>t.textContent)||paragraph.getElementsByTagNameNS(wordNamespace,'drawing').length)continue;
    const nodes=breaks.map(()=>{const marker='CONVERGEPAGE'+crypto.randomUUID();pageBreakMarkers.add(marker);
      const p=xml.createElementNS(wordNamespace,'w:p'),r=xml.createElementNS(wordNamespace,'w:r'),t=xml.createElementNS(wordNamespace,'w:t');
      t.textContent=marker;r.append(t);p.append(r);return p;});
    paragraph.replaceWith(...nodes);
  }
  const boundaries = Array.from(body.children).flatMap(paragraph => {
    if (paragraph.namespaceURI !== wordNamespace || paragraph.localName !== 'p') return [];
    const properties = child(child(paragraph, 'pPr'), 'sectPr');
    return properties ? [{ paragraph, properties }] : [];
  });
  const final = child(body, 'sectPr');
  const initialGeometry = geometryFromWord(boundaries[0]?.properties ?? final);
  const initialColumns=columnsFromWord(boundaries[0]?.properties??final);
  const rowPagination = Array.from(body.getElementsByTagNameNS(wordNamespace, 'tbl')).map(table =>
    Array.from(table.children).filter(row => row.namespaceURI === wordNamespace && row.localName === 'tr').map(row => {
      const cantSplit = child(child(row, 'trPr'), 'cantSplit');
      return !cantSplit || ['off', '0', 'false'].includes(cantSplit.getAttributeNS(wordNamespace, 'val') ?? '');
    }));
  const rowPins=Array.from(body.getElementsByTagNameNS(wordNamespace,'tbl')).map(table=>Array.from(table.children).filter(row=>row.namespaceURI===wordNamespace&&row.localName==='tr').map(row=>on(child(child(row,'trPr'),'tblHeader'))));
  const tableGrids = Array.from(body.getElementsByTagNameNS(wordNamespace,'tbl')).map(table=>{
    const grid=child(table,'tblGrid');
    // Only restore explicitly fixed tables; auto-fit grids are not final rendered widths.
    if(child(child(table,'tblPr'),'tblLayout')?.getAttributeNS(wordNamespace,'type')!=='fixed'||!grid)return null;
    const widths=Array.from(grid.children).filter(col=>col.namespaceURI===wordNamespace&&col.localName==='gridCol').map(col=>Math.round(Number(col.getAttributeNS(wordNamespace,'w'))/15));
    return widths.length>0&&widths.length<=100&&widths.every(w=>Number.isInteger(w)&&w>=1&&w<=2000)?widths:null;
  });
  const tableAppearance=Array.from(body.getElementsByTagNameNS(wordNamespace,'tbl')).map(tableAppearanceFromWord);
  const numberingPart=zip.file('word/numbering.xml');
  const listFormat=numberingPart?readWordNumbering(await numberingPart.async('string')):undefined;
  // Resolve the actual Word style cascade, not merely direct pPr/rPr.
  // Merge property attributes separately (e.g. inherited spacing.before
  // survives a direct spacing.after). Word's named hierarchy is flattened
  // into the existing collaborative formatting model, while retaining supported native custom definitions.
  const stylePart=zip.file('word/styles.xml');
  const stylesDoc=stylePart?parseXml(await stylePart.async('string')):undefined;
  const styles=new Map<string,Element>();
  const defaults=stylesDoc?.getElementsByTagNameNS(wordNamespace,'docDefaults')[0];
  const defaultParagraph=child(child(defaults,'pPrDefault'),'pPr'),defaultRun=child(child(defaults,'rPrDefault'),'rPr');
  for(const style of Array.from(stylesDoc?.getElementsByTagNameNS(wordNamespace,'style')??[])){
    const id=style.getAttributeNS(wordNamespace,'styleId');
    if(id&&id.length<=256)styles.set(id,style);
  }
  const styleChain=(id:string|null|undefined)=>{
    const result:Element[]=[],seen=new Set<string>();
    while(id&&styles.has(id)){
      if(seen.has(id)||result.length>=64)throw Error('Chuỗi kế thừa style Word không hợp lệ.');
      seen.add(id);const style=styles.get(id)!;result.unshift(style);id=child(style,'basedOn')?.getAttributeNS(wordNamespace,'val');
    }
    return result;
  };
  const mergeProps=(tag:string,layers:(Element|undefined)[])=>{
    const merged=xml.createElementNS(wordNamespace,'w:'+tag);
    for(const layer of layers)for(const prop of Array.from(layer?.children??[])){
      if(prop.namespaceURI!==wordNamespace)continue;
      const previous=child(merged,prop.localName);
      if(previous&&['ind','spacing','rFonts','shd'].includes(prop.localName)){
        for(const attr of Array.from(prop.attributes))previous.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
        if(prop.localName==='ind'){
          if(prop.hasAttributeNS(wordNamespace,'firstLine'))previous.removeAttributeNS(wordNamespace,'hanging');
          if(prop.hasAttributeNS(wordNamespace,'hanging'))previous.removeAttributeNS(wordNamespace,'firstLine');
        }
      }else{
        const copy=xml.importNode(prop,true);if(previous)previous.replaceWith(copy);else merged.append(copy);
      }
    }
    return merged;
  };
  function nativeChain(chain:Element[]):string|undefined{
    const result:NativeWordStyle[]=[];
    const val=(e:Element|undefined,n='val')=>e?.getAttributeNS(wordNamespace,n)??undefined;
    const num=(e:Element|undefined,n:string,min:number,max:number)=>{const raw=val(e,n);if(raw===undefined||!/^\d+$/.test(raw))return undefined;const value=Number(raw);return value>=min&&value<=max?value:undefined;};
    for(const element of chain){
      const id=val(element,'styleId');if(!id||builtinWordStyle(id))continue;
      if(val(element,'type')!=='paragraph')continue;
      const name=val(child(element,'name'))??id,basedOn=val(child(element,'basedOn'));
      const p=child(element,'pPr'),r=child(element,'rPr'),ind=child(p,'ind'),sp=child(p,'spacing');
      const paragraph:NonNullable<NativeWordStyle['paragraph']>={},run:NonNullable<NativeWordStyle['run']>={};
      const align=val(child(p,'jc'));if(align&&['left','right','center','both'].includes(align))paragraph.alignment=align as typeof paragraph.alignment;
      const indent:NonNullable<typeof paragraph.indent>={};
      for(const k of ['left','right','firstLine','hanging'] as const){const n=num(ind,k,0,5760);if(n!==undefined)indent[k]=n;}
      if(Object.keys(indent).length)paragraph.indent=indent;
      const spacing:NonNullable<typeof paragraph.spacing>={};
      for(const k of ['before','after','line'] as const){if(k==='line'&&val(sp,'lineRule')&&val(sp,'lineRule')!=='auto')continue;const n=num(sp,k,k==='line'?240:0,k==='line'?720:1440);if(n!==undefined)spacing[k]=n;}
      if(Object.keys(spacing).length)paragraph.spacing=spacing;
      const outline=num(child(p,'outlineLvl'),'val',0,8);if(outline!==undefined)paragraph.outlineLevel=outline;
      for(const [tag,k] of [['keepNext','keepNext'],['keepLines','keepLines'],['widowControl','widowControl'],['pageBreakBefore','pageBreakBefore']] as const){const item=child(p,tag);if(item)paragraph[k]=!['off','0','false'].includes(val(item)??'');}
      const font=safeFontFamily(val(child(r,'rFonts'),'ascii')??val(child(r,'rFonts'),'hAnsi'));if(font)run.font=font;
      const size=num(child(r,'sz'),'val',2,800);if(size!==undefined)run.size=size;
      const color=val(child(r,'color'));if(color&&/^[0-9a-f]{6}$/i.test(color))run.color=color;
      for(const [tag,k] of [['b','bold'],['i','italics'],['strike','strike']] as const){const item=child(r,tag);if(item)run[k]=!['off','0','false'].includes(val(item)??'');}
      result.push({id,name,...basedOn?{basedOn}:{},...Object.keys(paragraph).length?{paragraph}:{},...Object.keys(run).length?{run}:{}});
    }
    const raw=JSON.stringify(result);return decodeNativeWordStyles(raw)?raw:undefined;
  }
  // Preserve cached source pagination only when page-relative pictures need
  // it, and only if every cached boundary is at a top-level paragraph start.
  // Do not manufacture a split inside a text run or force reflow in ordinary docs.
  const cachedBreakParagraphs=new Set<Element>();
  const drawingNs='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
  const needsPhysicalPages=Array.from(body.getElementsByTagNameNS(drawingNs,'anchor')).some(anchor=>{
    const direct=(name:string)=>Array.from(anchor.children).find(e=>e.namespaceURI===drawingNs&&e.localName===name);
    return direct('positionH')?.getAttribute('relativeFrom')==='page'&&direct('positionV')?.getAttribute('relativeFrom')==='page'&&!!direct('wrapNone')&&!['1','true'].includes(anchor.getAttribute('behindDoc')??'')&&!/^ConvergeFixedPage-/.test(direct('docPr')?.getAttribute('name')??'');
  });
  if(needsPhysicalPages){
    const cache=Array.from(body.getElementsByTagNameNS(wordNamespace,'lastRenderedPageBreak'));
    const starts:Element[]=[];
    let valid=true;
    for(const marker of cache){
      let par=marker.parentElement;while(par&&!(par.namespaceURI===wordNamespace&&par.localName==='p'))par=par.parentElement;
      if(!par||par.parentElement!==body||starts.includes(par)){valid=false;break;}
      const visible=Array.from(par.getElementsByTagNameNS(wordNamespace,'*')).find(e=>e.localName==='lastRenderedPageBreak'||e.localName==='t'&&!!e.textContent||['drawing','br','tab','object','pict'].includes(e.localName));
      if(visible!==marker){valid=false;break;}starts.push(par);
    }
    if(valid)for(const par of starts){
      const previous=par.previousElementSibling;
      if(previous&&(pageBreakMarkers.has(previous.textContent??'')||child(child(previous,'pPr'),'sectPr')||Array.from(previous.getElementsByTagNameNS(wordNamespace,'br')).some(e=>e.getAttributeNS(wordNamespace,'type')==='page')))continue;
      if(previous)cachedBreakParagraphs.add(par);
    }
  }
  const paragraphFlow: ParagraphFlow[] = Array.from(body.getElementsByTagNameNS(wordNamespace, 'p')).map(paragraph => {
    const directParagraph = child(paragraph, 'pPr');
    const pStyleId=child(directParagraph,'pStyle')?.getAttributeNS(wordNamespace,'val');
    const chain=styleChain(pStyleId);
    const named=nativeChain(chain);
    const properties=mergeProps('pPr',[...(named?[defaultParagraph]:[]),...chain.map(style=>child(style,'pPr')),directParagraph]);
    const flags: Record<string, boolean> = {};
    for (const [word, html] of [['keepNext', 'data-keep-with-next'], ['keepLines', 'data-keep-lines-together'], ['widowControl', 'data-widow-control'], ['pageBreakBefore', 'data-page-break-before']] as const) {
      const item = child(properties, word);
      if (item) flags[html] = !['off', '0', 'false'].includes(item.getAttributeNS(wordNamespace, 'val') ?? '');
    }
    if(cachedBreakParagraphs.has(paragraph))flags['data-page-break-before']=true;
    const text = Array.from(paragraph.getElementsByTagNameNS(wordNamespace, 't')).map(item => item.textContent ?? '').join('');
    const metrics: Record<string, number> = {};
    const indent = child(properties, 'ind');
    for (const [word, css, factor, min, max] of [
      ['left','margin-left',1,0,384], ['right','margin-right',1,0,384],
      ['firstLine','text-indent',1,0,192], ['hanging','text-indent',-1,0,192],
    ] as const) {
      const raw = indent?.getAttributeNS(wordNamespace, word);
      if (raw == null || !/^-?\d+$/.test(raw)) continue;
      const value = Number(raw) / 15;
      if (value >= min && value <= max) metrics[css] = Math.round(value * factor * 100) / 100;
    }
    const spacing=child(properties,'spacing');
    for(const [word,css,factor,min,max] of [['before','margin-top',15,0,96],['after','margin-bottom',15,0,96],['line','line-height',240,1,3]] as const){
      const raw=spacing?.getAttributeNS(wordNamespace,word);
      if(raw==null||!/^\d+$/.test(raw))continue;
      if(word==='line' && ![null,'auto'].includes(spacing?.getAttributeNS(wordNamespace,'lineRule')??null))continue;
      const value=Number(raw)/factor;
      if(value>=min&&value<=max)metrics[css]=Math.round(value*100)/100;
    }
    const tabs=child(properties,'tabs');
    const stops=Array.from(tabs?.children??[]).flatMap(tab=>{
      const align=tab.getAttributeNS(wordNamespace,'val');
      const raw=tab.getAttributeNS(wordNamespace,'pos');
      if(!raw||!/^\d+$/.test(raw)||!['left','center','right'].includes(align??''))return [];
      return [{position:Number(raw)/15,align:align as TabStop['align']}];
    }).sort((a,b)=>a.position-b.position);
    const tabStops=validTabStops(stops)&&stops.length?stops:undefined;
    const appearance:Record<string,string>={};
    if(named)appearance['data-word-style-chain']=named;
    const fill=child(properties,'shd')?.getAttributeNS(wordNamespace,'fill');
    if(fill&&/^[0-9a-f]{6}$/i.test(fill))appearance['data-paragraph-background']='#'+fill.toLowerCase();
    const kind=[pStyleId,...chain.slice().reverse().map(style=>style.getAttributeNS(wordNamespace,'styleId'))].find(id=>id==='Title'||id==='Subtitle');
    if(kind)appearance['data-paragraph-kind']=kind.toLowerCase();
    const level=Number(child(properties,'outlineLvl')?.getAttributeNS(wordNamespace,'val')??-1);
    const heading=[pStyleId,...chain.slice().reverse().map(style=>style.getAttributeNS(wordNamespace,'styleId'))].map(id=>id?.match(/^Heading([1-6])$/i)).find(Boolean);
    if(level>=0&&level<=5)appearance['data-import-heading']=String(level+1);
    else if(heading)appearance['data-import-heading']=heading[1]!;
    const alignment=child(properties,'jc')?.getAttributeNS(wordNamespace,'val');
    if(alignment&&['left','center','right','both','start','end'].includes(alignment))appearance['data-import-align']=alignment==='both'?'justify':alignment==='start'?'left':alignment==='end'?'right':alignment;
    const borders=child(properties,'pBdr');
    const sides=['top','right','bottom','left'].filter(side=>child(borders,side));
    if(sides.length){
      const border=child(borders,sides[0]!);
      const style=border?.getAttributeNS(wordNamespace,'val');
      const width=Number(border?.getAttributeNS(wordNamespace,'sz'))/6;
      const color=border?.getAttributeNS(wordNamespace,'color');
      const padding=Number(border?.getAttributeNS(wordNamespace,'space'))/0.75;
      const styles:Record<string,string>={single:'solid',dashed:'dashed',dotted:'dotted',double:'double'};
      if(style&&styles[style]&&width>0&&width<=8&&color&&/^[0-9a-f]{6}$/i.test(color)){
        appearance['data-paragraph-border-style']=styles[style]!;
        appearance['data-paragraph-border-width']=String(Math.round(width*100)/100);
        appearance['data-paragraph-border-color']='#'+color.toLowerCase();
        appearance['data-paragraph-border-sides']=sides.length===4?'all':sides.join(',');
        if(padding>=0&&padding<=48)metrics.padding=Math.round(padding*100)/100;
      }
    }
    const highlightPalette:Record<string,string>={yellow:'#ffff00',green:'#00ff00',cyan:'#00ffff',magenta:'#ff00ff',blue:'#0000ff',red:'#ff0000',darkBlue:'#000080',darkCyan:'#008080',darkGreen:'#008000',darkMagenta:'#800080',darkRed:'#800000',darkYellow:'#808000',darkGray:'#808080',lightGray:'#c0c0c0',black:'#000000',white:'#ffffff'};
    const runs=Array.from(paragraph.getElementsByTagNameNS(wordNamespace,'r')).flatMap(run=>{
      const text=Array.from(run.children).filter(el=>el.namespaceURI===wordNamespace&&el.localName==='t').map(el=>el.textContent??'').join('');
      if(!text)return [];
      const directRun=child(run,'rPr');
      const character=styleChain(child(directRun,'rStyle')?.getAttributeNS(wordNamespace,'val'));
      const styleLayers=[...chain,...character].map(style=>child(style,'rPr'));
      const rpr=mergeProps('rPr',[...(named?[defaultRun]:[]),...styleLayers,directRun]);
      const toggle=(tag:string)=>{
       const enabled=(el:Element)=>!['0','off','false'].includes(el.getAttributeNS(wordNamespace,'val')??'');
       const def=child(defaultRun,tag);let value=def?enabled(def):false;
       // Match the effective formatting observed in Microsoft Word 16.0:
       // the nearest explicit property in the style chain wins.
       for(const layer of styleLayers){const item=child(layer,tag);if(item)value=enabled(item);}
       const direct=child(directRun,tag);return direct?enabled(direct):value;
      };
      const font=child(rpr,'rFonts')?.getAttributeNS(wordNamespace,'ascii')??child(rpr,'rFonts')?.getAttributeNS(wordNamespace,'hAnsi');
      const fontFamily=safeFontFamily(font)??undefined;
      const rawSize=child(rpr,'sz')?.getAttributeNS(wordNamespace,'val');
      const size=Number(rawSize)/2;
      const rawColor=child(rpr,'color')?.getAttributeNS(wordNamespace,'val');
      const rawFill=child(rpr,'shd')?.getAttributeNS(wordNamespace,'fill');
      const rawHighlight=child(rpr,'highlight')?.getAttributeNS(wordNamespace,'val');
      return [{text,...named?{bold:toggle('b'),italic:toggle('i'),strike:toggle('strike')}:{},fontFamily,fontSize:size>=1&&size<=400?size+'pt':undefined,color:rawColor&&/^[0-9a-f]{6}$/i.test(rawColor)?'#'+rawColor.toLowerCase():undefined,highlight:rawHighlight&&highlightPalette[rawHighlight]||rawFill&&/^[0-9a-f]{6}$/i.test(rawFill)&&'#'+rawFill.toLowerCase()||undefined}];
    });
    return { text, flags, metrics, tabStops, appearance, runs, list:listFormat?.(paragraph) };
  });
  const imageMarkers=new Map<string,ImportedWordImage>();
  const WP='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',PIC='http://schemas.openxmlformats.org/drawingml/2006/picture',A='http://schemas.openxmlformats.org/drawingml/2006/main';
  const wp=(el:Element,name:string)=>Array.from(el.children).find(x=>x.namespaceURI===WP&&x.localName===name);
  const imageDrawings=[...Array.from(body.getElementsByTagNameNS(WP,'inline')),...Array.from(body.getElementsByTagNameNS(WP,'anchor'))];
  // Word saves lastRenderedPageBreak markers when the source was laid out.
  // They are cached physical positions, not new forced page breaks.
  // Coalesce a cached marker immediately adjacent to an explicit break.
  const imagePages=new Map<Element,number>();
  let physicalPage=1,lastBoundary:'explicit'|'rendered'|undefined;
  function advance(kind:'explicit'|'rendered'){
    if(lastBoundary&&lastBoundary!==kind){lastBoundary=kind;return;}
    physicalPage++;lastBoundary=kind;
  }
  function scanPhysical(el:Element){
    if(el.namespaceURI===WP&&(el.localName==='anchor'||el.localName==='inline')){
      imagePages.set(el,physicalPage);lastBoundary=undefined;return;
    }
    if(el.namespaceURI===wordNamespace){
      if(el.localName==='lastRenderedPageBreak'){advance('rendered');return;}
      if(el.localName==='br'&&el.getAttributeNS(wordNamespace,'type')==='page'){advance('explicit');return;}
      if(el.localName==='t'&&el.textContent){lastBoundary=undefined;return;}
      if(el.localName==='p'){
        if(pageBreakMarkers.has(el.textContent??'')){advance('explicit');return;}
        if(on(child(child(el,'pPr'),'pageBreakBefore'))&&lastBoundary!=='explicit')advance('explicit');
      }
      if(el.localName==='pPr'||el.localName==='rPr'||el.localName==='sectPr')return;
    }
    for(const c of Array.from(el.children))scanPhysical(c);
  }
  for(const top of Array.from(body.children)){
    scanPhysical(top);
    const index=boundaries.findIndex(b=>b.paragraph===top);
    if(index>=0){
      const next=boundaries[index+1]?.properties??final;
      if((child(next,'type')?.getAttributeNS(wordNamespace,'val')??'nextPage')==='nextPage')advance('explicit');
    }
  }

  for(const drawing of imageDrawings){
    if(!drawing.getElementsByTagNameNS(PIC,'pic').length)continue;
    const props=wp(drawing,'docPr'),extent=wp(drawing,'extent');
    if(!props||!extent||drawing.getElementsByTagNameNS(A,'blip').length!==1)throw Error('Cấu trúc ảnh Word chưa hỗ trợ.');
    let cx=Number(extent.getAttribute('cx'))/9525,cy=Number(extent.getAttribute('cy'))/9525;
    const picture=drawing.getElementsByTagNameNS(PIC,'pic')[0]!;
    const fill=Array.from(picture.children).find(e=>e.namespaceURI===PIC&&e.localName==='blipFill');
    const shape=Array.from(picture.children).find(e=>e.namespaceURI===PIC&&e.localName==='spPr');
    const rect=fill&&Array.from(fill.children).find(e=>e.namespaceURI===A&&e.localName==='srcRect');
    const xfrm=shape&&Array.from(shape.children).find(e=>e.namespaceURI===A&&e.localName==='xfrm');
    const edit:Record<string,unknown>={};
    const crop=['l','t','r','b'].map(key=>Number(rect?.getAttribute(key)??0)/1000);
    if(crop.some(n=>!Number.isFinite(n)||n<0||n>90)||crop[0]!+crop[2]!>95||crop[1]!+crop[3]!>95)throw Error('Vùng cắt ảnh Word nằm ngoài phạm vi hỗ trợ.');
    const rounded=crop.map(n=>Math.round(n));
    if(rounded[0]!+rounded[2]!>95||rounded[1]!+rounded[3]!>95)throw Error('Vùng cắt ảnh Word quá nhỏ.');
    ['cropLeft','cropTop','cropRight','cropBottom'].forEach((key,i)=>{if(rounded[i])edit[key]=rounded[i];});
    const rawRotation=Number(xfrm?.getAttribute('rot')??0);
    const rotation=((rawRotation/60000)%360+360)%360;
    if(![0,90,180,270].includes(rotation))throw Error('Word: chỉ hỗ trợ xoay ảnh theo góc 90 độ.');
    if(rotation)edit.rotation=rotation;
    if(xfrm&&['1','true'].includes(xfrm.getAttribute('flipH')??''))edit.flipX=true;
    if(xfrm&&['1','true'].includes(xfrm.getAttribute('flipV')??''))edit.flipY=true;
    // Word uses unrotated shape extent for picture xfrm; the editor lays out
    // the bounding raster after rotating. Preserve the actual displayed ratio.
    if(rotation===90||rotation===270){
      const shapeExtent=xfrm&&Array.from(xfrm.children).find(e=>e.namespaceURI===A&&e.localName==='ext');
      const sw=Number(shapeExtent?.getAttribute('cx'))/9525,sh=Number(shapeExtent?.getAttribute('cy'))/9525;
      if(sw>0&&sh>0){cx=sh;cy=sw;}else [cx,cy]=[cy,cx];
    }
    if(!Number.isFinite(cx)||!Number.isFinite(cy)||cx<=0||cy<=0)throw Error('Kích thước ảnh Word không hợp lệ.');
    let par=drawing.parentElement;while(par&&!(par.namespaceURI===wordNamespace&&par.localName==='p'))par=par.parentElement;
    if(!par)throw Error('Không tìm thấy đoạn neo ảnh Word.');
    let top=par;while(top.parentElement&&top.parentElement!==body)top=top.parentElement;
    const section=boundaries.find(b=>b.paragraph===top||!!(top.compareDocumentPosition(b.paragraph)&Node.DOCUMENT_POSITION_FOLLOWING))?.properties??final;
    const geometry=geometryFromWord(section)??pageGeometry(DEFAULT_PAGE);
    const [short,long]=geometry.size==='Custom'?[geometry.customWidth,geometry.customHeight]:PAPER_SIZES[geometry.size];
    let available=((geometry.landscape?long!:short!)-geometry.left-geometry.right)*96/25.4;
    let cell=par.parentElement;while(cell&&cell!==body&&!(cell.namespaceURI===wordNamespace&&cell.localName==='tc'))cell=cell.parentElement;
    const cellWidth=cell?child(child(cell,'tcPr'),'tcW'):undefined;
    if(cellWidth?.getAttributeNS(wordNamespace,'type')==='dxa'){const w=Number(cellWidth.getAttributeNS(wordNamespace,'w'))/15;if(w>0)available=w;}
    const text=Array.from(par.getElementsByTagNameNS(wordNamespace,'t')).some(t=>!!t.textContent?.trim());
    const multiple=par.getElementsByTagNameNS(PIC,'pic').length>1;
    let layout:ImportedWordImage['layout']=text||multiple?'inline':'block';
    let alignment:ImportedWordImage['alignment']='center',fixed:ImportedWordImage['fixed'];
    const jc=child(child(par,'pPr'),'jc')?.getAttributeNS(wordNamespace,'val');
    if(jc==='left'||jc==='right'||jc==='center')alignment=jc;
    if(drawing.localName==='anchor'){
      const position=wp(drawing,'positionH'),horizontal=position&&wp(position,'align')?.textContent;
      if(horizontal==='left'||horizontal==='right'||horizontal==='center')alignment=horizontal;
      const vertical=wp(drawing,'positionV'),x=position&&wp(position,'posOffset'),y=vertical&&wp(vertical,'posOffset');
      const xMm=Number(x?.textContent)/36000,yMm=Number(y?.textContent)/36000;
      if(position?.getAttribute('relativeFrom')==='page'&&vertical?.getAttribute('relativeFrom')==='page'&&x&&y&&wp(drawing,'wrapNone')&&drawing.getAttribute('behindDoc')!=='1'&&drawing.getAttribute('behindDoc')!=='true'&&Number.isFinite(xMm)&&Number.isFinite(yMm)&&xMm>=0&&xMm<=1000&&yMm>=0&&yMm<=1000&&cell===body){
        // Prefer a bounded export hint, otherwise use explicit breaks and
        // Word's saved pagination cache when available. The cache can be stale.
        const hint=props.getAttribute('name')?.match(/^ConvergeFixedPage-([1-9][0-9]{0,2})$/);
        const page=hint?Number(hint[1]):imagePages.get(drawing)??1;
        if(page<=500){layout='fixed';fixed=[page,Math.round(xMm*10)/10,Math.round(yMm*10)/10];}
      }
      if(fixed)layout='fixed';
      else if(wp(drawing,'wrapSquare')||wp(drawing,'wrapTight')||wp(drawing,'wrapThrough'))layout='wrap';
      else if(drawing.getAttribute('behindDoc')==='1'||drawing.getAttribute('behindDoc')==='true')layout='behind';
      else if(wp(drawing,'wrapTopAndBottom')&&!text&&!multiple)layout='block';
      else layout='front';
    }
    const margins=['distT','distR','distB','distL'].map(key=>Math.max(0,Math.min(64,Math.round(Number(drawing.getAttribute(key)??wp(drawing,'wrapSquare')?.getAttribute(key)??0)/9525)||0)));
    const token='CVGWORDIMAGE'+crypto.randomUUID().replaceAll('-','');
    imageMarkers.set(token,{alt:(props.getAttribute('descr')||props.getAttribute('title')||'').slice(0,300),width:Math.max(10,Math.min(100,Math.round(cx/available*10000)/100)),height:Math.round(cy),displayWidth:cx,layout,fixed,alignment,margins,edit});
    props.setAttribute('descr',token);
  }
  const relationshipPart = zip.file('word/_rels/document.xml.rels');
  const relationships = relationshipPart ? parseXml(await relationshipPart.async('string')) : undefined;
  const settings = zip.file('word/settings.xml');
  const differentEven = settings ? on(parseXml(await settings.async('string')).getElementsByTagNameNS(wordNamespace,'evenAndOddHeaders')[0]) : false;
  const initialRunning = await sectionRunning(zip,relationships,boundaries[0]?.properties ?? final,differentEven);
  if (!boundaries.length && !tocMarkers.size && !pageBreakMarkers.size && !columnBreakMarkers.size && !equationMarkers.size && !imageMarkers.size) return { buffer, initialGeometry, initialRunning, initialColumns, rowPagination, rowPins, tableGrids, tableAppearance, paragraphFlow };
  const markers = new Map<string, ImportedSection>();
  let previousRunning=initialRunning;
  for (const [index, boundary] of boundaries.entries()) {
    // A paragraph stores properties for the section it ends. Its successor's
    // properties determine the start type that follows the boundary.
    const next = boundaries[index + 1]?.properties ?? final;
    const kind = child(next, 'type')?.getAttributeNS(wordNamespace, 'val') ?? 'nextPage';
    if (kind !== 'continuous' && kind !== 'nextPage') throw new Error('Tệp Word có kiểu ngắt phần chưa hỗ trợ.');
    const running = await sectionRunning(zip,relationships,next,differentEven,previousRunning);
    const currentColumns=columnsFromWord(boundary.properties),nextColumns=columnsFromWord(next);
    const transition=JSON.stringify(currentColumns)!==JSON.stringify(nextColumns);
    const nextGeometry=geometryFromWord(next);
    const columnOnly=transition&&kind==='continuous'&&JSON.stringify(geometryFromWord(boundary.properties))===JSON.stringify(nextGeometry)&&Object.entries(running).every(([key,value])=>JSON.stringify(value)===JSON.stringify((previousRunning as Record<string,unknown>)[key]));
    previousRunning={...previousRunning,...running};
    const marker = 'CONVERGESECTION' + crypto.randomUUID();
    markers.set(marker, { kind, ...readSectionOverrides({...running, geometry:nextGeometry}),columns:nextColumns,columnOnly });
    const paragraph = xml.createElementNS(wordNamespace, 'w:p');
    const run = xml.createElementNS(wordNamespace, 'w:r');
    const text = xml.createElementNS(wordNamespace, 'w:t');
    text.textContent = marker;
    run.append(text);
    paragraph.append(run);
    if(columnOnly&&Array.from(boundary.paragraph.children).every(e=>e.localName==='pPr')&&Array.from(child(boundary.paragraph,'pPr')?.children??[]).every(e=>e.localName==='sectPr'))boundary.paragraph.replaceWith(paragraph);
    else boundary.paragraph.after(paragraph);
  }
  zip.file('word/document.xml', new XMLSerializer().serializeToString(xml));
  return { buffer: await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }), markers, initialGeometry, initialRunning, rowPagination, rowPins, tableGrids, tableAppearance, paragraphFlow, tocMarkers, pageBreakMarkers, columnBreakMarkers, initialColumns, equationMarkers, imageMarkers };
}
