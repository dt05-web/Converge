// Bounded running-region payload. A primitive JSON string keeps each design atomic in Yjs.
export const RUNNING_TEXT_FIELDS = ['header','footer','firstHeader','firstFooter','evenHeader','evenFooter'] as const;
export type RunningTextField = typeof RUNNING_TEXT_FIELDS[number];
export type RunningDesignKey = `${RunningTextField}Design`;
export const RUNNING_DESIGN_KEYS = RUNNING_TEXT_FIELDS.map(field => `${field}Design` as RunningDesignKey);
export const RUNNING_FONTS = ['Arial','Times New Roman','Calibri','Georgia','Verdana','Tahoma','Courier New','Cambria'] as const;
export type RunningFieldKind = 'PAGE'|'NUMPAGES';
export type RunningAlignment = 'left'|'center'|'right';
export type RunningRun = {text:string;paragraph?:true;field?:RunningFieldKind;bold?:boolean;italic?:boolean;underline?:boolean;strike?:boolean;color?:string;font?:typeof RUNNING_FONTS[number];size?:number};
export type RunningLogo = {src:string;alt:string;width:number;height:number};
export type RunningDesign = {runs:RunningRun[];logo?:RunningLogo;align?:RunningAlignment;paragraphAligns?:RunningAlignment[]};
export const runningDesignKey = (field:RunningTextField):RunningDesignKey => `${field}Design`;
const color = (x:unknown)=>typeof x==='string' && /^#[0-9a-f]{6}$/i.test(x);
const number = (x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
function exact(value:unknown,keys:string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
}
export function isRunningDesign(value:unknown):value is RunningDesign{
  if(!exact(value,['runs','logo','align','paragraphAligns'])||!Array.isArray(value.runs)||value.runs.length>24)return false;
  if(value.align!==undefined&&!['left','center','right'].includes(String(value.align)))return false;
  let length=0,lines=1,paragraphs=1;
  for(const run of value.runs){
    if(!exact(run,['text','paragraph','field','bold','italic','underline','strike','color','font','size'])||typeof run.text!=='string'||(run.text!=='\n'&&/[\u0000-\u001f\u007f]/.test(run.text)))return false;
    if(run.field!==undefined&&(run.text!==''||!['PAGE','NUMPAGES'].includes(String(run.field))))return false;
    if(run.paragraph!==undefined&&(run.paragraph!==true||run.text!=='\n'))return false;
    if(run.paragraph)paragraphs++;
    if(run.text==='\n'&&++lines>4)return false;
    length+=run.text.length;
    if(length>180||['bold','italic','underline','strike'].some(k=>run[k]!==undefined&&typeof run[k]!=='boolean'))return false;
    if(run.color!==undefined&&!color(run.color)||run.font!==undefined&&!RUNNING_FONTS.includes(run.font as typeof RUNNING_FONTS[number])||run.size!==undefined&&!number(run.size,8,24))return false;
  }
  if(value.paragraphAligns!==undefined&&(!Array.isArray(value.paragraphAligns)||value.paragraphAligns.length!==paragraphs||value.paragraphAligns.some(a=>!['left','center','right'].includes(String(a)))))return false;
  if(value.logo!==undefined){
    const logo=value.logo;
    if(!exact(logo,['src','alt','width','height'])||typeof logo.src!=='string'||logo.src.length>56000||!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo.src)||!(logo.src.startsWith('data:image/png;base64,iVBORw0KGgo')||logo.src.startsWith('data:image/jpeg;base64,/9j/'))||typeof logo.alt!=='string'||logo.alt.length>120||!number(logo.width,1,160)||!number(logo.height,1,48))return false;
  }
  return true;
}
export function encodeRunningDesign(design:RunningDesign):string{
  if(!isRunningDesign(design))throw new Error('Invalid running region design');
  return JSON.stringify(design);
}
export function decodeRunningDesign(raw:unknown,plain?:string):RunningDesign|undefined{
  if(typeof raw!=='string'||!raw||raw.length>66000)return undefined;
  try{const value:unknown=JSON.parse(raw);if(isRunningDesign(value)&&(plain===undefined||runningPlain(value)===plain))return value;}catch{/* invalid */}
}
export function runningRunText(run:RunningRun,number:number,total:number){return run.field==='PAGE'?String(number):run.field==='NUMPAGES'?String(total):run.text;}
export const runningPlain=(design:RunningDesign)=>design.runs.map(run=>run.text).join('');
export function runningField(region:'header'|'footer',variant:'default'|'first'|'even'):RunningTextField{
  return variant==='first'?(region==='header'?'firstHeader':'firstFooter'):variant==='even'?(region==='header'?'evenHeader':'evenFooter'):region;
}
export function runningOffset(distance:number,margin:number){
  // Reserve at least 4mm for ordinary text; larger objects are clipped to the remaining margin.
  return Math.max(0,Math.min(distance,margin-4));
}

export function runningParagraphs(design:RunningDesign){
  const paragraphs:{runs:RunningRun[];align:RunningAlignment}[]=[{runs:[],align:design.paragraphAligns?.[0]??design.align??'center'}];
  for(const run of design.runs){
    if(run.paragraph){paragraphs.push({runs:[],align:design.paragraphAligns?.[paragraphs.length]??design.align??'center'});}
    else paragraphs.at(-1)!.runs.push(run);
  }
  return paragraphs;
}
