import { validBulletGlyph } from '@converge/shared';
export type WordListFormat={format:string;glyph?:string;start?:number;level:number;compound?:boolean};
const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const child=(el:Element|undefined,tag:string)=>Array.from(el?.children??[]).find(e=>e.namespaceURI===ns&&e.localName===tag);
const attr=(el:Element|undefined,key='val')=>el?.getAttributeNS(ns,key)??undefined;
export function readWordNumbering(source:string){
 if(/<!DOCTYPE|<!ENTITY/i.test(source))throw Error('Unsafe numbering XML');
 const xml=new DOMParser().parseFromString(source,'application/xml');
 if(xml.querySelector('parsererror'))throw Error('Invalid numbering XML');
 const abstract=new Map(Array.from(xml.getElementsByTagNameNS(ns,'abstractNum')).map(el=>[attr(el,'abstractNumId'),el]));
 const nums=new Map(Array.from(xml.getElementsByTagNameNS(ns,'num')).map(el=>[attr(el,'numId'),el]));
 return (paragraph:Element):WordListFormat|undefined=>{
  const pr=child(child(paragraph,'pPr'),'numPr'),num=nums.get(attr(child(pr,'numId'))),level=Number(attr(child(pr,'ilvl'))??0);
  if(!num||!Number.isInteger(level)||level<0||level>8)return;
  const definition=abstract.get(attr(child(num,'abstractNumId')));
  const override=Array.from(num.children).find(el=>el.localName==='lvlOverride'&&Number(attr(el,'ilvl'))===level);
  const lvl=child(override,'lvl')??Array.from(definition?.children??[]).find(el=>el.localName==='lvl'&&Number(attr(el,'ilvl'))===level);
  if(!lvl)return;
  const format=attr(child(lvl,'numFmt'))??'decimal',glyph=attr(child(lvl,'lvlText')),start=Number(attr(child(override,'startOverride'))??attr(child(lvl,'start'))??1);
  return {format,compound:format==='decimal'&&level>0&&glyph===Array.from({length:level+1},(_,i)=>'%'+(i+1)).join('.')+'.',glyph:format==='bullet'&&validBulletGlyph(glyph)?glyph:undefined,start:Number.isInteger(start)&&start>=1&&start<=99999?start:undefined,level};
 };
}
export function restoreWordLists(root:DocumentFragment,entries:{text:string;list?:WordListFormat}[]){
 // Use uniquely matched item text only. A repeated or transformed paragraph
 // is ambiguous and must never receive another item's checkbox or numbering.
 const normalize=(v:string)=>v.replace(/\s+/gu,'');
 const byText=new Map<string,WordListFormat[]>();
 const counts=new Map<string,number>();
 for(const entry of entries){const key=normalize(entry.text);counts.set(key,(counts.get(key)??0)+1);if(entry.list)byText.set(key,[...(byText.get(key)??[]),entry.list]);}
 const itemText=(item:Element)=>{const copy=item.cloneNode(true) as Element;copy.querySelectorAll('ul,ol').forEach(el=>el.remove());return normalize(copy.querySelector('p')?.textContent??copy.textContent??'');};
 const htmlCounts=new Map<string,number>();
 for(const item of root.querySelectorAll('li')){const key=itemText(item);htmlCounts.set(key,(htmlCounts.get(key)??0)+1);}
 for(const list of Array.from(root.querySelectorAll('ul,ol')).reverse()){
  const items=Array.from(list.children).filter(el=>el.tagName==='LI');
  const formats=items.map(item=>{const key=itemText(item);return key&&counts.get(key)===1&&htmlCounts.get(key)===1?byText.get(key)?.[0]:undefined;});
  if(!items.length||formats.some(f=>!f))continue;
  const first=formats[0]!;
  if(list.tagName==='UL'&&formats.every(f=>f?.format==='bullet'&&['☐','☑'].includes(f.glyph??''))){
   list.setAttribute('data-type','taskList');
   items.forEach((item,i)=>{item.setAttribute('data-type','taskItem');item.setAttribute('data-checked',String(formats[i]?.glyph==='☑'));});
  }else if(list.tagName==='UL'&&first.glyph&&formats.every(f=>f?.format==='bullet'&&f.glyph===first.glyph)){
   if(first.glyph==='○') (list as HTMLElement).style.listStyleType='circle';
   else if(first.glyph==='▪') (list as HTMLElement).style.listStyleType='square';
   else if(first.glyph!=='•')list.setAttribute('data-bullet-glyph',first.glyph);
  }else if(list.tagName==='OL'&&formats.every(f=>f?.format===first.format)){
   const styles:Record<string,string>={decimal:'decimal',lowerLetter:'lower-alpha',upperLetter:'upper-alpha',lowerRoman:'lower-roman',upperRoman:'upper-roman'};
   if(styles[first.format])(list as HTMLElement).style.listStyleType=styles[first.format]!;
   if(first.start)list.setAttribute('start',String(first.start));
   if(first.compound){let root=list;while(root.parentElement?.closest('ol'))root=root.parentElement.closest('ol')!;root.setAttribute('data-numbering-mode','compound');}
  }
 }
}
export function cleanWordList(node:Element,el:HTMLElement){
 if(node.tagName==='UL'){
  if(node.getAttribute('data-type')==='taskList')el.setAttribute('data-type','taskList');
  const glyph=node.getAttribute('data-bullet-glyph');if(validBulletGlyph(glyph))el.setAttribute('data-bullet-glyph',glyph);
 }
 if(node.tagName==='LI'&&node.getAttribute('data-type')==='taskItem'){
  el.setAttribute('data-type','taskItem');el.setAttribute('data-checked',String(node.getAttribute('data-checked')==='true'));
 }
 if(node.tagName==='OL'){
  if(node.getAttribute('data-numbering-mode')==='compound')el.setAttribute('data-numbering-mode','compound');
  const start=Number(node.getAttribute('start'));if(Number.isInteger(start)&&start>=1&&start<=99999)el.setAttribute('start',String(start));
 }
 if(node instanceof HTMLElement&&['UL','OL'].includes(node.tagName)&&['disc','circle','square','decimal','lower-alpha','upper-alpha','lower-roman','upper-roman'].includes(node.style.listStyleType))el.style.listStyleType=node.style.listStyleType;
}
