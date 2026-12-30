import {validateContent,type DocumentContent} from './index';
export type RichTemplate={title:string;content:DocumentContent};
export function checkedRichTemplate(value:unknown):RichTemplate{
 if(!value||typeof value!=='object')throw Error('Mẫu không hợp lệ.');
 const t=value as RichTemplate;
 if(typeof t.title!=='string'||!t.title.trim()||t.title.length>160||JSON.stringify(t.content).length>180000)throw Error('Mẫu quá lớn hoặc tên không hợp lệ.');
 const content=validateContent(t.content);
 function walk(n:DocumentContent){if(['documentPane','sectionBreak','embeddedImage','inlineImage','drawingBlock','chartBlock'].includes(n.type??''))throw Error('Mẫu cá nhân chưa hỗ trợ ảnh, đối tượng hoặc ngắt phần phụ thuộc tài liệu.');if(n.type==='smartChip'&&['person','document','folder','task'].includes(String(n.attrs?.kind)))throw Error('Không lưu tham chiếu phụ thuộc quyền truy cập trong mẫu cá nhân.');for(const c of n.content??[])walk(c);}
 walk(content);return {title:t.title.trim(),content};
}
