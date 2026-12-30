import {editorSchema} from './editor-schema';
import type {JSONContent} from '@tiptap/core';

export type TextEdit={from:number;to:number;insert:string};
/** Bounded, conservative edit decomposition. A unique shortest alignment
 * permits separate edits; an ambiguous alignment is kept as one atomic span. */
export function textEditUnits(before:string,after:string):TextEdit[]{
  if(before===after)return [];
  const a=Array.from(before),b=Array.from(after);
  let start=0,end=0;
  while(start<a.length&&start<b.length&&a[start]===b[start])start++;
  while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++;
  const prefix=a.slice(0,start).join('').length;
  const fallback=[{from:prefix,to:before.length-a.slice(a.length-end).join('').length,insert:b.slice(start,b.length-end).join('')}];
  const x=a.slice(start,a.length-end),y=b.slice(start,b.length-end),width=y.length+1;
  if(!x.length||!y.length||(x.length+1)*width>250000)return fallback;
  const cost=new Uint32Array((x.length+1)*width),ways=new Uint8Array(cost.length);
  for(let i=x.length;i>=0;i--)for(let j=y.length;j>=0;j--){
    const p=i*width+j;
    if(i===x.length&&j===y.length){ways[p]=1;continue;}
    const options:[number,number][]=[];
    if(i<x.length&&j<y.length)options.push([cost[p+width+1]!+(x[i]===y[j]?0:1),p+width+1]);
    if(i<x.length)options.push([cost[p+width]!+1,p+width]);
    if(j<y.length)options.push([cost[p+1]!+1,p+1]);
    cost[p]=Math.min(...options.map(o=>o[0]));
    ways[p]=Math.min(2,options.filter(o=>o[0]===cost[p]).reduce((n,o)=>n+ways[o[1]]!,0));
  }
  if(ways[0]!==1)return fallback;
  let i=0,j=0,offset=prefix,active:TextEdit|null=null;
  const edits:TextEdit[]=[];
  const flush=()=>{if(active){edits.push(active);active=null;}};
  while(i<x.length||j<y.length){
    const p=i*width+j;
    if(i<x.length&&j<y.length&&cost[p]===cost[p+width+1]!+(x[i]===y[j]?0:1)){
      if(x[i]===y[j])flush();
      else{active??={from:offset,to:offset,insert:''};active.to+=x[i]!.length;active.insert+=y[j]!;}
      offset+=x[i]!.length;i++;j++;
    }else if(i<x.length&&cost[p]===cost[p+width]!+1){
      active??={from:offset,to:offset,insert:''};active.to+=x[i]!.length;offset+=x[i]!.length;i++;
    }else{
      active??={from:offset,to:offset,insert:''};active.insert+=y[j]!;j++;
    }
  }
  flush();return edits.length?edits:fallback;
}
export function splitSuggestionUnits(base:JSONContent,proposed:JSONContent){
  const a=editorSchema.nodeFromJSON(base),b=editorSchema.nodeFromJSON(proposed);
  if(a.eq(b))return [];
  if(a.childCount!==b.childCount)return [proposed];
  const units:JSONContent[]=[];
  const wrap=(index:number,node:JSONContent)=>({...a.toJSON(),content:Array.from({length:a.childCount},(_,i)=>i===index?node:a.child(i).toJSON())});
  for(let i=0;i<a.childCount;i++){
    const old=a.child(i),next=b.child(i);
    if(old.eq(next))continue;
    if(old.type!==next.type)return [proposed];
    const plain=old.isTextblock&&next.isTextblock&&old.childCount===1&&next.childCount===1&&old.firstChild?.isText&&next.firstChild?.isText&&!old.firstChild.marks.length&&!next.firstChild.marks.length&&JSON.stringify(old.attrs)===JSON.stringify(next.attrs);
    if(plain){
      const before=old.textContent,after=next.textContent;
      const edits=textEditUnits(before,after);
      if(edits.length>1){
        for(const e of edits){
          const value=before.slice(0,e.from)+e.insert+before.slice(e.to);
          units.push(wrap(i,{...old.toJSON(),content:value?[{type:'text',text:value}]:[]}));
        }
        continue;
      }
    }
    units.push(wrap(i,next.toJSON()));
  }
  return units;
}
