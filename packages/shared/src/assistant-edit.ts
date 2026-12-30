import type {JSONContent} from '@tiptap/core';
import type * as Y from 'yjs';
import {assistantStructureIntent,planAssistantStructure} from './assistant-structure';
import {editorSchema} from './editor-schema';
import {patchMergeStructure} from './merge/patch';
import {patchAssistantText,preserveAssistantInline} from './assistant-text-patch';
export type InlineAssistantRange={from:number;to:number;text:string;blockIndex?:number};
type LeafRange={path:number[];textBlock:JSONContent;text:string;fromOffset:number;toOffset:number};
export function inspectAssistantRange(content:JSONContent,selection:InlineAssistantRange){
 const doc=editorSchema.nodeFromJSON(content),{from,to}=selection;
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<1||to<from||to>doc.content.size)throw Error('Vùng chọn không còn hợp lệ.');
 const a=doc.resolve(from),b=doc.resolve(to),start=a.index(0),end=b.index(0),roots=content.content?.slice(start,end+1)??[];
 if(selection.blockIndex!==undefined&&selection.blockIndex!==start)throw Error('Khối vùng chọn đã thay đổi.');
 if(doc.textBetween(from,to,'\n','\uFFFC')!==selection.text)throw Error('Nội dung gốc hoặc vị trí đã đổi.');
 const leaves:LeafRange[]=[];
 if(a.parent!==b.parent){
  if(a.parentOffset!==0||b.parentOffset!==b.parent.content.size)throw Error('Chọn trọn các đoạn liên tiếp trước khi sửa nhiều vùng.');
  doc.descendants((node,pos)=>{
   if(!node.isTextblock)return true;const begin=pos+1,finish=begin+node.content.size;if(begin<from||finish>to)return false;
   if(!['paragraph','heading'].includes(node.type.name)||Array.from({length:node.childCount},(_,i)=>node.child(i)).some(child=>!child.isText))throw Error('Vùng có đối tượng hoặc ngắt dòng đặc biệt; chưa thể ánh xạ an toàn.');
   const resolved=doc.resolve(pos);leaves.push({path:Array.from({length:resolved.depth+1},(_,i)=>resolved.index(i)),textBlock:node.toJSON(),text:node.textContent,fromOffset:0,toOffset:node.content.size});return false;
  });
  if(leaves.length<2||leaves.length>12||leaves.map(leaf=>leaf.text).join('\n')!==selection.text)throw Error('Vùng nhiều đoạn chưa ánh xạ duy nhất; dùng bản xem trước hoặc chọn ít vùng hơn.');
 }else{
  if(a.depth<1||!['paragraph','heading'].includes(a.parent.type.name)||Array.from({length:a.parent.childCount},(_,i)=>a.parent.child(i)).some(child=>!child.isText))throw Error('Chỉ sửa trong các đoạn văn hoặc tiêu đề có văn bản được hỗ trợ.');
  leaves.push({path:Array.from({length:a.depth},(_,i)=>a.index(i)),textBlock:a.parent.toJSON(),text:a.parent.textContent,fromOffset:a.parentOffset,toOffset:b.parentOffset});
 }
 const first=leaves[0]!,last=leaves.at(-1)!,block=start===end?doc.child(start).toJSON():{type:'doc',content:roots.map(node=>editorSchema.nodeFromJSON(node).toJSON())};
 return{blockIndex:start,endBlockIndex:end,block,textBlock:first.textBlock,text:selection.text,fromOffset:first.fromOffset,toOffset:last.toOffset,path:first.path,toPath:last.path,blocks:roots,leafRanges:leaves};
}
/** Edit only observed text leaves. Structural changes use a separate explicit
 * plan; ambiguous style mappings remain preview/copy-only. */
export function planAssistantEdit(content:JSONContent,selection:InlineAssistantRange,proposed:string,mode:'replace'|'insert',request=''):{content:JSONContent;blockIndex:number;count?:number;afterCount?:number;structural?:true;patch:(doc:Y.Doc)=>void;before:JSONContent;after:JSONContent}{
 if(!proposed.trim()||proposed.length>6000||/[\r\u0000]/u.test(proposed))throw Error('Đề xuất phải là văn bản, tối đa 6.000 ký tự.');
 const range=inspectAssistantRange(content,selection),children=content.content??[];
 if(mode==='insert'){
  if(range.leafRanges.length!==1||range.path.length!==1||proposed.includes('\n'))throw Error('Chèn bên dưới chỉ hỗ trợ một đoạn ở cấp tài liệu; cấu trúc khác dùng xem trước.');
  const paragraph={type:'paragraph',content:[{type:'text',text:proposed}]} satisfies JSONContent,entries=children.flatMap((node,index)=>index===range.blockIndex?[{node,targetIndex:index},{node:paragraph}]:[{node,targetIndex:index}]);
  return{content:{...content,content:entries.map(entry=>entry.node)},blockIndex:range.blockIndex,patch:(doc:Y.Doc)=>patchMergeStructure(doc,entries),before:range.block,after:paragraph};
 }
 if(assistantStructureIntent(request)&&mode==='replace'){
  if(range.fromOffset!==0||range.toOffset!==range.leafRanges.at(-1)!.text.length)throw Error('Cần chọn trọn các đoạn trước khi đổi cấu trúc.');
  const roots=children.slice(range.blockIndex,range.endBlockIndex+1),all=roots.flatMap(root=>{const leaves:string[]=[];editorSchema.nodeFromJSON(root).descendants(node=>{if(node.isTextblock){leaves.push(node.textContent);return false;}return true;});if(['paragraph','heading'].includes(root.type??''))return[editorSchema.nodeFromJSON(root).textContent];return leaves;});
  if(all.join('\n')!==selection.text)throw Error('Chưa chọn trọn các khối; không đổi cấu trúc một phần container.');
  const replacements=planAssistantStructure(roots,proposed,request),count=roots.length,entries=children.flatMap((node,index)=>index===range.blockIndex?replacements.map(node=>({node} as {node:JSONContent;targetIndex?:number})):index>range.blockIndex&&index<=range.endBlockIndex?[]:[{node,targetIndex:index}]);
  return{content:{...content,content:entries.map(entry=>entry.node)},blockIndex:range.blockIndex,count,afterCount:replacements.length,structural:true,before:{type:'doc',content:roots},after:{type:'doc',content:replacements},patch:doc=>patchMergeStructure(doc,entries)};
 }
 if(selection.text===proposed)throw Error('Đề xuất không thay đổi nội dung.');
 const texts=range.leafRanges.length>1?proposed.split('\n'):[proposed];if(texts.length!==range.leafRanges.length||texts.some(text=>text.includes('\n')))throw Error('Đổi số đoạn cần kế hoạch cấu trúc riêng; bản nháp này chỉ xem trước/sao chép.');
 const result=structuredClone(content),changes=range.leafRanges.flatMap((leaf,index)=>{
  const next=texts[index]!;if(leaf.text.slice(leaf.fromOffset,leaf.toOffset)===next)return[];
  const plan=preserveAssistantInline(leaf.textBlock,leaf.fromOffset,leaf.toOffset,next);let parent=result;for(const at of leaf.path.slice(0,-1))parent=parent.content![at]!;parent.content![leaf.path.at(-1)!]=plan.node;
  return[{path:leaf.path,before:plan.before,changes:plan.changes}];
 });
 editorSchema.nodeFromJSON(result).check();const count=range.endBlockIndex-range.blockIndex+1,after=count===1?result.content![range.blockIndex]!:{type:'doc',content:result.content!.slice(range.blockIndex,range.endBlockIndex+1)};
 return{content:result,blockIndex:range.blockIndex,count,before:range.block,after,patch:(doc:Y.Doc)=>{doc.transact(()=>{for(const change of changes)patchAssistantText(doc,change.path,change.before,change.changes);},'assistant-reviewed-text');}};
}
