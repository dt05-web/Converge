import {safeFontFamily} from '@converge/shared';
type Run={text:string;fontFamily?:string;fontSize?:string;color?:string;highlight?:string;bold?:boolean;italic?:boolean;strike?:boolean};
export function restoreWordRuns(element:Element,runs:Run[]=[]){
 if(!runs.some(r=>r.fontFamily||r.fontSize||r.color||r.highlight||r.bold!==undefined||r.italic!==undefined||r.strike!==undefined)||runs.map(r=>r.text).join('')!==element.textContent)return;
 if(runs.every(r=>r.bold!==undefined&&r.italic!==undefined&&r.strike!==undefined))for(const mark of Array.from(element.querySelectorAll('b,strong,i,em,s,strike,del')).reverse())mark.replaceWith(...Array.from(mark.childNodes));
 const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
 const texts:Text[]=[];while(walker.nextNode())texts.push(walker.currentNode as Text);
 let index=0,offset=0;
 for(const original of texts){
   let cursor=0;const value=original.data;const fragment=document.createDocumentFragment();
   while(cursor<value.length&&index<runs.length){
     const run=runs[index]!,length=Math.min(run.text.length-offset,value.length-cursor);
     if(length<=0){index++;offset=0;continue;}
     let piece:globalThis.Node=document.createTextNode(value.slice(cursor,cursor+length));
     if(run.fontFamily||run.fontSize||run.color){const span=document.createElement('span');if(run.fontFamily)span.style.fontFamily=run.fontFamily;if(run.fontSize)span.style.fontSize=run.fontSize;if(run.color)span.style.color=run.color;span.append(piece);piece=span;}
     for(const [enabled,tag] of [[run.bold,'strong'],[run.italic,'em'],[run.strike,'s']] as const)if(enabled){const wrapper=document.createElement(tag);wrapper.append(piece);piece=wrapper;}
     if(run.highlight){const mark=document.createElement('mark');mark.dataset.color=run.highlight;mark.style.backgroundColor=run.highlight;mark.append(piece);piece=mark;}
     fragment.append(piece);cursor+=length;offset+=length;if(offset===run.text.length){index++;offset=0;}
   }
   if(cursor!==value.length)return;
   original.replaceWith(fragment);
 }
}
export function cleanWordRun(node:Element,el:HTMLElement){
 if(node instanceof HTMLElement && node.tagName==='SPAN'){
   const family=safeFontFamily(node.style.fontFamily);if(family)el.style.fontFamily=family;
   const size=node.style.fontSize;if(/^\d{1,3}(?:\.\d{1,2})?pt$/.test(size)&&parseFloat(size)>=1&&parseFloat(size)<=400)el.style.fontSize=size;
   const color=node.style.color;if(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(color)||/^#[0-9a-f]{6}$/i.test(color))el.style.color=color;
 }
 if(node.tagName==='MARK'){
   const value=node.getAttribute('data-color');if(value&&/^#[0-9a-f]{6}$/i.test(value)){el.setAttribute('data-color',value);el.style.backgroundColor=value;}
 }
}
