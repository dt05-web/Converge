import type {JSONContent} from '@tiptap/core';
import {editorSchema} from './editor-schema';
export function assistantStructureIntent(request:string):'paragraphs'|'bulletList'|'orderedList'|null{
 if(/(?:không|đừng|chưa)\s+(?:tách|nối|gộp|chuyển|đổi)/iu.test(request))return null;
 if(/(?:tách|nối|gộp)\s+(?:các\s+|những\s+|hai\s+)?đoạn|(?:chuyển|đổi).{0,40}(?:thành|sang)\s+(?:các\s+)?đoạn/iu.test(request))return 'paragraphs';
 if(/(?:chuyển|đổi).{0,40}(?:danh sách đánh số|danh sách có thứ tự)/iu.test(request))return 'orderedList';
 if(/(?:chuyển|đổi).{0,40}(?:danh sách|gạch đầu dòng)/iu.test(request))return 'bulletList';
 if(/(?:tách|nối|gộp)\s+(?:các\s+|những\s+|hai\s+)?đoạn|(?:chuyển|đổi).{0,40}(?:thành|sang)\s+(?:các\s+)?đoạn/iu.test(request))return 'paragraphs';
 return null;
}
/** Only a literal, whitespace-normalized redistribution is objectively mapped.
 * Selected nodes get new identities; callers must reject anchored annotations.
 * All outside nodes are retained by the structural patch. */
export function planAssistantStructure(roots:JSONContent[],proposed:string,request:string){
 const intent=assistantStructureIntent(request);if(!intent)throw Error('Chưa có yêu cầu rõ để đổi cấu trúc đoạn/danh sách.');
 const leaves:JSONContent[]=[];
 for(const root of roots){
  if(root.type==='paragraph')leaves.push(root);
  else if(['bulletList','orderedList'].includes(root.type??''))for(const item of root.content??[]){if(item.type!=='listItem'||item.content?.length!==1||item.content[0]?.type!=='paragraph')throw Error('Danh sách lồng hoặc mục nhiều đoạn chưa có ánh xạ cấu trúc duy nhất.');leaves.push(item.content[0]);}
  else throw Error('Chỉ đổi cấu trúc đoạn văn và danh sách phẳng; vùng khác dùng bản xem trước.');
 }
 if(!leaves.length||leaves.length>12||leaves.some(leaf=>leaf.content?.some(run=>run.type!=='text')))throw Error('Cấu trúc có đối tượng hoặc vượt giới hạn.');
 const attrs=editorSchema.nodeFromJSON(leaves[0]!).toJSON().attrs;
 if(leaves.some(leaf=>JSON.stringify(editorSchema.nodeFromJSON(leaf).toJSON().attrs)!==JSON.stringify(attrs)))throw Error('Các đoạn có thuộc tính khác nhau; không tự chọn thuộc tính khi nối/tách.');
 const runs:NonNullable<JSONContent['content']>=[];let pending:JSONContent|undefined;
 for(const leaf of leaves){for(const run of leaf.content??[])for(const char of run.text??''){
  if(/\s/u.test(char)){if(runs.length)pending={...run,text:' '};continue;}
  if(pending){runs.push(pending);pending=undefined;}const previous=runs.at(-1);if(previous&&JSON.stringify(previous.marks)===JSON.stringify(run.marks))previous.text+=char;else runs.push({...run,text:char});
 }if(runs.length)pending={type:'text',text:' '};}
 const source=runs.map(run=>run.text).join(''),lines=proposed.split('\n').map(line=>line.trim().replace(/\s+/gu,' '));
 if(!lines.length||lines.length>12||lines.some(line=>!line)||lines.join(' ')!==source)throw Error('Đổi cấu trúc chỉ được phân bố lại nguyên văn; thay đổi ngữ nghĩa hoặc ký hiệu chưa ánh xạ sẽ giữ xem trước.');
 let cursor=0;const paragraphs=lines.map(line=>{const start=cursor,end=start+line.length;cursor=end+1;let at=0;return{type:'paragraph',attrs,content:runs.flatMap(run=>{const a=at;at+=run.text!.length;return a<end&&at>start?[{...run,text:run.text!.slice(Math.max(start,a)-a,Math.min(end,at)-a)}]:[];})} satisfies JSONContent;});
 const result=intent==='paragraphs'?paragraphs:[{type:intent,...intent==='orderedList'?{attrs:{start:1}}:{},content:paragraphs.map(paragraph=>({type:'listItem',content:[paragraph]}))}];
 editorSchema.nodeFromJSON({type:'doc',content:result}).check();return result;
}
