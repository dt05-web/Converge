import { encodeParagraphStyles, resolveRunningPage, runningRunText, type RunningPageText, decodeRunningDesign, runningField, DEFAULT_PAGE, RUNNING_TEXT_FIELDS, runningDesignKey, runningOffset, isValidPageGeometry, isValidPageLayout, normalizePage, pageDimensions, type PageLayout } from '@converge/shared';

import { runningPrintImage } from './running-region-print';
import {loadStyles} from './named-styles';

export { DEFAULT_PAGE, normalizePage, pageDimensions, type PageLayout } from '@converge/shared';
export function readPagePreference(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}

export function savePagePreference(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

const defaultKey = (userId: string) => `converge:default-page:${userId}`;
export function readDefaultPage(userId: string) {
  const saved = readPagePreference(defaultKey(userId));
  const styles=encodeParagraphStyles(loadStyles('converge:default-styles:'+userId));
  return isValidPageGeometry(saved)||styles?{...clearRunningText(normalizePage(saved)),paragraphStyles:styles}:undefined;
}

function clearRunningText(value:PageLayout):PageLayout {
  return {...value,paragraphStyles:'',pdfWatermark:'',...Object.fromEntries(RUNNING_TEXT_FIELDS.flatMap(key=>[[key,DEFAULT_PAGE[key]],[runningDesignKey(key),'']]))};
}
export function saveDefaultPage(userId: string, value: PageLayout) {
  return savePagePreference(defaultKey(userId), clearRunningText(value));
}

export type PrintLayout = {name:string;layout:PageLayout;numberGroup:number;numberStart:number};
const cssText = (text: string) => '"' + Array.from(text, char => String.fromCharCode(92) + char.codePointAt(0)!.toString(16) + ' ').join('') + '"';
/** Print-native counters advance on actual PDF sheets, independent of viewport/preview page counts. */
export function pagePrintCSS(value: PageLayout, name = '', numberGroup=0, sectionIndex=0, numberStart=value.numberStart, standalone=true) {
  const p = normalizePage(value);
  const d = pageDimensions(p);
  const page = /^converge_sheet_\d+$/u.test(name) ? '@page ' + name : '@page';
  const counter='converge_num_'+numberGroup;
  const local='converge_section_'+sectionIndex;
  const rules:string[]=[];
  const offsetStyle='converge_offset_'+numberGroup;
  if(numberStart!==1)rules.push('@counter-style '+offsetStyle+' { system:fixed 1; symbols:'+Array.from({length:4096},(_,i)=>cssText(String(numberStart+i))).join(' ')+'; fallback:decimal; suffix:""; }');
  const numberContent='counter('+counter+(numberStart!==1?','+offsetStyle:'')+')';
  const fieldValue=(region:'header'|'footer',variant:'default'|'first'|'even')=>{
    const field=runningField(region,variant);
    return {text:p[field],design:decodeRunningDesign(p[runningDesignKey(field)],p[field])};
  };
  function boxes(variant:'default'|'first'|'even', show: boolean, laterFirst=false) {
    const regions = ['top', 'bottom'] as const;
    return regions.map(edge => {
      const region=edge==='top'?'header':'footer';
      const actual=fieldValue(region,variant);
      const numbered = show && p.numbers && p.numberPosition === region;
      const placement = numbered ? p.numberAlign : actual.design?.align??'center';
      const margin=edge==='top'?p.top:p.bottom;
      const distance=runningOffset(edge==='top'?p.headerDistance:p.footerDistance,margin);
      const maxWidth=(d.width-p.left-p.right)*96/25.4-(numbered?80:0);
      const maxHeight=(margin-distance)*96/25.4;
      let textContent=actual.design?runningPrintImage(actual.design,maxWidth,maxHeight):actual.text?cssText(actual.text):'';
      if(actual.design?.runs.some(run=>run.field)){
        const design=actual.design;
        const tokens:string[]=[];
        let chunk:typeof design.runs=[];
        let logo=design.logo;
        function flush(){if(chunk.length||logo){tokens.push(runningPrintImage({...design,runs:chunk,logo},maxWidth,maxHeight));chunk=[];logo=undefined;}}
        for(const run of design.runs){if(run.field){flush();tokens.push(run.field==='PAGE'?numberContent:'counter(pages)');}else chunk.push(run);}flush();
        textContent=tokens.join(' ');
      }
      let separator=numbered&&(actual.text||actual.design?.logo||actual.design?.runs.some(r=>r.field))?cssText(' · '):'';
      // Chromium supports text counter symbols (not image symbols). For a later section,
      // use a section-local counter to select first-page text when no rich variant is needed.
      if(laterFirst&&p.differentFirst&&!actual.design&&!fieldValue(region,'first').design){
        const first=fieldValue(region,'first').text;
        const name='converge_variant_'+sectionIndex+'_'+edge+'_'+variant;
        rules.push('@counter-style '+name+'_rest { system:cyclic; symbols:'+cssText(actual.text+(numbered&&actual.text?' · ':''))+'; suffix:""; }');
        rules.push('@counter-style '+name+' { system:fixed 1; symbols:'+cssText(first+(numbered&&first?' · ':''))+'; fallback:'+name+'_rest; suffix:""; }');
        textContent='counter('+local+','+name+')';separator='';
      }
      const content = [textContent,separator, numbered ? numberContent : '', numbered && p.numberTotal ? cssText('/') + ' counter(pages)' : ''].filter(Boolean).join(' ') || 'none';
      return ['left','center','right'].map(align => ' @' + edge + '-' + align + ' { content: ' + (align === placement ? content : 'none') + '; font-size: 10pt; vertical-align: '+(edge==='top'?'top':'bottom')+'; padding-'+edge+': '+distance+'mm; }').join('');
    }).join('');
  }
  const base = page + ' { size: ' + d.width + 'mm ' + d.height + 'mm; margin: ' + p.top + 'mm ' + p.right + 'mm ' + p.bottom + 'mm ' + p.left + 'mm; background-color: ' + p.color + '; counter-increment:'+counter+' 1 '+local+' 1;'+boxes('default',true,sectionIndex>0)+' }';
  const even = p.differentEven ? page + ':left { ' + boxes('even',true,sectionIndex>0) + ' }' : '';
  const first = sectionIndex===0&&(p.differentFirst || !p.numberFirst) ? page + ':first { ' + boxes(p.differentFirst?'first':'default',p.numberFirst) + ' }' : '';
  return (standalone?'html {counter-reset:'+counter+' '+0+' '+local+' 0;}':'')+rules.join('')+base+even+first;
}
export function printLayoutsCSS(layouts:PrintLayout[]){
  if(!layouts.length)return pagePrintCSS(DEFAULT_PAGE);
  const groups=new Map<number,number>();
  layouts.forEach(item=>groups.set(item.numberGroup,item.numberStart));
  const reset='html {counter-reset:'+Array.from(groups,([group,start])=>'converge_num_'+group+' 0').join(' ')+' '+layouts.map((_,i)=>'converge_section_'+i+' 0').join(' ')+';}';
  return reset+layouts.map((item,i)=>pagePrintCSS(item.layout,layouts.length>1?item.name:'',item.numberGroup,i,item.numberStart,false)).join('\n');
}


/** Dedicated named sheet for an already fragmented print projection.
 *  It never guesses a page number from a CSS counter or writes it into the CRDT.
 *  Used only when all content slices have an exact, supported projection. */
export function projectedRunningPageCSS(name:string,frame:{width:number;height:number;paddingTop:number;paddingBottom:number;left:number;right:number},page:{running:RunningPageText;number:number;first:boolean},index:number,total:number,color:string){
  if(!/^converge_running_sheet_\d+$/.test(name))throw new Error('Invalid projected page name');
  const text=resolveRunningPage(page.running,index+1,page.number,page.first,total);
  const box=(region:'header'|'footer')=>{
    const edge=region==='header'?'top':'bottom';
    const padding=region==='header'?frame.paddingTop:frame.paddingBottom;
    const distance=runningOffset(region==='header'?text.headerDistance:text.footerDistance,padding*25.4/96);
    const label=text.position===region?text.label:'';
    const plain=text[region],design=region==='header'?text.headerDesign:text.footerDesign;
    const alignment=label?text.align:design?.align??'center';
    const actual=design?{...design,runs:design.runs.map(run=>{const {field,...rest}=run;return {...rest,text:runningRunText(run,page.number,total)};})}:undefined;
    const hasContent=!!plain||!!design?.logo||!!design?.runs.some(r=>r.field);
    const body=actual?runningPrintImage(actual,Math.max(1,frame.width-frame.left-frame.right-(label?80:0)),Math.max(1,padding-distance*96/25.4)):plain?cssText(plain):'';
    const content=[body,label&&hasContent?cssText(' · '):'',label?cssText(label):''].filter(Boolean).join(' ')||'none';
    return ['left','center','right'].map(align=>' @'+edge+'-'+align+' {content:'+(align===alignment?content:'none')+';font-size:10pt;vertical-align:'+edge+';padding-'+edge+':'+distance+'mm;}').join('');
  };
  return '@page '+name+' {size:'+frame.width+'px '+frame.height+'px;margin:'+frame.paddingTop+'px '+frame.right+'px '+frame.paddingBottom+'px '+frame.left+'px;background-color:'+color+';'+box('header')+box('footer')+'}';
}
