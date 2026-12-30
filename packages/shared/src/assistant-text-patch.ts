import type {JSONContent} from '@tiptap/core';
import * as Y from 'yjs';
import {editorSchema} from './editor-schema';
import {yDocToProsemirrorJSON} from '@tiptap/y-tiptap';
export type AssistantTextHunk={from:number;to:number;insert:string};
const key=(value:unknown)=>JSON.stringify(value??[]);
const text=(node:JSONContent)=>(node.content??[]).map(run=>run.text??'').join('');
function slice(node:JSONContent,from:number,to:number){let at=0;return(node.content??[]).flatMap(run=>{const start=at;at+=run.text?.length??0;return Math.max(from,start)<Math.min(to,at)?[{...run,text:run.text!.slice(Math.max(from,start)-start,Math.min(to,at)-start)}]:[];});}
function hunks(before:string,after:string):AssistantTextHunk[]{
 if(before===after)return[];
 const tokenize=(value:string)=>[...value.matchAll(/\s+|[\p{L}\p{N}\p{M}_]+|[^\s\p{L}\p{N}\p{M}_]/gu)].map(match=>({text:match[0],from:match.index!,to:match.index!+match[0].length})),a=tokenize(before),b=tokenize(after),width=b.length+1;
 if((a.length+1)*width>1_000_000)throw Error('Vùng quá dài cho ánh xạ định dạng có kiểm chứng; dùng bản xem trước hoặc chọn ít đoạn hơn.');
 const scores=new Uint16Array((a.length+1)*width);
 for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)scores[i*width+j]=a[i]!.text===b[j]!.text?1+scores[(i+1)*width+j+1]!:Math.max(scores[(i+1)*width+j]!,scores[i*width+j+1]!);
 const anchors:Array<[number,number]>=[];let i=0,j=0;
 while(i<a.length&&j<b.length){if(a[i]!.text===b[j]!.text){anchors.push([i++,j++]);}else if(scores[(i+1)*width+j]!>scores[i*width+j+1]!)i++;else j++;}
 const result:AssistantTextHunk[]=[];let oldAt=0,newAt=0;
 for(const[ai,bi]of [...anchors,[a.length,b.length] as [number,number]]){const oldEnd=a[ai]?.from??before.length,newEnd=b[bi]?.from??after.length,insert=after.slice(newAt,newEnd);if(before.slice(oldAt,oldEnd)!==insert)result.push({from:oldAt,to:oldEnd,insert});oldAt=a[ai]?.to??before.length;newAt=b[bi]?.to??after.length;}
 return result;
}
/** Multiple disjoint edits retain original runs. A changed hunk must have one
 * source format; ambiguous insertions at a style boundary remain copy-only. */
export function preserveAssistantInline(node:JSONContent,from:number,to:number,proposed:string){
 const before=text(node),changes=hunks(before.slice(from,to),proposed).map(hunk=>({...hunk,from:hunk.from+from,to:hunk.to+from}));
 const wordFormats=new Map<string,Set<string>>();for(const match of before.matchAll(/[\p{L}\p{N}\p{M}_]+/gu)){const word=match[0],formats=new Set(slice(node,match.index!,match.index!+word.length).map(run=>key(run.marks)));wordFormats.set(word,new Set([...(wordFormats.get(word)??[]),...formats]));}
 const after=before.slice(0,from)+proposed+before.slice(to);
 const selectedFormats=new Set(slice(node,from,to).map(run=>key(run.marks))),words=(value:string):string[]=>value.match(/[\p{L}\p{N}\p{M}_]+/gu)??[];
 if(selectedFormats.size>1&&!words(before.slice(from,to)).some(word=>words(proposed).includes(word)))throw Error('Thay toàn bộ nhiều định dạng không có span văn bản làm căn cứ ánh xạ.');
 for(const[word,formats]of wordFormats)if(formats.size>1){const count=(value:string)=>[...value.matchAll(/[\p{L}\p{N}\p{M}_]+/gu)].filter(match=>match[0]===word).length;if(count(before)!==count(after))throw Error('Từ lặp có nhiều định dạng không xác định duy nhất vùng bị thay đổi.');}
 const output:NonNullable<JSONContent['content']>=[];let cursor=0;
 for(const hunk of changes){const removed=slice(node,hunk.from,hunk.to),near=slice(node,Math.max(0,hunk.from-1),Math.min(before.length,hunk.from+1)),formats=new Map((removed.length?removed:near).map(run=>[key(run.marks),run.marks]));if(formats.size>1)throw Error('Một thay đổi cắt qua nhiều định dạng hoặc chèn ở ranh giới định dạng mơ hồ.');const marks=[...formats.values()][0];output.push(...slice(node,cursor,hunk.from),...(hunk.insert?[{type:'text',text:hunk.insert,...marks?.length?{marks}:{}}]:[]));cursor=hunk.to;}
 output.push(...slice(node,cursor,before.length));return{node:{...node,content:output},changes,before,after};
}
export function patchAssistantText(doc:Y.Doc,path:number[],before:string,changes:AssistantTextHunk[]){
 let leaf:unknown=doc.getXmlFragment('content');for(const index of path)leaf=leaf instanceof Y.XmlElement||leaf instanceof Y.XmlFragment?leaf.get(index):null;
 if(!(leaf instanceof Y.XmlElement)||leaf.length!==1||!(leaf.get(0) instanceof Y.XmlText))throw Error('Cấu trúc Yjs chưa ánh xạ duy nhất tới một vùng văn bản.');
 const value=leaf.get(0) as Y.XmlText;if(value.toDelta().map((run:{insert:unknown})=>typeof run.insert==='string'?run.insert:'\uFFFC').join('')!==before)throw Error('Vùng văn bản Yjs đã thay đổi.');
 doc.transact(()=>{for(const change of [...changes].reverse()){
  const attributes=new Map<string,Record<string,unknown>>();let at=0;
  for(const run of value.toDelta()){if(typeof run.insert!=='string')throw Error('Không sửa văn bản có đối tượng nhúng.');const end=at+run.insert.length,a=change.from===change.to?Math.max(0,change.from-1):change.from,b=change.from===change.to?Math.min(value.length,change.from+1):change.to;if(at<b&&end>a)attributes.set(key(run.attributes??{}),run.attributes??{});at=end;}
  if(attributes.size>1)throw Error('Định dạng CRDT của thay đổi không đồng nhất.');const format=[...attributes.values()][0]??{};if(change.to>change.from)value.delete(change.from,change.to-change.from);if(change.insert)value.insert(change.from,change.insert,format);
 }},'assistant-reviewed-text');
}
/** Guarded receipt restoration reuses text objects and unchanged inline anchors. */
export function patchAssistantBlocks(doc:Y.Doc,edits:Iterable<[number,JSONContent]>){
 const plans:Array<{path:number[];before:string;changes:AssistantTextHunk[]}>=[];
 const walk=(current:JSONContent,target:JSONContent,path:number[])=>{
  if(key(current)===key(target))return;
  if(current.type!==target.type||key(current.attrs)!==key(target.attrs))throw Error('Lịch sử đổi cấu trúc/thuộc tính cần patch cấu trúc riêng.');
  if(['paragraph','heading'].includes(current.type??'')){
   if((current.content??[]).some(run=>run.type!=='text')||(target.content??[]).some(run=>run.type!=='text'))throw Error('Lịch sử có đối tượng chưa hỗ trợ.');
   const plan=preserveAssistantInline(current,0,text(current).length,text(target));if(key(editorSchema.nodeFromJSON(plan.node).toJSON())!==key(editorSchema.nodeFromJSON(target).toJSON()))throw Error('Không khôi phục duy nhất được định dạng đã lưu.');if(plan.changes.length)plans.push({path,before:plan.before,changes:plan.changes});return;
  }
  if((current.content?.length??0)!==(target.content?.length??0))throw Error('Lịch sử đổi số node cần patch cấu trúc riêng.');for(let i=0;i<(current.content?.length??0);i++)walk(current.content![i]!,target.content![i]!,[...path,i]);
 };
 const snapshot=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(doc,'content')).toJSON();
 for(const[index,target]of edits){const block=snapshot.content?.[index];if(!block)throw Error('Khối đã thay đổi.');walk(block,editorSchema.nodeFromJSON(target).toJSON(),[index]);
 }
 doc.transact(()=>{for(const plan of plans)patchAssistantText(doc,plan.path,plan.before,plan.changes);},'assistant-reviewed-history');
}
