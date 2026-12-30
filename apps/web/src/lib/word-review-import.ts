import JSZip from 'jszip';
import {Transform} from '@tiptap/pm/transform';
import {editorSchema,validateContent,isWordTextRange,type DocumentContent} from '@converge/shared';
import {checkWordArchive,importWordContent} from './word-file';
import type {ImageSource} from './asset-client';
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const W14='http://schemas.microsoft.com/office/word/2010/wordml';
const W15='http://schemas.microsoft.com/office/word/2012/wordml';
const MIME='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const revisionNames=new Set(['ins','del','moveFrom','moveTo','moveFromRangeStart','moveFromRangeEnd','moveToRangeStart','moveToRangeEnd','cellIns','cellDel','cellMerge','customXmlInsRangeStart','customXmlInsRangeEnd','customXmlDelRangeStart','customXmlDelRangeEnd']);
const commentNames=new Set(['commentRangeStart','commentRangeEnd','commentReference']);
const reject=(why:string):never=>{throw Error('Word rà soát: '+why);};
const is=(e:Element|undefined|null,name:string)=>!!e&&e.namespaceURI===W&&e.localName===name;
const nodes=(x:Document|Element,name:string)=>Array.from(x.getElementsByTagNameNS(W,name));
function parse(xml:string){
 if(xml.length>8_000_000||/<!DOCTYPE|<!ENTITY/i.test(xml))return reject('XML không an toàn hoặc quá lớn.');
 const d=new DOMParser().parseFromString(xml,'application/xml');if(d.querySelector('parsererror'))return reject('XML không hợp lệ.');return d;
}
const xml=(d:Document)=>new XMLSerializer().serializeToString(d);
function revision(e:Element){return e.namespaceURI===W&&(revisionNames.has(e.localName)||e.localName.endsWith('Change'));}
async function packageReview(buffer:ArrayBuffer){
 checkWordArchive(buffer);const zip=await JSZip.loadAsync(buffer);
 const f=zip.file('word/document.xml');if(!f)return reject('thiếu document.xml.');
 const main=parse(await f.async('string'));
 const elements=nodes(main,'*');
 const revisions=elements.filter(revision),markers=elements.filter(e=>commentNames.has(e.localName));
 const commentsFile=zip.file('word/comments.xml'),comments=commentsFile?parse(await commentsFile.async('string')):null;
 const definitions=comments?nodes(comments,'comment'):[];
 // A review in another story cannot be silently omitted from a body-only import.
 for(const part of Object.keys(zip.files).filter(n=>/^word\/(?:header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(n))){
  const other=nodes(parse(await zip.file(part)!.async('string')),'*');
  if(other.some(e=>revision(e)||commentNames.has(e.localName)))return reject('rà soát trong đầu/chân trang hoặc chú thích chưa hỗ trợ.');
 }
 return {zip,main,revisions,markers,definitions};
}
export async function assertNoWordReview(buffer:ArrayBuffer){
 const p=await packageReview(buffer);
 if(p.revisions.length||p.markers.length||p.definitions.length)return reject('tệp có bình luận hoặc Track Changes. Chọn “Nhập rà soát Word thành tài liệu mới” để không mất dữ liệu.');
}
async function pack(zip:JSZip,main:Document){
 zip.file('word/document.xml',xml(main));
 const data=await zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'});
 return new File([data],'review.docx',{type:MIME});
}
type SourceNote={body:string;author:string;date:string};
export type ImportedWordComment=SourceNote&{from:number;to:number;quote:string;resolved:boolean;replies:SourceNote[]};
export type ImportedWordReview={content:DocumentContent;layout:Awaited<ReturnType<typeof importWordContent>>;comments?:ImportedWordComment[];proposed?:DocumentContent;provenance?:string};
function source(e:Element):Pick<SourceNote,'author'|'date'>{
 const author=e.getAttributeNS(W,'author')??'Không rõ',date=e.getAttributeNS(W,'date')??'';
 if(!author.trim()||author.length>300||date.length>64||/[\u0000-\u001f]/.test(author+date))return reject('metadata tác giả không hợp lệ.');
 return {author,date};
}
function simpleRun(run:Element,deleted=false){
 if(!is(run,'r')||Array.from(run.children).some(x=>!is(x,'rPr')&&!is(x,deleted?'delText':'t')))return reject('run rà soát có đối tượng hoặc cấu trúc chưa hỗ trợ.');
 return Array.from(run.children).filter(e=>is(e,deleted?'delText':'t')).map(e=>e.textContent??'').join('');
}
async function removeCommentParts(zip:JSZip){
 for(const name of Object.keys(zip.files))if(/^word\/(?:comments[^/]*\.xml|people\.xml)$/i.test(name))zip.remove(name);
 for(const name of ['word/_rels/document.xml.rels','[Content_Types].xml']){
  const part=zip.file(name);if(!part)continue;const d=parse(await part.async('string'));
  for(const e of Array.from(d.documentElement.children)){
   const target=e.getAttribute('Target')??e.getAttribute('PartName')??'';
   if(/(?:^|\/)(?:comments[^/]*\.xml|people\.xml)$/i.test(target))e.remove();
  }
  zip.file(name,xml(d));
 }
}
export async function importReviewedWord(file:File,storeImage?:(file:File)=>Promise<ImageSource>):Promise<ImportedWordReview>{
 if(!/\.docx$/i.test(file.name)||file.size>10_000_000)return reject('chọn .docx tối đa 10 MB.');
 const buffer=await file.arrayBuffer(),p=await packageReview(buffer);
 const hasComments=!!(p.markers.length||p.definitions.length);
 if(p.revisions.length){
  if(p.revisions.length>1000)return reject('quá nhiều thay đổi.');
  const authors=new Set<string>();
  for(const e of p.revisions){
   for(let parent=e.parentElement;parent;parent=parent.parentElement)if(revision(parent))return reject('revision lồng nhau chưa hỗ trợ.');
   const info=source(e);authors.add(info.author+(info.date?' · '+info.date:''));
   if(['rPrChange','pPrChange'].includes(e.localName)){
    const kind=e.localName==='rPrChange'?'rPr':'pPr',parent=e.parentElement,container=parent?.parentElement;
    if(!is(parent,kind)||!is(container,kind==='rPr'?'r':'p')||e.children.length!==1||!is(e.firstElementChild,kind)||Array.from(e.getElementsByTagNameNS(W,'*')).some(revision))return reject('cấu trúc revision định dạng không hợp lệ.');
    if(kind==='rPr')simpleRun(container!);
    const supported=new Set(kind==='rPr'?['b','i','strike','u','rFonts','sz','szCs','color','shd','highlight','vertAlign','bCs','iCs']:['jc','spacing','ind','keepNext','keepLines','widowControl','pageBreakBefore','pStyle','tabs','pBdr','shd','outlineLvl']);
    if([...Array.from(parent!.children).filter(x=>x!==e),...Array.from(e.firstElementChild!.children)].some(x=>x.namespaceURI!==W||!supported.has(x.localName)))return reject('thuộc tính revision định dạng chưa hỗ trợ.');
   }else{
    if(!['ins','del'].includes(e.localName)||!is(e.parentElement,'p')||!e.children.length)return reject('chưa hỗ trợ đổi cấu trúc hoặc di chuyển.');
    for(const r of Array.from(e.children))simpleRun(r,e.localName==='del');
   }
  }
  const provenance=[...authors].join('; ');if(provenance.length>150)return reject('metadata thay đổi quá dài cho một đề xuất.');
  async function project(accept:boolean){
   const copy=await packageReview(buffer);
   for(const e of copy.revisions){
    if(e.localName==='rPrChange'||e.localName==='pPrChange'){
     if(accept)e.remove();else e.parentElement!.replaceWith(e.firstElementChild!.cloneNode(true));
     continue;
    }
    if((e.localName==='ins')!==accept){e.remove();continue;}
    if(e.localName==='del')for(const t of nodes(e,'delText')){const next=copy.main.createElementNS(W,'w:t');for(const a of Array.from(t.attributes))next.setAttributeNS(a.namespaceURI,a.name,a.value);next.textContent=t.textContent;t.replaceWith(next);}
    e.replaceWith(...Array.from(e.children));
   }
   // Both projections must have intact, identical comment quotes.
   // Only baseline anchors are saved; accepted content stays a proposal.
   if(hasComments){
    const markers=nodes(copy.main,'*').filter(e=>commentNames.has(e.localName));
    if(markers.length!==p.markers.length)return reject('neo bình luận phụ thuộc đoạn thêm/xóa; chưa thể giữ nguyên cả hai bản.');
    const projection=await importReviewedWord(await pack(copy.zip,copy.main),storeImage);
    if(!projection.comments?.length||projection.proposed)return reject('không khôi phục được bình luận trong cả hai bản.');
    return projection;
   }
   const layout=await importWordContent(await pack(copy.zip,copy.main),storeImage);
   return {content:layout.content,layout} as ImportedWordReview;
  }
  // For mixed files, also parse the accepted comments projection and ensure
  // every quote remains unchanged. Do not attach an anchor to changed text.
  if(hasComments){
   for(const e of p.revisions)if(['ins','del'].includes(e.localName)&&e.getElementsByTagNameNS(W,'*').length&&Array.from(e.getElementsByTagNameNS(W,'*')).some(x=>commentNames.has(x.localName)))return reject('neo bình luận nằm trong revision.');
  }
  const base=await project(false),accepted=await project(true);
  if(hasComments&&JSON.stringify(base.comments?.map(({from,to,...c})=>c))!==JSON.stringify(accepted.comments?.map(({from,to,...c})=>c)))return reject('nội dung được bình luận thay đổi giữa hai bản; không tự suy đoán neo.');
  if(editorSchema.nodeFromJSON(base.content).eq(editorSchema.nodeFromJSON(accepted.content)))return reject('không có thay đổi nội dung biểu diễn được.');
  return {content:base.content,layout:base.layout,...base.comments?{comments:base.comments}:{},proposed:accepted.content,provenance};
 }
 if(!p.definitions.length||!p.markers.length)return reject('không tìm thấy bình luận hoặc Track Changes được hỗ trợ.');
 if(p.definitions.length>500)return reject('quá nhiều bình luận.');
 const defs=new Map<string,SourceNote&{para:string;parent?:string;resolved:boolean}>();
 const byPara=new Map<string,string>();
 for(const e of p.definitions){
  const id=e.getAttributeNS(W,'id')??'',ps=Array.from(e.children);
  if(!/^\d+$/.test(id)||defs.has(id)||!ps.length||ps.some(n=>!is(n,'p')))return reject('cấu trúc bình luận không hợp lệ.');
  const body=ps.map(par=>Array.from(par.children).filter(n=>!is(n,'pPr')).map(r=>{
   // Native Word prefixes the comment body with a visual annotation reference.
   // It is not user text; accept only this inert reference run.
   if(is(r,'r')&&nodes(r,'annotationRef').length===1&&Array.from(r.children).every(n=>is(n,'rPr')||is(n,'annotationRef')))return '';
   return simpleRun(r);
  }).join('')).join('\n');
  if(!body.trim()||body.length>3500)return reject('bình luận trống hoặc quá dài.');
  const para=ps.at(-1)!.getAttributeNS(W14,'paraId')??'';
  if(para){if(byPara.has(para))return reject('ID đoạn bình luận trùng.');byPara.set(para,id);}
  defs.set(id,{...source(e),body,para,resolved:false});
 }
 const extended=p.zip.file('word/commentsExtended.xml');
 if(extended)for(const e of Array.from(parse(await extended.async('string')).getElementsByTagNameNS(W15,'commentEx'))){
  const id=byPara.get(e.getAttributeNS(W15,'paraId')??'');if(!id)return reject('thread không có định nghĩa.');
  const d=defs.get(id)!;d.resolved=e.getAttributeNS(W15,'done')==='1';
  const parent=e.getAttributeNS(W15,'paraIdParent');if(parent){const value=byPara.get(parent);if(!value||value===id)return reject('thread cha không hợp lệ.');d.parent=value;}
 }
 const prefix='CVGREV'+crypto.randomUUID().replaceAll('-','').toUpperCase(),ranges:{id:string;start:string;end:string;quote:string}[]=[];
 const roots=[...defs].filter(([,d])=>!d.parent);
 if(roots.length>200||[...defs.values()].some(d=>d.parent&&defs.get(d.parent)?.parent))return reject('luồng nhiều tầng hoặc quá nhiều luồng.');
 for(const [id] of roots){
  const start=p.markers.filter(e=>is(e,'commentRangeStart')&&e.getAttributeNS(W,'id')===id),end=p.markers.filter(e=>is(e,'commentRangeEnd')&&e.getAttributeNS(W,'id')===id),refs=p.markers.filter(e=>is(e,'commentReference')&&e.getAttributeNS(W,'id')===id);
  if(start.length!==1||end.length!==1||refs.length!==1||!is(start[0]!.parentElement,'p')||!is(end[0]!.parentElement,'p'))return reject('neo bình luận không hợp lệ.');
  const first=start[0]!.parentElement!,last=end[0]!.parentElement!;
  if(refs[0]!.parentElement?.parentElement!==last)return reject('reference không nằm cuối vùng bình luận.');
  const texts=(children:Element[]):string=>children.filter(e=>!commentNames.has(e.localName)&&!is(e,'pPr')).map(r=>{
   if(is(r,'r')&&nodes(r,'commentReference').length)return '';
   if(is(r,'hyperlink')){
    // Hyperlink text is part of the range; the normal DOCX importer validates
    // the destination. Do not infer anchors around nested field/object markup.
    if(!r.children.length||Array.from(r.children).some(e=>!is(e,'r')))return reject('liên kết trong vùng bình luận có cấu trúc chưa hỗ trợ.');
    return Array.from(r.children).map(e=>simpleRun(e)).join('');
   }
   return simpleRun(r);
  }).join('');
  let quote:string;
  if(first===last){
   const siblings=Array.from(first.children),a=siblings.indexOf(start[0]!),z=siblings.indexOf(end[0]!);
   if(a>=z)return reject('neo bình luận đảo chiều.');
   quote=texts(siblings.slice(a+1,z));
  }else{
   let siblings:Element[];
   if(first.parentElement===last.parentElement&&(is(first.parentElement,'body')||is(first.parentElement,'tc'))){
    siblings=Array.from(first.parentElement!.children);
   }else{
    const tableOf=(par:Element)=>{const cell=par.parentElement,row=cell?.parentElement,table=row?.parentElement;return is(cell,'tc')&&is(row,'tr')&&is(table,'tbl')?table:null;};
    const table=tableOf(first);
    if(!table||table!==tableOf(last))return reject('neo bình luận qua cấu trúc phức tạp.');
    siblings=[];
    for(const row of Array.from(table.children).filter(e=>!is(e,'tblPr')&&!is(e,'tblGrid'))){
     if(!is(row,'tr'))return reject('cấu trúc hàng chưa hỗ trợ.');
     for(const cell of Array.from(row.children).filter(e=>!is(e,'trPr'))){
      if(!is(cell,'tc')||nodes(cell,'hMerge').length)return reject('neo qua ô gộp ngang kiểu cũ chưa hỗ trợ.');
      const merge=nodes(cell,'vMerge');
      if(merge.length>1)return reject('ô gộp dọc không hợp lệ.');
      if(merge.length){
       const mode=merge[0]!.getAttributeNS(W,'val')??'continue';
       if(!['restart','continue'].includes(mode))return reject('ô gộp dọc không hợp lệ.');
       if(mode==='continue'){
        // A continuation is not an independent cell in the imported model.
        // Only omit physically empty continuation paragraphs, never text or anchors.
        const children=Array.from(cell.children).filter(e=>!is(e,'tcPr'));
        if(!children.length||children.some(p=>!is(p,'p')||Array.from(p.children).some(e=>!is(e,'pPr')&&(!is(e,'r')||simpleRun(e)!==''))))return reject('ô tiếp nối gộp dọc có nội dung hoặc neo chưa hỗ trợ.');
        continue;
       }
      }
      for(const par of Array.from(cell.children).filter(e=>!is(e,'tcPr'))){
       if(!is(par,'p'))return reject('neo qua cấu trúc ô chưa hỗ trợ.');
       siblings.push(par);
      }
     }
    }
   }
   const a=siblings.indexOf(first),z=siblings.indexOf(last);
   if(a>=z||siblings.slice(a,z+1).some(e=>!is(e,'p')))return reject('neo bình luận qua bảng hoặc ngắt phần.');
   quote=siblings.slice(a,z+1).map((par,i,all)=>{
    const children=Array.from(par.children),from=i===0?children.indexOf(start[0]!)+1:0,to=i===all.length-1?children.indexOf(end[0]!):children.length;
    return texts(children.slice(from,to));
   }).filter(Boolean).join('\n');
  }
  if(!quote.trim()||quote.length>2000)return reject('vùng bình luận trống hoặc quá dài.');
  ranges.push({id,start:prefix+'S'+id+'END',end:prefix+'E'+id+'END',quote});
 }
 const allIds=new Set(roots.map(([id])=>id));
 // Word requires a commentReference for replies in the same paragraph as
 // their root reference. Legacy Converge exports did not contain one.
 for(const [id,d] of defs)if(d.parent){
  const refs=p.markers.filter(e=>e.getAttributeNS(W,'id')===id);
  const parent=p.markers.find(e=>is(e,'commentReference')&&e.getAttributeNS(W,'id')===d.parent);
  if(refs.length>1||refs.some(e=>!is(e,'commentReference')||e.parentElement?.parentElement!==parent?.parentElement?.parentElement))return reject('reference phản hồi không khớp luồng cha.');
 }
 if(p.markers.some(e=>!allIds.has(e.getAttributeNS(W,'id')??'')&&!(is(e,'commentReference')&&defs.get(e.getAttributeNS(W,'id')??'')?.parent)))return reject('neo không khớp với luồng bình luận.');
 const sentinel=(text:string)=>{const r=p.main.createElementNS(W,'w:r'),t=p.main.createElementNS(W,'w:t');t.textContent=text;r.append(t);return r;};
 for(const e of p.markers){
  const range=ranges.find(r=>r.id===e.getAttributeNS(W,'id'))!;
  if(is(e,'commentReference')){const r=e.parentElement;if(!is(r,'r')||Array.from(r!.children).some(n=>!is(n,'rPr')&&!is(n,'commentReference')))return reject('reference bình luận không hợp lệ.');r!.remove();}
  else e.replaceWith(sentinel(is(e,'commentRangeStart')?range.start:range.end));
 }
 await removeCommentParts(p.zip);
 const converted=await importWordContent(await pack(p.zip,p.main),storeImage),model=editorSchema.nodeFromJSON(converted.content);
 const positions=new Map<string,{from:number;to:number}>();
 const tokens=ranges.flatMap(r=>[r.start,r.end]);
 model.descendants((n,pos)=>{if(!n.isText||!n.text)return;for(const t of tokens){const i=n.text.indexOf(t);if(i>=0){if(positions.has(t)||n.text.indexOf(t,i+1)>=0)return reject('marker trùng.');positions.set(t,{from:pos+i,to:pos+i+t.length});}}});
 if(positions.size!==tokens.length)return reject('không khôi phục được tất cả neo.');
 const tr=new Transform(model);
 for(const v of [...positions.values()].sort((a,b)=>b.from-a.from))tr.delete(v.from,v.to);
 const content=validateContent(tr.doc.toJSON());
 const comments=ranges.map(r=>{
  const from=tr.mapping.map(positions.get(r.start)!.from),to=tr.mapping.map(positions.get(r.end)!.from);
  if(!isWordTextRange(tr.doc,from,to)||tr.doc.textBetween(from,to,'\n')!==r.quote)return reject('vùng chữ sau nhập không khớp nguồn; không gắn neo bằng suy đoán.');
  const d=defs.get(r.id)!;return {from,to,quote:r.quote,body:d.body,author:d.author,date:d.date,resolved:d.resolved,replies:[...defs.values()].filter(x=>x.parent===r.id).map(x=>({body:x.body,author:x.author,date:x.date}))};
 });
 return {content,layout:converted,comments};
}
