import {Fragment,Slice,type Node as PMNode} from '@tiptap/pm/model';
import type {Editor} from '@tiptap/react';
import {editorSchema,validateContent,remapPastedBookmarks,type DocumentContent} from '@converge/shared';
import {checkedRichTemplate,type RichTemplate} from '@converge/shared';
export {checkedRichTemplate,type RichTemplate};
export function captureRichTemplate(editor:Editor,title:string){
 const sel=editor.state.selection;if(sel.empty)throw Error('Hãy bôi đen nội dung cần lưu mẫu.');
 const nodes:DocumentContent[]=[];
 const slice=sel.content();slice.content.forEach(n=>nodes.push(n.toJSON()));
 return checkedRichTemplate({title,content:{type:'doc',content:nodes}});
}
export function insertRichTemplate(editor:Editor,value:RichTemplate){
 const t=checkedRichTemplate(value),nodes:DocumentContent[]=[];
 const fragment=Fragment.fromArray((t.content.content??[]).map(n=>editorSchema.nodeFromJSON(n)));
 remapPastedBookmarks(new Slice(fragment,0,0)).content.forEach((n:PMNode)=>nodes.push(n.toJSON()));
 return editor.chain().focus().insertContent(nodes).run();
}
