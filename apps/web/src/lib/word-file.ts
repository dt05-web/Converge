import {decodeNativeWordStyles,type NativeWordStyle} from '@converge/shared';
import {prepareWordReview,type WordReview} from './word-review';
import {rasterDimensions} from './interchange-raster';
import {citationInlineRuns,readCitationBibliography,citationBibliographyRuns,citationEntryRuns} from '@converge/shared';
import { chipText, visualImage, visualText, paragraphBorderSides, validBulletGlyph, runningParagraphs, type RunningRun, runningOffset, runningField, runningDesignKey, decodeRunningDesign, RUNNING_OPTIONS, applySectionLayout, basePaperDimensions, readSectionOverrides, samePageGeometry, validateContent, isSafeEmbeddedImage, isBookmarkId, isBookmarkLink, isSafeLink, MAX_BOOKMARK_LABEL, newFootnoteId, isFootnoteId, editorSchema, validTabStops, type DocumentContent, type PageGeometry, type SectionBreakKind } from '@converge/shared';
import type { PageLayout } from './page-settings';
import { pageDimensions } from './page-settings';
import { TableMap } from '@tiptap/pm/tables';
import { wordEquation } from './word-equations';
import {restoreWordRuns,cleanWordRun} from './word-run-format';
import {restoreWordLists,cleanWordList} from './word-list-format';
import { loadImageBytes, type ImageSource } from './asset-client';
import {assetReference,assetImageUrl} from '@converge/shared';
import { renderImageBlob } from './image-render';
import { readImageEdit, readImageLayout, imageMargins, fixedImageBox, readFixedImageAnchor } from '@converge/shared';

const twips = (mm: number) => Math.round(mm * 1440 / 25.4);
const px = (value: unknown) => typeof value === 'number' ? Math.round(value * 15) : undefined;
const color = (value:unknown)=>{
  if(typeof value!=='string')return undefined;
  if(/^#[0-9a-f]{6}$/i.test(value))return value.slice(1);
  const rgb=value.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if(rgb&&rgb.slice(1).every(x=>Number(x)<=255))return rgb.slice(1).map(x=>Number(x).toString(16).padStart(2,'0')).join('');
  return undefined;
};
const wordFont=(value:unknown)=>typeof value==='string'?value.replace(/^(['"])(.*)\1$/,'$2'):undefined;

type FixedWordPlan={breaks:number[];frames:{width:number;height:number;left:number;right:number}[]};
/** Move only export-time drawing runs into the paragraph on their physical
 * target page. The shared editor and source CRDT are not modified. */
function relocateFixedWordImages(content:DocumentContent,plan:FixedWordPlan|undefined){
  const root=structuredClone(content),fixed:DocumentContent[]=[];
  const top=root.content??[];
  const model=editorSchema.nodeFromJSON(root),positions:number[]=[];
  model.forEach((_node,pos)=>positions.push(pos));
  function collect(node:DocumentContent){
    if(!node.content)return;
    node.content=node.content.filter(child=>{if(child.type==='inlineImage'&&child.attrs?.imageLayout==='fixed'){fixed.push(child);return false;}collect(child);return true;});
  }
  collect(root);
  if(!fixed.length)return root;
  if(!plan?.frames.length)throw new Error('Chờ bố trí trang ổn định trước khi xuất ảnh cố định sang Word.');
  const starts=[0,...plan.breaks];
  const insertions=new Map<number,DocumentContent[]>();
  for(const image of fixed){
    const page=Math.min(readFixedImageAnchor(image.attrs!)[0],plan.frames.length)-1;
    const from=starts[page]??0,to=starts[page+1]??model.content.size;
    const index=positions.findIndex((pos,i)=>pos>=from&&pos<to&&['paragraph','heading'].includes(top[i]!.type??''));
    if(index>=0){const target=top[index]!;target.content=[image,...target.content??[]];}
    else{
      const first=positions.findIndex(pos=>pos>=from),at=first>=0?first:top.length;
      const list=insertions.get(at)??[];list.push(image);insertions.set(at,list);
    }
  }
  root.content=[];
  for(let i=0;i<=top.length;i++){const images=insertions.get(i);if(images)root.content.push({type:'paragraph',content:images});if(i<top.length)root.content.push(top[i]!);}
  return root;
}
export async function exportWord(content: DocumentContent, layout: PageLayout,userId?:string,fixedPlan?:FixedWordPlan,review?:WordReview): Promise<Blob> {
  const d = await import('docx');
  // Review coordinates describe the exact source model, not relocated fixed objects.
  if(review&&JSON.stringify(content).includes('"imageLayout":"fixed"'))throw Error('Word rà soát chưa hỗ trợ ảnh neo trang cố định.');
  const prepared=prepareWordReview(d,relocateFixedWordImages(validateContent(content),fixedPlan),review);
  const data=prepared.content;
  const nativeStyles=new Map<string,NativeWordStyle>();
  const collectStyles=(node:DocumentContent)=>{const chain=decodeNativeWordStyles(node.attrs?.wordStyleChain);for(const style of chain??[]){const old=nativeStyles.get(style.id);if(old&&JSON.stringify(old)!==JSON.stringify(style))throw Error('Hai định nghĩa style Word trùng ID nhưng khác nội dung. Hãy đặt lại kiểu đoạn trước khi xuất.');nativeStyles.set(style.id,style);if(nativeStyles.size>256)throw Error('Quá nhiều kiểu đoạn Word.');}for(const child of node.content??[])collectStyles(child);};
  collectStyles(data);
  let running = layout;
  const tocFormats: { font: string; size: number; spacing: number }[] = [];
  const nativeCrops=new Map<string,{crop:number[];name:string}>();
  const numbering: import('docx').INumberingOptions['config'][number][]=[];
  let listSerial=0;
  const align = (value: unknown) => value === 'center' ? d.AlignmentType.CENTER : value === 'right' ? d.AlignmentType.RIGHT : value === 'justify' ? d.AlignmentType.JUSTIFIED : d.AlignmentType.LEFT;
  async function imageRun(a:Record<string,unknown>,cellWidth?:number){
    const original=await loadImageBytes(a,userId),edit=readImageEdit(a);
    const layoutMode=readImageLayout(a).layout;
    // Native DrawingML crop/flip/quarter-turn are lossless for ordinary
    // inline/block rasters. Effects and fixed-page placement still use the
    // existing rendered raster (Word's anchor geometry differs after rotation).
    const nativeTransform=(layoutMode==='inline'||layoutMode==='block')&&['image/png','image/jpeg'].includes(original.type)&&edit.brightness===100&&edit.contrast===100&&edit.opacity===100&&edit.borderWidth===0;
    const blob=await renderImageBlob(original,a);
    const type=blob.type==='image/jpeg'?'jpg':blob.type==='image/png'?'png':'webp';
    // Decode from the fetched immutable bytes; do not embed an authenticated URL in Word.
    const objectUrl=URL.createObjectURL(blob);
    const image=new Image();
    let bytes=new Uint8Array(await blob.arrayBuffer());
    let outType: 'png'|'jpg'=type==='jpg'?'jpg':'png';
    try{
      image.src=objectUrl;await image.decode();
      if(type==='webp'){
        const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
        canvas.getContext('2d')!.drawImage(image,0,0);
        bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]!),c=>c.charCodeAt(0));
      }
    }finally{URL.revokeObjectURL(objectUrl);}
    const page = pageDimensions(running);
    const widthLimit = (cellWidth ?? (page.width - running.left - running.right) * 96 / 25.4) * Number(a.width ?? 100) / 100;
    const imageLayout=readImageLayout(a);
    const heightLimit = Math.max(1, (page.height - running.top - running.bottom) * 96 / 25.4 - Math.max(cellWidth === undefined ? 16 : 64,imageLayout.margin*2+(imageLayout.caption?120:0)));
    const fixedFrame=imageLayout.layout==='fixed'&&fixedPlan?.frames.length?fixedPlan.frames[Math.min(readFixedImageAnchor(a)[0],fixedPlan.frames.length)-1]:undefined;
    const fixedBox=fixedFrame?fixedImageBox(a,fixedFrame,image.width,image.height):undefined;
    const width = fixedBox?.width??Math.max(1,Math.min(widthLimit,edit.heightPx===null?heightLimit*image.width/image.height:widthLimit));
    const height = Math.round(fixedBox?.height??Math.max(1, Math.round(edit.heightPx===null?width*image.height/image.width:Math.min(edit.heightPx,heightLimit))));
    const mode=imageLayout.layout,[top,right,bottom,left]=imageMargins(a).map(n=>n*9525);
    const floating:import('docx').IFloating|undefined=fixedBox?{
      horizontalPosition:{relative:d.HorizontalPositionRelativeFrom.PAGE,offset:Math.round(fixedBox.x*9525)},
      verticalPosition:{relative:d.VerticalPositionRelativeFrom.PAGE,offset:Math.round(fixedBox.y*9525)},allowOverlap:true,lockAnchor:true,layoutInCell:false,behindDocument:false,wrap:{type:d.TextWrappingType.NONE},
    }:['wrap','behind','front'].includes(mode)?{
      horizontalPosition:{relative:d.HorizontalPositionRelativeFrom.COLUMN,align:a.alignment==='right'?d.HorizontalPositionAlign.RIGHT:mode!=='wrap'&&a.alignment==='center'?d.HorizontalPositionAlign.CENTER:d.HorizontalPositionAlign.LEFT},
      verticalPosition:{relative:d.VerticalPositionRelativeFrom.PARAGRAPH,offset:0},allowOverlap:mode!=='wrap',layoutInCell:true,
      behindDocument:mode==='behind',margins:{top,right,bottom,left},wrap:{type:mode==='wrap'?d.TextWrappingType.SQUARE:d.TextWrappingType.NONE,side:a.alignment==='right'?d.TextWrappingSide.LEFT:d.TextWrappingSide.RIGHT,margins:{distT:top,distR:right,distB:bottom,distL:left}},
    }:undefined;
    let name=fixedBox?'ConvergeFixedPage-'+Math.min(readFixedImageAnchor(a)[0],fixedPlan!.frames.length):'Ảnh';
    let displayWidth=Math.max(1,Math.round(width)),displayHeight=height;
    let native:Partial<import('docx').IMediaTransformation>={};
    if(nativeTransform&&(edit.rotation||edit.flipX||edit.flipY||edit.cropLeft||edit.cropTop||edit.cropRight||edit.cropBottom)){
      bytes=new Uint8Array(await original.arrayBuffer());outType=original.type==='image/jpeg'?'jpg':'png';
      if(edit.rotation===90||edit.rotation===270)[displayWidth,displayHeight]=[displayHeight,displayWidth];
      native={rotation:edit.rotation,flip:{horizontal:edit.flipX,vertical:edit.flipY}};
      const crop=[edit.cropLeft,edit.cropTop,edit.cropRight,edit.cropBottom];
      if(crop.some(Boolean)){const marker='ConvergeCrop'+crypto.randomUUID().replaceAll('-','');nativeCrops.set(marker,{crop,name});name=marker;}
    }
    return new d.ImageRun({type:outType,data:bytes,...floating?{floating}:{},transformation:{width:displayWidth,height:displayHeight,...native},altText:{title:String(a.alt??''),description:String(a.alt??''),name}});
  }
  function runProperties(marks:NonNullable<DocumentContent['marks']>):import('docx').IRunPropertiesOptions {
    const style = marks.find(m => m.type === 'textStyle')?.attrs ?? {};
    const size = typeof style.fontSize === 'string' ? Math.round(parseFloat(style.fontSize) * (style.fontSize.endsWith('px') ? 1.5 : 2)) : undefined;
    return { bold: marks.some(m=>m.type==='bold'), italics: marks.some(m=>m.type==='italic'), strike: marks.some(m=>m.type==='strike'), superScript: marks.some(m=>m.type==='scriptPosition' && m.attrs?.position==='super'), subScript: marks.some(m=>m.type==='scriptPosition' && m.attrs?.position==='sub'), underline: marks.some(m=>m.type==='underline') ? {} : undefined, font: wordFont(style.fontFamily), size, color: color(style.color), shading: color(marks.find(m=>m.type==='highlight')?.attrs?.color ?? style.backgroundColor) ? { fill: color(marks.find(m=>m.type==='highlight')?.attrs?.color ?? style.backgroundColor)! } : undefined };
  }
  async function runs(nodes: DocumentContent[] = [],cellWidth?:number): Promise<import('docx').ParagraphChild[]> {
    return (await Promise.all(nodes.map(async(node):Promise<import('docx').ParagraphChild[]> => {
      if(node.type==='inlineImage')return [await imageRun(node.attrs??{},cellWidth)];
      if (node.type === 'equationInline') return [wordEquation(d,node.attrs?.latex,false)];
      if (node.type === 'hardBreak') return [new d.TextRun({ break: 1 })];
      if(node.type==='citationInline')return citationInlineRuns(node.attrs).map(r=>new d.TextRun({text:r.text,italics:r.italic===true}));
      if(node.type==='smartChip')return [new d.TextRun({text:chipText(node.attrs)})];
      if (node.type === 'documentTab') return [new d.TextRun({ children: [new d.Tab()] })];
      if (node.type === 'footnote') {
        const paragraphs:DocumentContent[][]=[[]];
        for(const child of node.content??[]){if(child.type==='footnoteParagraphBreak')paragraphs.push([]);else paragraphs.at(-1)!.push(child);}
        return [new d.FootnoteReferenceRun({children:await Promise.all(paragraphs.map(async children=>new d.Paragraph({children:await runs(children,cellWidth)})))})];
      }
      if (node.type === 'bookmark' && isBookmarkId(node.attrs?.id)) return [new d.Bookmark({ id: node.attrs.id, children: [] })];
      if (node.type !== 'text') return runs(node.content,cellWidth);
      const marks=node.marks??[],link=marks.find(m=>m.type==='link')?.attrs?.href;
      const options:import('docx').IRunOptions={text:node.text??'',...runProperties(marks)};
      const change=prepared.changes.get(node);
      if(change){
        const metadata={id:change.id,author:change.author,date:change.date};
        if(change.kind==='format')return [new d.TextRun({...options,revision:{...runProperties(change.previousMarks??[]),...metadata}})];
        return [change.kind==='insert'?new d.InsertedTextRun({...options,...metadata}):new d.DeletedTextRun({...options,...metadata})];
      }
      const run=new d.TextRun(options);
      const items:import('docx').ParagraphChild[] = [isBookmarkLink(link)?new d.InternalHyperlink({anchor:link.slice(1),children:[run]}):isSafeLink(link)?new d.ExternalHyperlink({link,children:[run]}):run];
      const boundaries=prepared.boundaries.get(node);
      return boundaries?[...boundaries.start.map(id=>new d.CommentRangeStart(id)),...items,...boundaries.end.flatMap(id=>[new d.CommentRangeEnd(id),...([id,...(prepared.replyRefs.get(id)??[])].map(ref=>new d.TextRun({children:[new d.CommentReference(ref)]})))])]:items;
    }))).flat();
  }
  function paragraphProperties(node:DocumentContent):import('docx').IParagraphPropertiesOptionsBase{
    const a=node.attrs??{};
      const headings = [d.HeadingLevel.HEADING_1,d.HeadingLevel.HEADING_2,d.HeadingLevel.HEADING_3,d.HeadingLevel.HEADING_4,d.HeadingLevel.HEADING_5,d.HeadingLevel.HEADING_6];
      const borderStyle = a.paragraphBorderStyle==='dashed'?d.BorderStyle.DASHED:a.paragraphBorderStyle==='dotted'?d.BorderStyle.DOTTED:a.paragraphBorderStyle==='double'?d.BorderStyle.DOUBLE:d.BorderStyle.SINGLE;
      const borderSpec={style:borderStyle,size:Math.round(Number(a.paragraphBorderWidth??0)*6),color:color(a.paragraphBorderColor)??'000000',space:Math.round(Number(a.paragraphPadding??0)*0.75)};
      const paragraphBorder=Number(a.paragraphBorderWidth)>0?Object.fromEntries(paragraphBorderSides(a.paragraphBorderSides).map(side=>[side,borderSpec])):undefined;
      return {
        border:paragraphBorder,
        shading:color(a.paragraphBackground)?{fill:color(a.paragraphBackground)!}:undefined,
        style:decodeNativeWordStyles(a.wordStyleChain)?.at(-1)?.id??(a.paragraphKind==='title'?'Title':a.paragraphKind==='subtitle'?'Subtitle':undefined),
        heading: node.type === 'heading'&&!decodeNativeWordStyles(a.wordStyleChain) ? headings[Math.max(0, Math.min(5, Number(a.level ?? 1) - 1))] : undefined,
        alignment: align(a.textAlign),
        tabStops: validTabStops(a.tabStops) ? a.tabStops.map(stop => ({ type: stop.align, position: Math.round(stop.position * 15) })) : undefined,
        spacing: { before: px(a.spaceBefore), after: px(a.spaceAfter), line: typeof a.paragraphLineHeight === 'number' ? Math.round(a.paragraphLineHeight * 240) : undefined },
        indent: { left: px(a.indentLeft), right: px(a.indentRight), firstLine: Number(a.indentFirst ?? 0) >= 0 ? px(a.indentFirst) : undefined, hanging: Number(a.indentFirst ?? 0) < 0 ? px(-Number(a.indentFirst)) : undefined },
        pageBreakBefore: typeof a.pageBreakBefore === 'boolean' ? a.pageBreakBefore : undefined,
        keepNext: typeof a.keepWithNext === 'boolean' ? a.keepWithNext : node.type === 'heading' ? true : undefined,
        keepLines: typeof a.keepLinesTogether === 'boolean' ? a.keepLinesTogether : undefined,
        widowControl: typeof a.widowControl === 'boolean' ? a.widowControl : undefined,
      };
  }
  async function blocks(nodes: DocumentContent[] = [], cellWidth?: number, listDepth=0, numberedFirst?:{reference:string;level:number},outlineReference?:{reference:string;baseDepth:number}): Promise<(import('docx').Paragraph | import('docx').Table | import('docx').TableOfContents)[]> {
    const result: (import('docx').Paragraph | import('docx').Table | import('docx').TableOfContents)[] = [];
    for (const [nodeIndex,node] of nodes.entries()) {
      const a = node.attrs ?? {};
      if(node.type==='citationBibliography'){const bibliography=readCitationBibliography(a);if(bibliography){result.push(new d.Paragraph({text:bibliography.title,heading:d.HeadingLevel.HEADING_2}));for(const runs of citationBibliographyRuns(a))result.push(new d.Paragraph({children:runs.map(r=>new d.TextRun({text:r.text,italics:r.italic===true})),indent:{left:360,hanging:360}}));}continue;}
      if(node.type==='citationEntry'&&a.hidden===true)continue;
      if(node.type==='citationEntry'){result.push(new d.Paragraph({children:citationEntryRuns(a).map(r=>new d.TextRun({text:r.text,italics:r.italic===true})),indent:{left:360,hanging:360}}));continue;}
      if (node.type === 'documentToc') {
        const range = String(a.minLevel ?? 1) + '-' + String(a.maxLevel ?? 6);
        if (cellWidth !== undefined) {
          // Word cannot nest this block SDT in the docx library's table-cell model.
          // A real field remains refreshable rather than a misleading static list.
          result.push(new d.Paragraph({ children: [new d.SimpleField('TOC \\o "' + range + '" \\h' + (a.tocStyle === 'links' ? ' \\n' : ''), 'Mục lục — cập nhật trường trong Word')] }));
        } else {
          tocFormats.push({ font: String(a.tocFont ?? 'Be Vietnam Pro'), size: Number(a.tocSize ?? 14), spacing: Number(a.tocSpacing ?? 1.5) });
          result.push(new d.TableOfContents('Mục lục', { headingStyleRange: range, hyperlink: true, beginDirty: true,
            ...(a.tocStyle === 'links' ? { pageNumbersEntryLevelsRange: range } : {}),
            tabLeader: a.tocStyle === 'dots' ? d.LeaderType.DOT : d.LeaderType.NONE }));
        }
        continue;
      }
      if(node.type==='equationBlock'){result.push(new d.Paragraph({children:[wordEquation(d,a.latex,true)],alignment:d.AlignmentType.CENTER}));continue;}
      if(node.type==='drawingBlock'||node.type==='chartBlock'){
        const kind=node.type==='drawingBlock'?'drawing':'chart',image=new Image();image.src=visualImage(kind,a.data);await image.decode();
        const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;canvas.getContext('2d')!.drawImage(image,0,0,1280,720);
        const bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]!),c=>c.charCodeAt(0));
        const page=pageDimensions(running),width=Math.max(1,Math.min(640,cellWidth??(page.width-running.left-running.right)*96/25.4,(page.height-running.top-running.bottom)*96/25.4*640/360));
        const description=visualText(kind,a.data).slice(0,300);
        result.push(new d.Paragraph({alignment:d.AlignmentType.CENTER,children:[new d.ImageRun({type:'png',data:bytes,transformation:{width:Math.round(width),height:Math.max(1,Math.round(width*360/640))},altText:{title:description,description,name:kind}})]}));continue;
      }
      if (node.type === 'pageBreak') { result.push(new d.Paragraph({ children: [new d.PageBreak()] })); continue; }
      if(node.type==='columnBreak'){result.push(new d.Paragraph({children:[new d.ColumnBreak()]}));continue;}
            if (node.type === 'embeddedImage') {
        const imageLayout=readImageLayout(a);
        const run=await imageRun(a,cellWidth);
        result.push(new d.Paragraph({ alignment: align(a.alignment), spacing:{before:imageLayout.margin*15,after:imageLayout.caption?0:imageLayout.margin*15},keepNext:!!imageLayout.caption, children:[run] }));
        if(imageLayout.caption)result.push(new d.Paragraph({alignment:align(a.alignment),spacing:{before:60,after:imageLayout.margin*15},children:[new d.TextRun({text:imageLayout.caption,size:20})]}));
        continue;
      }
      if (node.type === 'table') {
        const rows: import('docx').TableRow[] = [];
        const sourceRows = node.content ?? [];
        const columns = Math.max(1, TableMap.get(editorSchema.nodeFromJSON(node)).width);
        const page = pageDimensions(running);
        const explicit = (sourceRows[0]?.content ?? []).flatMap(cell => Array.isArray(cell.attrs?.colwidth) ? cell.attrs.colwidth : []);
        const widths = explicit.length === columns && explicit.every(w => typeof w === 'number' && Number.isFinite(w) && w > 0) ? explicit.map(w => Math.round(w * 15)) : undefined;
        const tableWidth = widths ? widths.reduce((a,b)=>a+b,0) / 15 : cellWidth ?? (page.width - running.left - running.right) * 96 / 25.4;
        const firstBodyRow = sourceRows.findIndex(row => row.attrs?.pinHeader===false || row.attrs?.pinHeader!==true && row.content?.some(cell => cell.type !== 'tableHeader'));
        const headerCanRepeat = firstBodyRow > 0 && !sourceRows.slice(0, firstBodyRow).some((row, index) =>
          row.content?.some(cell => index + Number(cell.attrs?.rowspan ?? 1) > firstBodyRow));
        for (const [index, row] of sourceRows.entries()) {
          const cells: import('docx').TableCell[] = [];
          for (const cell of row.content ?? []) {
            const ca=cell.attrs??{};
            const explicitWidth=Array.isArray(ca.colwidth)&&ca.colwidth.every(w=>typeof w==='number'&&w>0)?ca.colwidth.reduce((a,b)=>a+b,0):undefined;
            const children = await blocks(cell.content, Math.max(1, (explicitWidth??tableWidth * Number(ca.colspan ?? 1) / columns) - Number(ca.cellPaddingLeft??10)-Number(ca.cellPaddingRight??10)));
            const borderStyles={solid:d.BorderStyle.SINGLE,dashed:d.BorderStyle.DASHED,dotted:d.BorderStyle.DOTTED,double:d.BorderStyle.DOUBLE,none:d.BorderStyle.NIL};
            const borders:import('docx').ITableCellBorders=Object.fromEntries(['Top','Right','Bottom','Left'].flatMap(side=>{
              const style=ca['border'+side+'Style'],width=ca['border'+side+'Width'],c=color(ca['border'+side+'Color']);
              if(style==null&&width==null&&!c)return [];
              return [[side.toLowerCase(),{style:style==='none'||width===0?d.BorderStyle.NIL:borderStyles[style as keyof typeof borderStyles]??d.BorderStyle.SINGLE,size:typeof width==='number'?Math.round(width*6):6,color:c??'000000'}]];
            }));
            const margins=Object.fromEntries(['Top','Right','Bottom','Left'].flatMap(side=>typeof ca['cellPadding'+side]==='number'?[[side.toLowerCase(),px(ca['cellPadding'+side])]]:[]));
            cells.push(new d.TableCell({ children: children.length ? children.filter((child): child is import('docx').Paragraph | import('docx').Table => child instanceof d.Paragraph || child instanceof d.Table) : [new d.Paragraph('')], columnSpan: Number(cell.attrs?.colspan??1), rowSpan: Number(cell.attrs?.rowspan??1), ...(explicitWidth?{width:{size:Math.round(explicitWidth*15),type:d.WidthType.DXA}}:{}), ...(color(ca.cellBackground)?{shading:{fill:color(ca.cellBackground)!}}:{}), ...(ca.cellVertical?{verticalAlign:ca.cellVertical==='middle'?d.VerticalAlignTable.CENTER:ca.cellVertical==='bottom'?d.VerticalAlignTable.BOTTOM:d.VerticalAlignTable.TOP}:{}), ...(Object.keys(margins).length?{margins}:{}), ...(Object.keys(borders).length?{borders}:{}) }));
          }
          rows.push(new d.TableRow({ children: cells, cantSplit: row.attrs?.splitAcrossPages !== true, tableHeader: headerCanRepeat && index < firstBodyRow ? true : undefined, ...(typeof row.attrs?.rowMinHeight==='number'?{height:{value:Math.round(row.attrs.rowMinHeight*15),rule:d.HeightRule.ATLEAST}}:{}) }));
        }
        if (rows.length) result.push(new d.Table({ rows, ...(a.tableAlign?{alignment:align(a.tableAlign)}:{}), ...(typeof a.tableIndent==='number'?{indent:{size:Math.round(a.tableIndent*15),type:d.WidthType.DXA}}:{}), ...(widths ? { columnWidths: widths, layout:d.TableLayoutType.FIXED, width:{size:widths.reduce((a,b)=>a+b,0),type:d.WidthType.DXA} } : {width:{size:100,type:d.WidthType.PERCENTAGE}}) }));
        continue;
      }
      if (['bulletList','orderedList','taskList'].includes(node.type??'')) {
        const compound=node.type==='orderedList'&&!!(outlineReference||a.numberingMode==='compound');
        const baseDepth=compound?(outlineReference?.baseDepth??listDepth):0;
        const level=Math.min(8,listDepth-baseDepth);
        const formats:Record<string,(typeof d.LevelFormat)[keyof typeof d.LevelFormat]>={decimal:d.LevelFormat.DECIMAL,'lower-alpha':d.LevelFormat.LOWER_LETTER,'upper-alpha':d.LevelFormat.UPPER_LETTER,'lower-roman':d.LevelFormat.LOWER_ROMAN,'upper-roman':d.LevelFormat.UPPER_ROMAN};
        const makeReference=(checked?:boolean)=>{
          const reference='converge-list-'+(++listSerial);
          const ordered=node.type==='orderedList';
          const glyph=node.type==='taskList'?(checked?'☑':'☐'):validBulletGlyph(a.bulletGlyph)?a.bulletGlyph:a.listStyle==='circle'?'○':a.listStyle==='square'?'▪':'•';
          numbering.push({reference,levels:Array.from({length:compound?9:level+1},(_,i)=>({level:i,
            format:compound?d.LevelFormat.DECIMAL:ordered?(formats[String(a.listStyle)]??d.LevelFormat.DECIMAL):d.LevelFormat.BULLET,
            text:compound?Array.from({length:i+1},(_,j)=>'%'+(j+1)).join('.')+'.':ordered?'%'+(i+1)+'.':glyph,
            start:compound?(i===level?Number(a.start??1):1):ordered?Number(a.start??1):1,
            alignment:d.AlignmentType.LEFT,style:{paragraph:{indent:{left:720*(i+1),hanging:360}}}
          }))});
          return reference;
        };
        const shared=node.type==='taskList'?null:compound&&outlineReference?outlineReference.reference:makeReference();
        for (const item of node.content ?? []) {
          const reference=shared??makeReference(item.attrs?.checked===true);
          result.push(...await blocks(item.content,cellWidth,listDepth+1,{reference,level},compound?{reference,baseDepth}:undefined));
        }
        continue;
      }
      if (node.type === 'blockquote') { result.push(...await blocks(node.content, cellWidth)); continue; }
      if (node.type === 'horizontalRule') { result.push(new d.Paragraph({ border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color:'999999' } } })); continue; }
      const change=prepared.paragraphChanges.get(node);
      result.push(new d.Paragraph({
        ...paragraphProperties(node),
        children:await runs(node.content,cellWidth),
        numbering:nodeIndex===0?numberedFirst:undefined,
        ...(change?{revision:{...paragraphProperties(change.previous),id:change.id,author:change.author,date:change.date}}:{})
      }));
    }
    return result;
  }
  const sections: import('docx').ISectionOptions[] = [];
  let nodes: DocumentContent[] = [];
  let kind: SectionBreakKind | undefined;
  let numberStart: number | undefined = layout.numberStart;
  let evenAndOddHeader = false;
  let sectionOverrides: ReturnType<typeof readSectionOverrides> | undefined;
  const emitted = new Map<string,string>();
  let column:import('docx').IColumnsAttributes|undefined;
  async function finishSection() {
    const children = await blocks(nodes);
    const [width, height] = basePaperDimensions(running);
    const page = {
      size: { width: twips(width), height: twips(height), orientation: running.landscape ? d.PageOrientation.LANDSCAPE : d.PageOrientation.PORTRAIT },
      margin: { top: twips(running.top), bottom: twips(running.bottom), left: twips(running.left), right: twips(running.right),header:twips(runningOffset(running.headerDistance,running.top)),footer:twips(runningOffset(running.footerDistance,running.bottom)) },
      pageNumbers: numberStart === undefined ? undefined : { start: numberStart },
    };
    function paragraph(region: 'header' | 'footer', variant: 'default' | 'first' | 'even') {
      const special = variant === 'first' && running.differentFirst ? (region === 'header' ? running.firstHeader : running.firstFooter)
        : variant === 'even' && running.differentEven ? (region === 'header' ? running.evenHeader : running.evenFooter) : running[region];
      const numbered = running.numbers && running.numberPosition === region && (variant !== 'first' || running.numberFirst);
      const field=runningField(region,variant==='first'&&running.differentFirst?'first':variant==='even'&&running.differentEven?'even':'default');
      const design=decodeRunningDesign(running[runningDesignKey(field)],special);
      const children:import('docx').ParagraphChild[]=[];
      if(design?.logo){
        const logo=design.logo;
        const heightLimit=Math.max(1,((region==='header'?running.top:running.bottom)-runningOffset(region==='header'?running.headerDistance:running.footerDistance,region==='header'?running.top:running.bottom))*96/25.4-4);
        const ratio=Math.min(1,heightLimit/logo.height);
        children.push(new d.ImageRun({type:logo.src.startsWith('data:image/jpeg')?'jpg':'png',data:Uint8Array.from(atob(logo.src.split(',')[1]!),c=>c.charCodeAt(0)),transformation:{width:Math.max(1,Math.round(logo.width*ratio)),height:Math.max(1,Math.round(logo.height*ratio))},altText:{title:logo.alt,description:logo.alt,name:logo.alt}}));
      }
      const paragraphs=design?runningParagraphs(design):[{runs:[{text:special}],align:'center' as const}];
      const props=(run:RunningRun)=>({bold:run.bold,italics:run.italic,underline:run.underline?{}:undefined,strike:run.strike,color:color(run.color),font:run.font,size:run.size===undefined?undefined:Math.round(run.size*2)});
      class StyledRunningField extends d.SimpleField {
        constructor(run:RunningRun){super(run.field!);this.root.push(new d.TextRun({...props(run),text:'1'}));}
      }
      return paragraphs.map((p,i)=>{
        const items:import('docx').ParagraphChild[]=i===0?children:[];
        for(const run of p.runs){
          if(run.text==='\n'){items.push(new d.TextRun({break:1}));continue;}
          if(run.field){items.push(new StyledRunningField(run));continue;}
          items.push(new d.TextRun({...props(run),text:run.text}));
        }
        const last=i===paragraphs.length-1;
        if(numbered&&last)items.push(new d.TextRun({children:[special||design?.logo?' · ':'',d.PageNumber.CURRENT,...(running.numberTotal?['/',d.PageNumber.TOTAL_PAGES]:[])]}));
        return new d.Paragraph({alignment:align(numbered&&last?running.numberAlign:p.align),children:items,spacing:{before:0,after:0}});
      });
    }
    const first = running.differentFirst || !running.numberFirst;
    evenAndOddHeader ||= running.differentEven;
    // Word inherits a running part from the previous section when its reference is absent.
    // Reuse that mechanism only when the effective rendered part is unchanged and
    // the Converge section has no explicit override for that region.
    function partNeeded(region:'header'|'footer',variant:'default'|'first'|'even'){
      const field=runningField(region,variant==='first'&&running.differentFirst?'first':variant==='even'&&running.differentEven?'even':'default');
      const signature=JSON.stringify([running[field],running[runningDesignKey(field)],running.numbers,running.numberPosition,running.numberAlign,running.numberTotal,variant==='first'?running.numberFirst:true,variant==='first'?running.differentFirst:variant==='even'?running.differentEven:false]);
      const key=region+':'+variant;
      const explicit=sectionOverrides?.[field]!=null||sectionOverrides?.[runningDesignKey(field)]!=null;
      const needed=!sectionOverrides||explicit||emitted.get(key)!==signature;
      if(needed)emitted.set(key,signature);
      return needed;
    }
    const headerPart=(variant:'default'|'first'|'even')=>partNeeded('header',variant)?new d.Header({children:paragraph('header',variant)}):undefined;
    const footerPart=(variant:'default'|'first'|'even')=>partNeeded('footer',variant)?new d.Footer({children:paragraph('footer',variant)}):undefined;
    sections.push({
      properties: { page, type: kind, titlePage: first, ...(column?{column}:{column:{count:1}}) },
      headers: { default: headerPart('default'), first: first ? headerPart('first') : undefined, even: headerPart('even') },
      footers: { default: footerPart('default'), first: first ? footerPart('first') : undefined, even: footerPart('even') },
      children: children.length ? children : [new d.Paragraph('')],
    });
    nodes = [];
  }
  for (const node of data.content ?? []) {
    if(node.type==='columnRegion'){
      if(nodes.length){await finishSection();kind='continuous';numberStart=undefined;}
      column={count:Number(node.attrs?.count??2),space:twips(Number(node.attrs?.gap??12)),separate:node.attrs?.separator===true,equalWidth:true};
      nodes=node.content??[];await finishSection();column=undefined;kind='continuous';numberStart=undefined;
      continue;
    }
    if (node.type !== 'sectionBreak') { nodes.push(node); continue; }
    await finishSection();
    const overrides = readSectionOverrides(node.attrs!);
    sectionOverrides = overrides;
    numberStart = overrides.numberStart ?? undefined;
    const next = applySectionLayout(running, overrides);
    kind = samePageGeometry(running, next) ? node.attrs!.kind as SectionBreakKind : 'nextPage';
    running = next;
  }
  if(nodes.length||!sections.length||data.content?.at(-1)?.type!=='columnRegion')await finishSection();
  const doc = new d.Document({ ...(prepared.comments.length?{comments:{children:prepared.comments}}:{}), sections, numbering:{config:numbering}, evenAndOddHeaderAndFooters: evenAndOddHeader, background: { color: layout.color.slice(1) }, styles:{paragraphStyles:[{id:'Subtitle',name:'Subtitle',basedOn:'Normal',next:'Normal',run:{size:30,color:'666666'},paragraph:{spacing:{after:120,line:300}}},...nativeStyles.values()]} });
  const blob = await d.Packer.toBlob(doc);
  if (!tocFormats.length&&!nativeCrops.size) return blob;
  // Native Word TOC fields remain refreshable. Cache per-control formatting
  // in the SDT tag and apply real paragraph/run properties to cached entries.
  // The tag uses only schema-validated font names and numeric bounds.
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  let xml = await zip.file('word/document.xml')!.async('string');
  if(nativeCrops.size){
    const found=new Set<string>();
    xml=xml.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/gu, drawing=>{
      const marker=drawing.match(/<wp:docPr\b[^>]*\bname="(ConvergeCrop[0-9a-f]{32})"/)?.[1];
      if(!marker)return drawing;
      const record=nativeCrops.get(marker);if(!record||found.has(marker)||!drawing.includes('<a:srcRect/>'))throw Error('Không bảo toàn được crop Word.');
      found.add(marker);const [l,t,r,b]=record.crop.map(n=>n*1000);
      return drawing.replace('name="'+marker+'"','name="'+record.name+'"').replace('<a:srcRect/>','<a:srcRect l="'+l+'" t="'+t+'" r="'+r+'" b="'+b+'"/>');
    });
    if(found.size!==nativeCrops.size)throw Error('Không tìm thấy đủ ảnh crop trong Word.');
  }
  let index = 0;
  const formatted = xml.replace(/<w:sdt>[\s\S]*?<\/w:sdt>/gu, control => {
    if (!control.includes('w:val="Table of Contents"')) return control;
    const settings = tocFormats[index++];
    if (!settings) return control;
    const tag = 'converge-toc|' + settings.font + '|' + settings.size + '|' + settings.spacing;
    const font = settings.font;
    const runSize = Math.round(settings.size * 1.5);
    const line = Math.round(settings.spacing * 240);
    const runProperties = '<w:rFonts w:ascii="' + font + '" w:hAnsi="' + font + '" w:eastAsia="' + font + '" w:cs="' + font + '"/><w:sz w:val="' + runSize + '"/><w:szCs w:val="' + runSize + '"/>';
    return control.replace('</w:sdtPr>', '<w:tag w:val="' + tag + '"/></w:sdtPr>')
      .replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/gu, (_, properties: string) => {
        if (!/<w:pStyle w:val="TOC[1-6]"/u.test(properties)) return '<w:pPr>' + properties + '</w:pPr>';
        return '<w:pPr>' + properties.replace(/<w:spacing\b[^>]*\/>/gu, '') + '<w:spacing w:line="' + line + '" w:lineRule="auto"/><w:rPr>' + runProperties + '</w:rPr></w:pPr>';
      })
      .replace(/<w:r>(?=<w:t\b)/gu, '<w:r><w:rPr>' + runProperties + '</w:rPr>');
  });
  if (index !== tocFormats.length) throw new Error('Không bảo toàn được cấu hình mục lục Word.');
  zip.file('word/document.xml', formatted);
  return zip.generateAsync({ type: 'blob', mimeType: blob.type, compression: 'DEFLATE' });
}

// Reject oversized or malformed ZIP directories before decompression.
export function checkWordArchive(buffer: ArrayBuffer) {
  if (buffer.byteLength > 10_000_000 || buffer.byteLength < 22) throw new Error('Tệp Word phải nhỏ hơn 10 MB.');
  const v = new DataView(buffer);
  let e = buffer.byteLength - 22;
  while (e >= Math.max(0,buffer.byteLength-65557) && v.getUint32(e,true)!==0x06054b50) e--;
  if (e<Math.max(0,buffer.byteLength-65557)) throw new Error('Tệp không phải DOCX hợp lệ.');
  const count=v.getUint16(e+10,true), start=v.getUint32(e+16,true), length=v.getUint32(e+12,true);
  if(count>2000 || start+length>e || v.getUint16(e+4,true)!==0 || v.getUint16(e+6,true)!==0) throw new Error('Gói Word không được hỗ trợ.');
  let pos=start,total=0;
  for(let i=0;i<count;i++){if(pos+46>e||v.getUint32(pos,true)!==0x02014b50)throw new Error('Gói Word bị lỗi.');total+=v.getUint32(pos+24,true);if(total>30_000_000)throw new Error('Nội dung Word giải nén quá lớn.');pos+=46+v.getUint16(pos+28,true)+v.getUint16(pos+30,true)+v.getUint16(pos+32,true);}
}
export async function importWordContent(file: File,storeImage?:(file:File)=>Promise<ImageSource>): Promise<{ content: DocumentContent; initialGeometry?: PageGeometry; initialRunning?: Partial<PageLayout> }> {
  if (!/\.docx$/i.test(file.name) || file.size>10_000_000) throw new Error('Chọn tệp .docx tối đa 10 MB.');
  const source=await file.arrayBuffer();checkWordArchive(source);
  const {assertNoWordReview}=await import('./word-review-import');await assertNoWordReview(source);
  const { prepareWordSections } = await import('./word-sections');
  const { buffer: arrayBuffer, markers, initialGeometry, initialRunning, rowPagination, rowPins, tableGrids, tableAppearance, paragraphFlow, tocMarkers, pageBreakMarkers, columnBreakMarkers, initialColumns, equationMarkers, imageMarkers } = await prepareWordSections(source);
  const mammoth=await import('mammoth');
  const result=await mammoth.convertToHtml({arrayBuffer},{
    externalFileAccess:false,includeEmbeddedStyleMap:false,ignoreEmptyParagraphs:false,
    convertImage:mammoth.images.imgElement(async image=>{
      if (!['image/png','image/jpeg','image/webp'].includes(image.contentType)) throw new Error('Tệp Word chứa định dạng ảnh chưa hỗ trợ.');
      const raw=await image.readAsBase64String();
      const src='data:'+image.contentType+';base64,'+raw;
      // Decode once to distinguish stretched images from natural-ratio images.
      const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
      const rasterFile=new File([bytes],'word-image.'+(image.contentType==='image/jpeg'?'jpg':image.contentType.split('/')[1]),{type:image.contentType});
      if(bytes.length>8*1024*1024)throw Error('Ảnh Word vượt 8 MB.');
      if(image.contentType==='image/png'||image.contentType==='image/jpeg')rasterDimensions(bytes,image.contentType==='image/png'?'png':'jpeg');
      const bitmap=await createImageBitmap(rasterFile);
      const natural={'data-import-natural-width':String(bitmap.width),'data-import-natural-height':String(bitmap.height)};
      const pixels=bitmap.width*bitmap.height;bitmap.close();
      if(!pixels||pixels>12_000_000)throw Error('Ảnh Word vượt giới hạn điểm ảnh.');
      if(isSafeEmbeddedImage(src))return {src,...natural};
      if(!storeImage||raw.length>Math.ceil(8*1024*1024/3)*4)throw new Error('Ảnh Word lớn cần nhập vào tài liệu đang mở, tối đa 8 MB/ảnh.');
      const source=await storeImage(rasterFile);
      const ref=assetReference(source);
      if(ref)return {src:assetImageUrl(ref),...natural,'data-asset-id':ref.assetId,'data-asset-document-id':ref.assetDocumentId,...source.assetPending===true?{'data-asset-pending':'true'}:{}};
      if(isSafeEmbeddedImage(source.src))return {src:source.src,...natural};
      throw Error('Không lưu được ảnh Word.');
    }),
  });
  if(result.messages.some(message=>message.type==='error'))throw Error('Không thể đọc đầy đủ nội dung hoặc ảnh Word.');
  if(result.value.length>1_500_000)throw new Error('Nội dung Word quá dài.');
  // The detached template is inert. Rebuild only a small safe set of elements;
  // do not attach or inject third-party HTML into the page.
  const template=document.createElement('template');template.innerHTML=result.value;
  const allowed=new Set(['P','H1','H2','H3','H4','H5','H6','STRONG','B','EM','I','U','S','DEL','STRIKE','SUP','SUB','SPAN','MARK','BR','UL','OL','LI','BLOCKQUOTE','TABLE','TBODY','THEAD','TR','TD','TH','PRE','CODE','HR','A','IMG']);
  const container=document.createElement('div');
  // Mammoth emits references in sup/a and the note bodies in a generated list.
  // Move each body back into its own inline CRDT node before sanitizing HTML.
  const noteBodies = new Map(Array.from(template.content.querySelectorAll('li[id^="footnote-"]')).map(el => [el.id, el]));
  const usedNotes = new Set<Element>();
  for (const reference of Array.from(template.content.querySelectorAll('sup > a[href^="#footnote-"]'))) {
    const href = reference.getAttribute('href')!;
    const body = noteBodies.get(href.slice(1));
    if (!body || !reference.id.startsWith('footnote-ref-')) continue;
    const note = document.createElement('span'); note.dataset.footnoteId = newFootnoteId();
    const copy = body.cloneNode(true) as Element;
    copy.querySelectorAll('a[href^="#footnote-ref-"]').forEach(link => link.remove());
    const paragraphs = Array.from(copy.children);
    if (paragraphs.length && paragraphs.every(p => p.tagName === 'P')) {
      paragraphs.forEach((p, i) => { if (i) {const br=document.createElement('br');br.dataset.footnoteParagraphBreak='true';note.append(br);} note.append(...Array.from(p.childNodes)); });
    } else note.append(...Array.from(copy.childNodes));
    reference.parentElement!.replaceWith(note);
    usedNotes.add(body);
  }
  for (const body of usedNotes) { const list = body.parentElement; body.remove(); if (list && !list.children.length) list.remove(); }
  // Only attach row flags when the converted table/row structure matches the source.
  const tables = Array.from(template.content.querySelectorAll('table'));
  if (rowPagination && tables.length === rowPagination.length) {
    for (const [index, table] of tables.entries()) {
      const rows = Array.from(table.rows);
      const flags = rowPagination[index]!;
      if (rows.length === flags.length) rows.forEach((row, i) => row.setAttribute('data-split-across-pages', String(flags[i])));
      const widths=tableGrids?.[index];
      if(widths){
        const occupied=Array(widths.length).fill(0) as number[];
        const assignments:{cell:HTMLTableCellElement; width:number[]}[]=[];
        let valid=true;
        for(const row of rows){
          let col=0;
          for(const cell of Array.from(row.cells)){
            while(occupied[col]!>0)col++;
            const span=cell.colSpan;
            if(col+span>widths.length||occupied.slice(col,col+span).some(n=>n>0)){valid=false;break;}
            assignments.push({cell,width:widths.slice(col,col+span)});
            for(let i=col;i<col+span;i++)occupied[i]=cell.rowSpan;
            col+=span;
          }
          if(occupied.some(n=>n===0))valid=false;
          for(let i=0;i<occupied.length;i++)occupied[i]=Math.max(0,occupied[i]!-1);
        }
        if(valid&&occupied.every(n=>n===0))for(const a of assignments)a.cell.setAttribute('colwidth',a.width.join(','));
      }
      const appearance=tableAppearance?.length===tables.length?tableAppearance[index]:undefined;
      if(appearance&&appearance.rows.length===rows.length&&appearance.rows.every((r,i)=>r.cells.length===rows[i]!.cells.length&&r.cells.every((c,j)=>c.span===rows[i]!.cells[j]!.colSpan))){
        for(const [key,value] of Object.entries(appearance.attrs))table.setAttribute(key,value);
        appearance.rows.forEach((r,i)=>{
          for(const [key,value] of Object.entries(r.attrs))rows[i]!.setAttribute(key,value);
          r.cells.forEach((c,j)=>{for(const [key,value] of Object.entries(c.attrs))rows[i]!.cells[j]!.setAttribute(key,value);});
        });
      }
      const pins=rowPins?.[index];
      if(pins?.length===rows.length)rows.forEach((row,i)=>row.setAttribute('data-pin-header',String(pins[i])));
    }
  }
  // Mammoth may combine list paragraphs or omit empty nodes. Only restore
  // properties for an unambiguous text match; never attach them to a different paragraph.
  if (paragraphFlow) {
    const normalize = (value: string) => value.replace(/\s+/gu, '');
    const sourceByText = new Map<string, typeof paragraphFlow>();
    for (const entry of paragraphFlow) {
      const key = normalize(entry.text);
      sourceByText.set(key, [...(sourceByText.get(key) ?? []), entry]);
    }
    const destination = Array.from(template.content.querySelectorAll('p,h1,h2,h3,h4,h5,h6'));
    // For structurally identical conversions the sequence is an unambiguous
    // identity, even when multiple paragraphs contain identical text.
    const sourceSequence = paragraphFlow.map(entry => normalize(entry.text));
    const destinationSequence = destination.map(element => normalize(element.textContent ?? ''));
    const exactSequence = sourceSequence.length === destinationSequence.length
      && sourceSequence.every((value, index) => value === destinationSequence[index]);
    if (exactSequence) {
      destination.forEach((element, index) => {
        restoreWordRuns(element,paragraphFlow[index]!.runs);
        if(paragraphFlow[index]!.tabStops)element.setAttribute('data-tab-stops',JSON.stringify(paragraphFlow[index]!.tabStops));
        for (const [name, value] of Object.entries(paragraphFlow[index]!.flags)) element.setAttribute(name, String(value));
        for(const [name,value] of Object.entries(paragraphFlow[index]!.appearance??{}))element.setAttribute(name,value);
        for (const [name, value] of Object.entries(paragraphFlow[index]!.metrics)) (element as HTMLElement).style.setProperty(name, name==='line-height'?String(value):value + 'px');
      });
    }
    const counts = new Map<string, number>();
    for (const element of destination) {
      const key = normalize(element.textContent ?? '');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const element of destination) {
      const key = normalize(element.textContent ?? '');
      const matches = sourceByText.get(key);
      if (!exactSequence && key && matches?.length === 1 && counts.get(key) === 1) {
        restoreWordRuns(element,matches[0]!.runs);
        if(matches[0]!.tabStops)element.setAttribute('data-tab-stops',JSON.stringify(matches[0]!.tabStops));
        for (const [name, value] of Object.entries(matches[0]!.flags)) element.setAttribute(name, String(value));
        for(const [name,value] of Object.entries(matches[0]!.appearance??{}))element.setAttribute(name,value);
        for (const [name, value] of Object.entries(matches[0]!.metrics)) (element as HTMLElement).style.setProperty(name, name==='line-height'?String(value):value + 'px');
      }
    }
  }
  if(paragraphFlow)restoreWordLists(template.content,paragraphFlow);
  const restoredEquations=new Set<string>();
  const restoredImages=new Set<string>();
  function equationElement(token:string){
    const math=equationMarkers?.get(token);
    if(!math)return undefined;
    if(restoredEquations.has(token))throw new Error('Phương trình Word bị lặp khi nhập.');
    restoredEquations.add(token);
    const el=document.createElement(math.inline?'span':'div');el.dataset.latex=math.latex;
    return el;
  }
  function clean(node:globalThis.Node,depth=0):globalThis.Node[] {
    if(depth>50)throw new Error('Cấu trúc Word quá sâu.');
    if(node.nodeType===3){
      const text=node.textContent??'';
      return text.split(/(CONVERGEMATH[0-9a-f]{32}END)/g).flatMap(value=>{
        if(equationMarkers?.get(value)?.inline){const el=equationElement(value);return el?[el]:[];}
        return value.split('\t').flatMap((part,index)=>{const nodes:globalThis.Node[]=[];if(index){const tab=document.createElement('span');tab.dataset.documentTab='true';nodes.push(tab);}if(part)nodes.push(document.createTextNode(part));return nodes;});});
    }
    if(!(node instanceof Element))return [];
    const marker=node.tagName==='P'?node.textContent??'':'';
    if(equationMarkers?.get(marker)?.inline===false){const el=equationElement(marker);return el?[el]:[];}
    if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH','LINK','META'].includes(node.tagName))return [];
    if (node.tagName === 'SPAN' && isFootnoteId(node.getAttribute('data-footnote-id'))) {
      const note = document.createElement('span'); note.dataset.footnoteId = node.getAttribute('data-footnote-id')!;
      for (const child of Array.from(node.childNodes)) note.append(...clean(child, depth + 1));
      return [note];
    }
    if(node.tagName==='BR'&&node.hasAttribute('data-footnote-paragraph-break')){const br=document.createElement('br');br.dataset.footnoteParagraphBreak='true';return [br];}
    if(!allowed.has(node.tagName))return Array.from(node.childNodes).flatMap(child=>clean(child,depth+1));
    const id = node.getAttribute('id');
    if (node.tagName === 'A' && isBookmarkId(id)) {
      const bookmark = document.createElement('span');
      bookmark.dataset.bookmarkId = id;
      bookmark.dataset.bookmarkLabel = node.parentElement?.textContent?.replace(/\s+/gu, ' ').trim().slice(0, MAX_BOOKMARK_LABEL) || 'Dấu trang Word';
      return [bookmark, ...Array.from(node.childNodes).flatMap(child => clean(child, depth + 1))];
    }
    const level=node.getAttribute('data-import-heading');
    const el=document.createElement(/^[1-6]$/.test(level??'')&&/^(P|H[1-6])$/.test(node.tagName)?'h'+level:node.tagName.toLowerCase());
    const alignment=node.getAttribute('data-import-align');
    if(/^(P|H[1-6])$/.test(node.tagName)&&alignment&&['left','center','right','justify'].includes(alignment))el.style.textAlign=alignment;
    cleanWordRun(node,el);
    cleanWordList(node,el);
    if (/^(P|H[1-6])$/u.test(node.tagName)) {
      for(const [name,pattern] of [
        ['data-paragraph-background',/^#[0-9a-f]{6}$/i],['data-paragraph-border-color',/^#[0-9a-f]{6}$/i],
        ['data-paragraph-border-width',/^(?:[0-7](?:\.\d+)?|8)$/],['data-paragraph-border-style',/^(?:solid|dashed|dotted|double)$/],
        ['data-paragraph-border-sides',/^(?:all|(?:top|right|bottom|left)(?:,(?:top|right|bottom|left)){0,3})$/],['data-paragraph-kind',/^(?:title|subtitle)$/],
      ] as const){const value=node.getAttribute(name);if(value&&pattern.test(value))el.setAttribute(name,value);}
      const native=node.getAttribute('data-word-style-chain');if(decodeNativeWordStyles(native))el.setAttribute('data-word-style-chain',native!);
      try {const stops=JSON.parse(node.getAttribute('data-tab-stops')??'null');if(validTabStops(stops))el.setAttribute('data-tab-stops',JSON.stringify(stops));}catch{}
    }
    if(['TD','TH'].includes(node.tagName)){
      const widths=(node.getAttribute('colwidth')??'').split(',').map(Number);
      if(widths.length===Number(node.getAttribute('colspan')??1)&&widths.every(w=>Number.isInteger(w)&&w>=1&&w<=2000))el.setAttribute('colwidth',widths.join(','));
    }
    if (/^(P|H[1-6])$/u.test(node.tagName)) for (const attr of ['data-keep-with-next','data-keep-lines-together','data-widow-control','data-page-break-before']) {
      const value = node.getAttribute(attr);
      if (value === 'true' || value === 'false') el.setAttribute(attr, value);
    }
    if (/^(P|H[1-6])$/u.test(node.tagName) && node instanceof HTMLElement) {
      for (const [name,min,max] of [['margin-left',0,384],['margin-right',0,384],['text-indent',-192,192],['margin-top',0,96],['margin-bottom',0,96],['line-height',1,3],['padding',0,48]] as const) {
        const raw = node.style.getPropertyValue(name);
        const value = Number.parseFloat(raw);
        if ((name==='line-height'?/^\d+(?:\.\d+)?$/.test(raw):raw.endsWith('px')) && Number.isFinite(value) && value >= min && value <= max) el.style.setProperty(name, name==='line-height'?String(value):value + 'px');
      }
    }
    if(['TABLE','TR','TD','TH'].includes(node.tagName))for(const name of node.getAttributeNames()){
      if(/^data-(?:table-(?:align|indent)|row-min-height|cell-(?:background|vertical|padding-(?:top|right|bottom|left))|border-(?:top|right|bottom|left)-(?:color|width|style))$/.test(name))el.setAttribute(name,node.getAttribute(name)!);
    }
    if (node.tagName === 'TR') for(const attr of ['data-split-across-pages','data-pin-header']) if(['true','false'].includes(node.getAttribute(attr)??''))el.setAttribute(attr,node.getAttribute(attr)!);
    if(node.tagName==='A' && isSafeLink(node.getAttribute('href')))el.setAttribute('href',node.getAttribute('href')!);
    if(node.tagName==='IMG'){
      const src=node.getAttribute('src');
      const ref=assetReference({assetId:node.getAttribute('data-asset-id'),assetDocumentId:node.getAttribute('data-asset-document-id'),src:null});
      if(!isSafeEmbeddedImage(src)&&(!ref||src!==assetImageUrl(ref)))throw new Error('Ảnh trong Word không được hỗ trợ.');
      el.setAttribute('src',src!);
      if(ref){el.dataset.assetId=ref.assetId;el.dataset.assetDocumentId=ref.assetDocumentId;if(node.getAttribute('data-asset-pending')==='true')el.dataset.assetPending='true';}
      const token=node.getAttribute('alt')??'',metadata=imageMarkers?.get(token);
      if(metadata){
        if(restoredImages.has(token))throw Error('Ảnh Word bị lặp khi nhập.');restoredImages.add(token);
        el.setAttribute('alt',metadata.alt);el.dataset.imageLayout=metadata.layout;el.dataset.width=String(metadata.width);el.dataset.alignment=metadata.alignment;
        if(metadata.fixed)el.dataset.imageFixed=JSON.stringify(metadata.fixed);
        const edit=readImageEdit(metadata.edit??{});
        const naturalW=Number(node.getAttribute('data-import-natural-width')),naturalH=Number(node.getAttribute('data-import-natural-height'));
        let nw=naturalW-Math.floor(naturalW*edit.cropLeft/100)-Math.floor(naturalW*edit.cropRight/100),nh=naturalH-Math.floor(naturalH*edit.cropTop/100)-Math.floor(naturalH*edit.cropBottom/100);
        if(edit.rotation===90||edit.rotation===270)[nw,nh]=[nh,nw];
        if(nw>0&&nh>0&&Math.abs(metadata.height-metadata.displayWidth*nh/nw)>Math.max(2,metadata.height*.02)){
          if(metadata.height<10||metadata.height>2000)throw Error('Chiều cao ảnh co giãn Word vượt giới hạn.');
          edit.lockRatio=false;edit.heightPx=metadata.height;
        }
        el.dataset.imageEdit=JSON.stringify({...metadata.edit,lockRatio:edit.lockRatio,heightPx:edit.heightPx});
        el.dataset.imageMargins=JSON.stringify(metadata.margins);el.dataset.imageMargin=String(metadata.margins[0]??0);
      }else{
        el.setAttribute('alt',token.slice(0,300));
        const paragraph=node.closest('p,h1,h2,h3,h4,h5,h6');
        if(paragraph&&paragraph.textContent?.trim()){el.dataset.imageLayout='inline';el.dataset.width='15';el.dataset.imageMargin='0';}
      }
      return [el];
    }
    if(['TD','TH'].includes(node.tagName))for(const attr of ['colspan','rowspan']){const value=Number(node.getAttribute(attr));if(Number.isInteger(value)&&value>=1&&value<=100)el.setAttribute(attr,String(value));}
    for(const child of Array.from(node.childNodes))el.append(...clean(child,depth+1));
    return [el];
  }
  let columns=initialColumns??null,region:HTMLDivElement|null=null;
  function appendFlow(...nodes:globalThis.Node[]){
    if(!columns){container.append(...nodes);return;}
    for(const node of nodes){
      if(node.nodeType===Node.TEXT_NODE&&!node.textContent?.trim())continue;
      if(!(node instanceof HTMLElement)||!(/^(P|H[1-6])$/.test(node.tagName)||node.hasAttribute('data-column-break')))throw Error('Word có khối trong vùng cột chưa hỗ trợ.');
      if(!region){region=document.createElement('div');region.dataset.columnRegion='true';region.dataset.columnCount=String(columns.count);region.dataset.columnGap=String(columns.gap);region.dataset.columnSeparator=String(columns.separator);container.append(region);}
      region.append(node);
    }
  }
  for (const node of Array.from(template.content.childNodes)) {
    if(node instanceof Element&&node.tagName==='P'&&columnBreakMarkers?.has(node.textContent??'')){
      if(!columns)throw Error('Ngắt cột Word không thuộc vùng nhiều cột.');
      const boundary=document.createElement('div');boundary.dataset.columnBreak='true';appendFlow(boundary);continue;
    }
    if(node instanceof Element && node.tagName==='P' && pageBreakMarkers?.has(node.textContent??'')){
      const boundary=document.createElement('div');boundary.dataset.pageBreak='true';appendFlow(boundary);continue;
    }
    const toc = node instanceof Element && node.tagName === 'P' ? tocMarkers?.get(node.textContent ?? '') : undefined;
    if (toc) {
      const element = document.createElement('div'); element.dataset.documentToc = 'true';
      element.dataset.tocMin = String(toc.minLevel); element.dataset.tocMax = String(toc.maxLevel); element.dataset.tocStyle = toc.tocStyle;
      if (toc.tocFont) element.dataset.tocFont = toc.tocFont;
      if (toc.tocSize) element.dataset.tocSize = String(toc.tocSize);
      if (toc.tocSpacing) element.dataset.tocSpacing = String(toc.tocSpacing);
      appendFlow(element); continue;
    }
    const section = node instanceof Element && node.tagName === 'P' ? markers?.get(node.textContent ?? '') : undefined;
    if (!section) { appendFlow(...clean(node)); continue; }
    columns=section.columns??null;region=null;
    if(section.columnOnly)continue;
    const boundary = document.createElement('div');
    boundary.dataset.sectionBreak = section.kind;
    if (section.header !== null) boundary.dataset.sectionHeader = section.header;
    if (section.footer !== null) boundary.dataset.sectionFooter = section.footer;
    if (section.numbers !== null) boundary.dataset.sectionNumbers = String(section.numbers);
    if (section.geometry) boundary.dataset.sectionGeometry = JSON.stringify(section.geometry);
    const running = Object.fromEntries(RUNNING_OPTIONS.filter(key=>section[key] != null).map(key=>[key,section[key]]));
    if (Object.keys(running).length) boundary.dataset.sectionRunning = JSON.stringify(running);
    container.append(boundary);
  }
  if(restoredImages.size!==(imageMarkers?.size??0))throw Error('Không thể bảo toàn tất cả ảnh Word.');
  if(restoredEquations.size!==(equationMarkers?.size??0))throw new Error('Không thể bảo toàn tất cả phương trình trong Word.');
  const { DOMParser } = await import('@tiptap/pm/model');
  return { content: validateContent(DOMParser.fromSchema(editorSchema).parse(container).toJSON()), initialGeometry, initialRunning };
}
