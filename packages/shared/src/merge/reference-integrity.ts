import type { JSONContent } from '@tiptap/core';
import { isBookmarkId, isBookmarkLink } from '../bookmarks';

type LinkRef={id:string;text:string;path:number[]};
export function referenceInventory(doc:JSONContent){
  const anchors=new Map<string,{label:string;path:number[]}>();
  const links:LinkRef[]=[];
  const footnotes=new Map<string,{node:JSONContent;path:number[]}>();
  function visit(node:JSONContent,path:number[]){
    if(node.type==='bookmark'&&isBookmarkId(node.attrs?.id))anchors.set(node.attrs.id,{label:String(node.attrs?.label??''),path});
    if(node.type==='footnote'&&typeof node.attrs?.id==='string')footnotes.set(node.attrs.id,{node,path});
    const href=node.marks?.find(mark=>mark.type==='link')?.attrs?.href;
    if(isBookmarkLink(href))links.push({id:href.slice(1),text:node.text??'',path});
    node.content?.forEach((child,index)=>visit(child,[...path,index]));
  }
  visit(doc,[]);
  return {anchors,links,footnotes,broken:links.filter(link=>!anchors.has(link.id))};
}

/** A branch may deliberately contain a known broken link after deleting its
 * bookmark. Do not forbid that historical state. Reject a merge that creates
 * any additional broken reference, including a new link on the other branch. */
export function newBrokenReferences(source:JSONContent,target:JSONContent,candidate:JSONContent){
  const a=referenceInventory(source),b=referenceInventory(target),c=referenceInventory(candidate);
  const key=(ref:LinkRef)=>JSON.stringify([ref.id,ref.text]);
  const count=(items:LinkRef[])=>{
    const result=new Map<string,number>();
    for(const item of items){const k=key(item);result.set(k,(result.get(k)??0)+1);}
    return result;
  };
  const left=count(a.broken),right=count(b.broken),seen=new Map<string,number>();
  return c.broken.filter(ref=>{
    const k=key(ref),n=(seen.get(k)??0)+1;seen.set(k,n);
    return n>Math.max(left.get(k)??0,right.get(k)??0);
  });
}

/** Preflight dependency risks visible before accepting a proposed merge. */
export function referenceMergeWarnings(base:JSONContent,source:JSONContent,target:JSONContent){
  const original=referenceInventory(base),a=referenceInventory(source),b=referenceInventory(target);
  const warnings:{id:string;label:string;reason:string}[]=[];
  for(const [id,anchor] of original.anchors){
    const left=a.anchors.has(id),right=b.anchors.has(id);
    if(left===right)continue;
    const other=left?a:b;
    if(!other.links.some(link=>link.id===id))continue;
    warnings.push({id,label:anchor.label,reason:'Một nhánh xóa dấu trang, nhánh kia còn tham chiếu đến đích. Cần kiểm tra kết quả trước khi duyệt.'});
  }
  return warnings;
}
