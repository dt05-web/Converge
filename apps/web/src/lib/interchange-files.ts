import {editorSchema,validateContent,isSafeLink,isSafeEmbeddedImage,type DocumentContent} from '@converge/shared';
import {DOMParser as PMParser} from '@tiptap/pm/model';
import JSZip from 'jszip';
import { Marked } from 'marked';

export type ExportFormat='txt'|'html'|'docx'|'htmlzip'|'md'|'rtf'|'epub'|'odt';
const MAX_FILE=2_000_000;
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const tags=new Set('P DIV SPAN H1 H2 H3 H4 H5 H6 B STRONG I EM U S STRIKE DEL SUP SUB MARK A BR UL OL LI BLOCKQUOTE PRE CODE HR TABLE THEAD TBODY TFOOT TR TH TD IMG'.split(' '));
const styles=['font-family','font-size','color','background-color','font-weight','font-style','text-decoration','text-align','vertical-align','line-height','margin-left','margin-right','margin-top','margin-bottom','text-indent'];
export function importHtmlContent(html:string):DocumentContent{
 if(html.length>MAX_FILE)throw new Error('HTML vượt giới hạn 2 MB.');
 // Template is inert: never attach imported DOM, fetch external assets, or execute scripts.
 const source=document.createElement('template');source.innerHTML=html;
 source.content.querySelectorAll('head,title,script,style,link,meta,iframe,object,embed,svg,math,form,input,textarea,button,noscript,template').forEach(el=>el.remove());
 const clean=document.createElement('div');
 let count=0;
 function copy(n:Node,depth:number):Node[]{
  if(++count>50000||depth>50)throw new Error('HTML quá phức tạp.');
  if(n.nodeType===3)return [document.createTextNode(n.textContent??'')];
  if(!(n instanceof HTMLElement))return [];
  if(n.tagName==='IMG'){
   const src=n.getAttribute('src');if(!isSafeEmbeddedImage(src))throw new Error('HTML chứa ảnh ngoài hoặc ảnh không hỗ trợ. Hãy nhúng ảnh raster trước khi nhập.');
   const el=document.createElement('img');el.src=src;el.alt=(n.getAttribute('alt')??'').slice(0,300);return [el];
  }
  const children=Array.from(n.childNodes).flatMap(c=>copy(c,depth+1));
  if(!tags.has(n.tagName))return children;
  const el=document.createElement(n.tagName.toLowerCase());
  if(n.tagName==='DIV'&&n.hasAttribute('data-column-region')){
   const count=Number(n.getAttribute('data-column-count')),gap=Number(n.getAttribute('data-column-gap'));
   if(!Number.isInteger(count)||count<2||count>3||!Number.isFinite(gap)||gap<4||gap>30)throw Error('Vùng cột HTML không hợp lệ.');
   el.dataset.columnRegion='true';el.dataset.columnCount=String(count);el.dataset.columnGap=String(gap);el.dataset.columnSeparator=String(n.getAttribute('data-column-separator')==='true');
  }
  if(n.tagName==='DIV'&&n.hasAttribute('data-column-break')){if(!n.parentElement?.hasAttribute('data-column-region')||n.textContent?.trim()||n.children.length)throw Error('Ngắt cột HTML không hợp lệ.');el.dataset.columnBreak='true';}
  if(n.tagName==='A'&&isSafeLink(n.getAttribute('href')))el.setAttribute('href',n.getAttribute('href')!);
  if(n.tagName==='UL'&&n.getAttribute('data-type')==='taskList')el.setAttribute('data-type','taskList');
  if(n.tagName==='LI'&&n.getAttribute('data-type')==='taskItem'){el.setAttribute('data-type','taskItem');el.setAttribute('data-checked',n.getAttribute('data-checked')==='true'?'true':'false');}
  if(n.tagName==='OL'){const start=Number(n.getAttribute('start')??1);if(Number.isInteger(start)&&start>=1&&start<=100000)el.setAttribute('start',String(start));}
  if(['TD','TH'].includes(n.tagName))for(const k of ['colspan','rowspan']){const v=Number(n.getAttribute(k));if(Number.isInteger(v)&&v>=1&&v<=100)el.setAttribute(k,String(v));}
  for(const key of styles){const v=n.style.getPropertyValue(key);if(v&&v.length<200&&!/url\s*\(|expression\s*\(|var\s*\(/i.test(v))el.style.setProperty(key,v);}
  el.append(...children);return [el];
 }
 for(const n of Array.from(source.content.childNodes))clean.append(...copy(n,0));
 return validateContent(PMParser.fromSchema(editorSchema).parse(clean).toJSON());
}
export function importPlainText(text:string):DocumentContent{
 return validateContent({type:'doc',content:text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n').map(line=>({type:'paragraph',content:line?[{type:'text',text:line}]:[]}))});
}
/** CommonMark/GFM parser; raw HTML and remote images never execute or load.
 * All resulting HTML passes the same detached allow-list parser as file import. */
const markdown=new Marked({gfm:true,breaks:false,async:false});
markdown.use({renderer:{
 html(token){return escape(token.text);},
 image(token){return isSafeEmbeddedImage(token.href)?'<img src="'+escape(token.href)+'" alt="'+escape(token.text)+'"/>':escape(token.raw);},
 link(token){const body=this.parser.parseInline(token.tokens);return isSafeLink(token.href)?'<a href="'+escape(token.href)+'">'+body+'</a>':body;},
 checkbox(token){return token.checked?'[x] ':'[ ] ';},
 list(token){
  if(token.ordered||!token.items.length||!token.items.every(item=>item.task))return false;
  return '<ul data-type="taskList">'+token.items.map(item=>'<li data-type="taskItem" data-checked="'+String(item.checked===true)+'"><div>'+this.parser.parse(item.tokens.filter(t=>t.type!=='checkbox'))+'</div></li>').join('')+'</ul>';
 }
}});
export function markdownHtml(source:string):string{
 if(source.length>MAX_FILE)throw new Error('Markdown vượt giới hạn 2 MB.');
 if(source.split(/\r?\n/).some(line=>line.length>100000||/^[ \t]{160}/.test(line)||/^(?:>\s*){40}/.test(line)))throw new Error('Markdown quá phức tạp.');
 return markdown.parse(source.replace(/^\uFEFF/,''),{async:false});
}
export function importMarkdown(text:string){return importHtmlContent(markdownHtml(text));}
export async function importInterchange(file:File):Promise<DocumentContent>{
 if(/\.odt$/i.test(file.name)){const {importOdt}=await import('./odt-file');return importOdt(file);}
 if(!file.size||file.size>MAX_FILE)throw new Error('Chọn tệp UTF-8 không rỗng, tối đa 2 MB.');
 if(/\.rtf$/i.test(file.name)){const {importRtf,decodeRtfBytes}=await import('./rtf-import');return importRtf(decodeRtfBytes(new Uint8Array(await file.arrayBuffer())));}
 const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
 if(/\.txt$/i.test(file.name))return importPlainText(text);
 if(/\.html?$/i.test(file.name))return importHtmlContent(text);
 if(/\.(md|markdown)$/i.test(file.name))return importMarkdown(text);
 throw new Error('Chỉ hỗ trợ TXT, HTML, Markdown, ODT và RTF.');
}
export function exportMarkdown(content:DocumentContent):string{
 const data=validateContent(content);
 const esc=(s:string)=>s.replace(/[\\\x60*_\[\]#<>!~|+.-]/g,'\\$&');
 const unsupported=(kind:unknown):never=>{throw new Error('Markdown chưa bảo toàn '+String(kind)+'. Hãy dùng DOCX/HTML.');};
 function inline(n:DocumentContent):string{
  if(n.type==='hardBreak')return '  \n';
  if(n.type==='inlineImage'||n.type==='embeddedImage'){
   const a=n.attrs??{};if(!isSafeEmbeddedImage(a.src))return unsupported('ảnh không nhúng');
   return '!['+esc(String(a.alt??''))+']('+a.src+')';
  }
  if(n.type!=='text')return unsupported(n.type);
  const marks=n.marks??[],types=new Set(marks.map(m=>m.type));
  for(const m of marks)if(!['bold','italic','strike','code','link'].includes(m.type))return unsupported(m.type);
  const raw=n.text??'',text=esc(raw);
  let value=text;
  if(types.has('code')){
   const longest=(raw.match(/\x60+/g)??[]).reduce((max,x)=>Math.max(max,x.length),0);const fence='\x60'.repeat(longest+1);
   const padding=/^[\x60 ]|[\x60 ]$/.test(raw)?' ':'';
   value=fence+padding+raw+padding+fence;
  }
  const match=value.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
  let core=match[2]!;
  if(core){if(types.has('bold')&&types.has('italic'))core='***'+core+'***';else if(types.has('bold'))core='**'+core+'**';else if(types.has('italic'))core='*'+core+'*';if(types.has('strike'))core='~~'+core+'~~';}
  value=match[1]+core+match[3];
  const link=marks.find(m=>m.type==='link');
  if(link){const href=link.attrs?.href;if(!isSafeLink(href)||href.startsWith('#')||/[<>\s]/.test(href))return unsupported('liên kết');value='['+value+']('+( /[()]/.test(href)?'<'+href+'>':href )+')';}
  return value;
 }
 function block(n:DocumentContent,depth=0):string{
  if(depth>32)return unsupported('cấu trúc quá sâu');
  const children=n.content??[];
  if(n.type==='paragraph'||n.type==='heading')return (n.type==='heading'?'#'.repeat(Number(n.attrs?.level??1))+' ':'')+children.map(inline).join('');
  if(n.type==='blockquote')return children.map(c=>block(c,depth+1)).join('\n\n').split('\n').map(l=>'> '+l).join('\n');
  if(n.type==='codeBlock'){const text=children.map(c=>c.text??'').join('');const fence='\x60'.repeat(Math.max(3,1+(text.match(/\x60+/g)??[]).reduce((max,x)=>Math.max(max,x.length),0)));return fence+'\n'+text+'\n'+fence;}
  if(n.type==='horizontalRule')return '---';
  if(n.type==='embeddedImage')return inline(n);
  if(['bulletList','orderedList','taskList'].includes(n.type??''))return children.map((li,i)=>{
   if(!['listItem','taskItem'].includes(li.type??'')||li.content?.[0]?.type!=='paragraph')return unsupported('mục danh sách');
   const marker=n.type==='orderedList'?(Number(n.attrs?.start??1)+i)+'. ':'- ';
   const checked=n.type==='taskList'?(li.attrs?.checked?'[x] ':'[ ] '):'';
   const first=block(li.content[0]!,depth+1);
   const tail=li.content.slice(1).map(c=>block(c,depth+1)).join('\n\n');
   const indentation=' '.repeat(marker.length);
   return marker+checked+first.replaceAll('\n','\n'+indentation)+(tail?'\n'+tail.split('\n').map(l=>indentation+l).join('\n'):'');
  }).join('\n');
  if(n.type==='table'){
   const width=children[0]?.content?.length??0;
   if(!width||!children[0]?.content?.every(c=>c.type==='tableHeader'))return unsupported('bảng không có hàng tiêu đề');
   const rows=children.map(row=>{
    if(row.content?.length!==width)return unsupported('bảng không đều');
    return '| '+row.content.map(cell=>{
     if((cell.attrs?.colspan??1)!==1||(cell.attrs?.rowspan??1)!==1||cell.content?.length!==1||cell.content[0]?.type!=='paragraph')return unsupported('ô bảng gộp hoặc nhiều đoạn');
     const value=block(cell.content[0],depth+1);
     if(value.includes('\n'))return unsupported('ngắt dòng trong ô');
     return value;
    }).join(' | ')+' |';
   });
   return [rows[0],'| '+Array.from({length:width},()=> '---').join(' | ')+' |',...rows.slice(1)].join('\n');
  }
  return unsupported(n.type);
 }
 return (data.content??[]).map(n=>block(n)).join('\n\n')+'\n';
}
export async function zipHtml(html:string):Promise<Blob>{
 const template=document.createElement('template');template.innerHTML=html;
 const zip=new JSZip();let index=0,total=0;
 for(const img of template.content.querySelectorAll('img')){
  const src=img.getAttribute('src')??'';
  const match=src.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if(!match)throw new Error('ZIP HTML còn ảnh chưa được nhúng.');
  const bytes=Uint8Array.from(atob(match[2]!),c=>c.charCodeAt(0));total+=bytes.length;if(total>32*1024*1024)throw new Error('Tổng ảnh vượt 32 MB.');
  const path='images/image-'+(++index)+'.'+(match[1]==='jpeg'?'jpg':match[1]);
  zip.file(path,bytes);img.setAttribute('src',path);
 }
 // Caller supplies a full standalone HTML document. Template parsing strips
 // html/head/body wrappers, so preserve the original head and only transform body.
 const body=html.match(/<body>([\s\S]*)<\/body>/i);
 if(!body)throw new Error('Thiếu body HTML.');
 const content=document.createElement('template');content.innerHTML=body[1]!;
 const paths=Array.from(template.content.querySelectorAll('img')).map(img=>img.getAttribute('src')!);
 Array.from(content.content.querySelectorAll('img')).forEach((img,i)=>img.setAttribute('src',paths[i]!));
 zip.file('index.html',html.replace(body[0],()=>'<body>'+content.innerHTML+'</body>'));
 return zip.generateAsync({type:'blob',mimeType:'application/zip',compression:'DEFLATE'});
}
