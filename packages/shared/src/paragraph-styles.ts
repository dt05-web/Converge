import { validateFormatting } from './editor-schema';

export const PARAGRAPH_STYLE_NAMES=['0','title','subtitle','1','2','3','4','5','6'] as const;
export const PARAGRAPH_STYLE_ATTRS=['textAlign','paragraphLineHeight','spaceBefore','spaceAfter','indentFirst','indentLeft','indentRight','paragraphPadding','paragraphBackground','paragraphBorderColor','paragraphBorderWidth','paragraphBorderStyle','paragraphBorderSides'] as const;
export const PARAGRAPH_STYLE_MARKS=['textStyle','bold','italic','underline','strike','highlight'] as const;
export type ParagraphStylePreset={attrs:Record<string,unknown>;marks:{type:string;attrs?:Record<string,unknown>}[]};
export type ParagraphStylePresets=Record<string,ParagraphStylePreset>;
export function isParagraphStylePreset(value:unknown):value is ParagraphStylePreset{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const s=value as ParagraphStylePreset;
 if(Object.keys(s).some(k=>k!=='attrs'&&k!=='marks')||!s.attrs||typeof s.attrs!=='object'||Array.isArray(s.attrs)||Object.keys(s.attrs).some(k=>!(PARAGRAPH_STYLE_ATTRS as readonly string[]).includes(k))||!Array.isArray(s.marks)||s.marks.length>6||s.marks.some(m=>!m||!(PARAGRAPH_STYLE_MARKS as readonly string[]).includes(m.type)))return false;
 if(new Set(s.marks.map(m=>m.type)).size!==s.marks.length)return false;
 for(const mark of s.marks){
  if(Object.keys(mark).some(k=>k!=='type'&&k!=='attrs'))return false;
  if(mark.attrs!=null){
   if(typeof mark.attrs!=='object'||Array.isArray(mark.attrs))return false;
   const allowed=mark.type==='textStyle'?['fontFamily','fontSize','color','backgroundColor','lineHeight']:mark.type==='highlight'?['color']:[];
   if(Object.keys(mark.attrs).some(k=>!allowed.includes(k)))return false;
  }
 }
 try{validateFormatting({type:'paragraph',attrs:s.attrs,content:[{type:'text',text:'x',marks:s.marks}]});return true;}catch{return false;}
}
export function decodeParagraphStyles(value:unknown):ParagraphStylePresets|null{
 if(value==='')return {};
 if(typeof value!=='string'||value.length>12000)return null;
 try{
  const item=JSON.parse(value);
  if(!item||typeof item!=='object'||Array.isArray(item))return null;
  if(Object.keys(item).some(k=>!(PARAGRAPH_STYLE_NAMES as readonly string[]).includes(k)||!isParagraphStylePreset(item[k])))return null;
  return item;
 }catch{return null;}
}
function canonicalPreset(value:ParagraphStylePreset){
 const ordered=(attrs:Record<string,unknown>)=>Object.fromEntries(Object.keys(attrs).sort().map(key=>[key,attrs[key]]));
 return {attrs:ordered(value.attrs),marks:[...value.marks].sort((a,b)=>a.type.localeCompare(b.type)).map(mark=>({type:mark.type,...(mark.attrs?{attrs:ordered(mark.attrs)}:{})}))};
}
export function encodeParagraphStyles(value:ParagraphStylePresets):string{
 const raw=Object.keys(value).length?JSON.stringify(value):'';
 if(!decodeParagraphStyles(raw))throw Error('Invalid paragraph styles');
 const entries=PARAGRAPH_STYLE_NAMES.filter(name=>value[name]).map(name=>[name,canonicalPreset(value[name]!)]);
 return entries.length?JSON.stringify(Object.fromEntries(entries)):'';
}
export function mergeParagraphStyles(base:string,source:string,target:string):string|null{
 const b=decodeParagraphStyles(base),s=decodeParagraphStyles(source),t=decodeParagraphStyles(target);
 if(!b||!s||!t)return null;
 const result={...t};
 const same=(a:ParagraphStylePreset|undefined,b:ParagraphStylePreset|undefined)=>JSON.stringify(a?canonicalPreset(a):null)===JSON.stringify(b?canonicalPreset(b):null);
 for(const k of PARAGRAPH_STYLE_NAMES){
  if(same(b[k],s[k]))continue;
  if(!same(b[k],t[k])&&!same(s[k],t[k]))return null;
  if(s[k])result[k]=s[k]!;else delete result[k];
 }
 return encodeParagraphStyles(result);
}
