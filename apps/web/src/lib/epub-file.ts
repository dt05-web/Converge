import JSZip from 'jszip';
import {isSafeLink,isBookmarkId,isBookmarkLink,isFootnoteId, type DocumentContent} from '@converge/shared';

// EPUB is reflowable; reject document objects that cannot be represented by
// this exporter rather than silently omitting their content.
const nodes=new Set(['doc','paragraph','heading','text','hardBreak','bulletList','orderedList','listItem','blockquote','codeBlock','horizontalRule','table','tableRow','tableCell','tableHeader','embeddedImage','inlineImage','bookmark','footnote','footnoteParagraphBreak','taskList','taskItem','pageBreak']);
export function checkEpubContent(node:DocumentContent):void{
 if(!nodes.has(node.type??''))throw new Error('EPUB chưa bảo toàn '+node.type+'. Hãy dùng DOCX.');
 for(const child of node.content??[])checkEpubContent(child);
}
const NS='http://www.w3.org/1999/xhtml';
const tags=new Set('p div span h1 h2 h3 h4 h5 h6 b strong i em u s strike del sup sub mark a br ul ol li blockquote pre code hr table thead tbody tfoot tr th td colgroup col img figure figcaption'.split(' '));
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
function assertXML(s:string){if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(s))throw new Error('EPUB chứa ký tự XML không hợp lệ.');return s;}
export async function exportEpub(html:string,title:string):Promise<Blob>{
 const zip=new JSZip();
 // OCF requires mimetype to be the first uncompressed entry.
 zip.file('mimetype','application/epub+zip',{compression:'STORE'});
 zip.file('META-INF/container.xml','<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
 const template=document.createElement('template');template.innerHTML=html;
 const body=template.content;
 const xml=document.implementation.createDocument(NS,'html',null);
 const root=xml.documentElement;root.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:lang','vi');root.setAttribute('lang','vi');
 const head=xml.createElementNS(NS,'head'),titleEl=xml.createElementNS(NS,'title');titleEl.textContent=assertXML(title||'Tài liệu');head.append(titleEl);root.append(head);
 const main=xml.createElementNS(NS,'body');root.append(main);
 const images:{name:string;type:string}[]=[], headings:{id:string;text:string}[]=[],notes:{id:string;body:Element;ref:string}[]=[];
 const EPUB='http://www.idpf.org/2007/ops';
 root.setAttributeNS('http://www.w3.org/2000/xmlns/','xmlns:epub',EPUB);
 const bookmarks=new Set<string>();
 for(const el of Array.from(body.querySelectorAll('[data-bookmark-id]'))){
  const id=el.getAttribute('data-bookmark-id');if(!isBookmarkId(id)||bookmarks.has(id))throw Error('Dấu trang EPUB không hợp lệ hoặc trùng.');
  bookmarks.add(id);
 }
 let total=0,count=0;
 function copy(n:Node,depth:number):Node{
  if(++count>50000||depth>64)throw new Error('EPUB quá phức tạp.');
  if(n.nodeType===3)return xml.createTextNode(assertXML(n.textContent??''));
  if(!(n instanceof HTMLElement))return xml.createTextNode('');
  const tag=n.localName;
  if(n.hasAttribute('data-footnote-id')){
   const id=n.getAttribute('data-footnote-id');if(!isFootnoteId(id)||notes.some(note=>note.id===id))throw Error('Chú thích EPUB không hợp lệ.');
   const ref='ref-'+id,link=xml.createElementNS(NS,'a'),num=notes.length+1;
   const aside=xml.createElementNS(NS,'aside');aside.setAttribute('id',id);aside.setAttributeNS(EPUB,'epub:type','footnote');
   notes.push({id,body:aside,ref});
   const para=xml.createElementNS(NS,'p');para.append(xml.createTextNode(String(num)+'. '));
   for(const child of Array.from(n.childNodes))para.append(copy(child,depth+1));
   const back=xml.createElementNS(NS,'a');back.setAttribute('href','#'+ref);back.textContent=' ↩';para.append(back);aside.append(para);
   link.setAttribute('id',ref);link.setAttribute('href','#'+id);link.setAttributeNS(EPUB,'epub:type','noteref');link.textContent='['+num+']';return link;
  }
  if(n.hasAttribute('data-page-break')){const hr=xml.createElementNS(NS,'hr');hr.setAttribute('style','break-after:page;');return hr;}
  if(!tags.has(tag))throw new Error('EPUB chưa hỗ trợ phần tử '+tag+'. Hãy dùng DOCX.');
  const out=xml.createElementNS(NS,tag);
  const bookmark=n.getAttribute('data-bookmark-id');if(isBookmarkId(bookmark))out.setAttribute('id',bookmark);
  for(const key of ['title','alt','colspan','rowspan','start','width','height']){const value=n.getAttribute(key);if(value!==null)out.setAttribute(key,assertXML(value));}
  const style=n.getAttribute('style');
  if(style){if(/url\s*\(|expression\s*\(|@import|[<>]/i.test(style))throw new Error('EPUB chứa CSS không hỗ trợ.');out.setAttribute('style',assertXML(style));}
  if(tag==='a'){
   const href=n.getAttribute('href');
   if(href){if(!isSafeLink(href)||isBookmarkLink(href)&&!bookmarks.has(href.slice(1)))throw new Error('Đích liên kết EPUB không tồn tại hoặc không an toàn.');out.setAttribute('href',assertXML(href));}
  }
  if(tag==='img'){
   const src=n.getAttribute('src')??'',m=src.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
   if(!m)throw new Error('EPUB yêu cầu ảnh PNG/JPEG nhúng, không tải ảnh ngoài.');
   const bytes=Uint8Array.from(atob(m[2]!),c=>c.charCodeAt(0));total+=bytes.length;
   if(total>32*1024*1024)throw new Error('Tổng ảnh EPUB vượt 32 MB.');
   if(m[1]==='png'?![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v):bytes[0]!==255||bytes[1]!==216)throw new Error('Ảnh EPUB không đúng định dạng.');
   const name='image-'+(images.length+1)+'.'+(m[1]==='png'?'png':'jpg');
   images.push({name,type:'image/'+m[1]});zip.file('EPUB/'+name,bytes);out.setAttribute('src',name);
   if(!out.hasAttribute('alt'))out.setAttribute('alt','');
  }
  if(tag==='li'&&n.getAttribute('data-type')==='taskItem'){
   const checked=n.getAttribute('data-checked')==='true';
   const label=xml.createElementNS(NS,'span');label.textContent=checked?'☑ ':'☐ ';label.setAttribute('aria-label',checked?'Đã hoàn thành':'Chưa hoàn thành');out.append(label);
   for(const c of Array.from(n.childNodes))if(!(c instanceof HTMLElement&&c.localName==='label'))out.append(copy(c,depth+1));
  }else for(const c of Array.from(n.childNodes))out.append(copy(c,depth+1));
  if(/^h[1-6]$/.test(tag)){const id='heading-'+(headings.length+1);out.setAttribute('id',id);headings.push({id,text:out.textContent||id});}
  return out;
 }
 for(const n of Array.from(body.childNodes))main.append(copy(n,0));
 if(notes.length){const section=xml.createElementNS(NS,'section');section.setAttributeNS(EPUB,'epub:type','footnotes');const title=xml.createElementNS(NS,'h2');title.textContent='Chú thích';section.append(title,...notes.map(n=>n.body));main.append(section);}
 const xhtml='<?xml version="1.0" encoding="UTF-8"?>'+new XMLSerializer().serializeToString(xml);
 zip.file('EPUB/document.xhtml',xhtml);
 const safeTitle=esc(assertXML(title||'Tài liệu'));
 const nav=headings.length?headings.map(h=>'<li><a href="document.xhtml#'+h.id+'">'+esc(h.text)+'</a></li>').join(''):'<li><a href="document.xhtml">'+safeTitle+'</a></li>';
 zip.file('EPUB/nav.xhtml','<?xml version="1.0" encoding="UTF-8"?><html xmlns="'+NS+'" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="vi"><head><title>'+safeTitle+'</title></head><body><nav epub:type="toc" id="toc"><h1>Mục lục</h1><ol>'+nav+'</ol></nav></body></html>');
 const id='urn:uuid:'+crypto.randomUUID(),modified=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
 zip.file('EPUB/package.opf','<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">'+id+'</dc:identifier><dc:title>'+safeTitle+'</dc:title><dc:language>vi</dc:language><meta property="dcterms:modified">'+modified+'</meta></metadata><manifest><item id="doc" href="document.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'+images.map((im,i)=>'<item id="image'+i+'" href="'+im.name+'" media-type="'+im.type+'"/>').join('')+'</manifest><spine><itemref idref="doc"/></spine></package>');
 return zip.generateAsync({type:'blob',mimeType:'application/epub+zip',compression:'DEFLATE'});
}
