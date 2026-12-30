/** Bounded native Word style metadata. Stores typed values, never XML. */
export type NativeWordStyle={
 id:string;name:string;basedOn?:string;
 paragraph?:{alignment?:'left'|'center'|'right'|'both';indent?:{left?:number;right?:number;firstLine?:number;hanging?:number};spacing?:{before?:number;after?:number;line?:number};outlineLevel?:number;keepNext?:boolean;keepLines?:boolean;widowControl?:boolean;pageBreakBefore?:boolean};
 run?:{font?:string;size?:number;color?:string;bold?:boolean;italics?:boolean;strike?:boolean};
};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[\p{L}\p{N}_.-]{1,128}$/u.test(v);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const keys=(o:Record<string,unknown>,allowed:string[])=>Object.keys(o).every(k=>allowed.includes(k));
const integer=(v:unknown,min:number,max:number)=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max;
export const builtinWordStyle=(v:string)=>/^(?:Normal|Title|Subtitle|Heading[1-9]|ListParagraph|Quote|IntenseQuote|TOC[1-9])$/i.test(v);
export function decodeNativeWordStyles(raw:unknown):NativeWordStyle[]|null{
 if(typeof raw!=='string'||raw.length>8192)return null;
 try{
  const chain=JSON.parse(raw);if(!Array.isArray(chain)||!chain.length||chain.length>12)return null;
  const seen=new Set<string>();
  for(const s of chain){
   if(!object(s)||!keys(s,['id','name','basedOn','paragraph','run'])||!id(s.id)||builtinWordStyle(s.id)||seen.has(s.id)||typeof s.name!=='string'||!s.name.trim()||s.name.length>160||/[\u0000-\u001f\u007f]/.test(s.name))return null;
   if(s.basedOn!==undefined&&(!id(s.basedOn)||!builtinWordStyle(s.basedOn)&&!seen.has(s.basedOn)))return null;
   if(s.paragraph!==undefined){
    const p=s.paragraph;if(!object(p)||!keys(p,['alignment','indent','spacing','outlineLevel','keepNext','keepLines','widowControl','pageBreakBefore']))return null;
    if(p.alignment!==undefined&&!['left','center','right','both'].includes(String(p.alignment)))return null;
    if(p.outlineLevel!==undefined&&!integer(p.outlineLevel,0,8))return null;
    for(const k of ['keepNext','keepLines','widowControl','pageBreakBefore'])if(p[k]!==undefined&&typeof p[k]!=='boolean')return null;
    if(p.indent!==undefined&&(!object(p.indent)||!keys(p.indent,['left','right','firstLine','hanging'])||Object.values(p.indent).some(v=>!integer(v,0,5760))))return null;
    if(p.spacing!==undefined&&(!object(p.spacing)||!keys(p.spacing,['before','after','line'])||Object.entries(p.spacing).some(([k,v])=>!integer(v,k==='line'?240:0,k==='line'?720:1440))))return null;
   }
   if(s.run!==undefined){
    const r=s.run;if(!object(r)||!keys(r,['font','size','color','bold','italics','strike']))return null;
    if(r.font!==undefined&&(typeof r.font!=='string'||!/^[-\p{L}\p{N}\p{M} ._]{1,80}$/u.test(r.font)))return null;
    if(r.size!==undefined&&!integer(r.size,2,800))return null;
    if(r.color!==undefined&&(typeof r.color!=='string'||!/^[0-9A-Fa-f]{6}$/.test(r.color)))return null;
    for(const k of ['bold','italics','strike'])if(r[k]!==undefined&&typeof r[k]!=='boolean')return null;
   }
   seen.add(s.id);
  }
  return chain as NativeWordStyle[];
 }catch{return null;}
}
