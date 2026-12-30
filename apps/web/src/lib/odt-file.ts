import {interchangeColumnWidths} from './interchange-table';
import {loadImageBytes,type ImageSource} from './asset-client';
import {rasterDimensions} from './interchange-raster';
import JSZip from 'jszip';
import {isSafeLink,isSafeEmbeddedImage,readImageEdit,imageEditChanged,readImageLayout,safeFontFamily,isSafeColor,validateContent,pageDimensions,isValidPageGeometry,assetReference,MAX_EMBEDDED_IMAGE_BYTES,type PageGeometry,type DocumentContent,type PageLayout} from '@converge/shared';

const mime='application/vnd.oasis.opendocument.text';
const ns={
 office:'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
 text:'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
 style:'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
 fo:'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
 xlink:'http://www.w3.org/1999/xlink',
 table:'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
 draw:'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
 svg:'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
 manifest:'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0'
};
const decl=Object.entries(ns).filter(([k])=>k!=='manifest').map(([k,v])=>' xmlns:'+k+'="'+v+'"').join('');
const xmlDecl='<?xml version="1.0" encoding="UTF-8"?>';
function esc(s:unknown){const v=String(s);if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(v))throw new Error('ODT chứa ký tự XML không hợp lệ.');return v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));}
const attr=(a:Record<string,string>)=>Object.entries(a).map(([k,v])=>' '+k+'="'+esc(v)+'"').join('');
const unsupported=(what:unknown):never=>{throw new Error('ODT chưa bảo toàn '+String(what)+'. Hãy dùng DOCX.');};
const px=(value:number)=>Number((value*2.54/96).toFixed(6))+'cm';
function textXml(s:string){
 // ODF collapses plain XML spaces; text:s preserves runs and edge spaces.
 return s.split(/( +|\t|\r\n|\r|\n)/).map(p=>/^ +$/.test(p)?'<text:s text:c="'+p.length+'"/>':p==='\t'?'<text:tab/>':/^[\r\n]+$/.test(p)?'<text:line-break/>':esc(p)).join('');
}
function odfColor(value:unknown){
 if(!isSafeColor(value))return unsupported('màu');
 const el=document.createElement('span');el.style.color=value;
 const rgb=el.style.color.match(/^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\)$/);
 if(rgb)return '#'+rgb.slice(1).map(v=>Number(v).toString(16).padStart(2,'0')).join('');
 if(/^#[0-9a-f]{6}$/i.test(value))return value;
 if(/^#[0-9a-f]{3}$/i.test(value))return '#'+value.slice(1).split('').map(c=>c+c).join('');
 if(value==='transparent')return value;
 // Resolve named colors without loading any resources.
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
 if(ctx){ctx.fillStyle=value;if(/^#[0-9a-f]{6}$/i.test(ctx.fillStyle))return ctx.fillStyle;}
 return unsupported('màu bán trong suốt');
}
export async function exportOdt(content:DocumentContent,layout:PageLayout,userId?:string):Promise<Blob>{
 const doc=validateContent(content);
 const zip=new JSZip();zip.file('mimetype',mime,{compression:'STORE'});
 const images=new WeakMap<DocumentContent,{path:string;width:number;height:number;alt:string}>();
 const imageParts:{path:string;type:string}[]=[];let totalImages=0;
 const pageWidth=(pageDimensions(layout).width-layout.left-layout.right)*96/25.4;
 async function prepare(n:DocumentContent){
  if(n.type==='embeddedImage'||n.type==='inlineImage'){
   const a=n.attrs??{},edit=readImageEdit(a),mode=readImageLayout(a);
   if((!isSafeEmbeddedImage(a.src)&&!assetReference(a))||imageEditChanged(edit)||!['block','inline'].includes(mode.layout)||mode.caption)return unsupported('ảnh ngoài, ảnh chỉnh sửa hoặc bố trí nâng cao');
   const blob=await loadImageBytes(a,userId),type=blob.type;
   if(!['image/png','image/jpeg'].includes(type)||blob.size>8*1024*1024)return unsupported('ảnh không phải PNG/JPEG hoặc quá lớn');
   totalImages+=blob.size;if(imageParts.length>=100||totalImages>8_000_000)return unsupported('tổng ảnh vượt giới hạn 8 MB');
   const data=new Uint8Array(await blob.arrayBuffer()),kind=type==='image/png'?'png':'jpeg';
   const dim=rasterDimensions(data,kind);
   const bitmap=await createImageBitmap(blob);
   if(bitmap.width!==dim.width||bitmap.height!==dim.height){bitmap.close();return unsupported('kích thước ảnh không khớp');}
   const w=pageWidth*Number(a.width??100)/100,h=edit.heightPx??w*bitmap.height/bitmap.width;bitmap.close();
   const path='Pictures/image-'+(imageParts.length+1)+(kind==='png'?'.png':'.jpg');
   imageParts.push({path,type});zip.file(path,data);
   images.set(n,{path,width:w,height:h,alt:String(a.alt??'')});
  }
  for(const child of n.content??[])await prepare(child);
 }
 await prepare(doc);
 function picture(n:DocumentContent){
  const im=images.get(n);if(!im)return unsupported('ảnh');
  return '<draw:frame text:anchor-type="as-char" svg:width="'+px(im.width)+'" svg:height="'+px(im.height)+'"><draw:image xlink:href="'+im.path+'" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:desc>'+esc(im.alt)+'</svg:desc></draw:frame>';
 }
 const lists=new Map<string,string>();
 function listStyle(ordered:boolean){
  const key=ordered?'number':'bullet',old=lists.get(key);if(old)return old;
  const name='CVList'+(lists.size+1);lists.set(key,name);
  const levels=Array.from({length:10},(_,i)=>ordered?'<text:list-level-style-number text:level="'+(i+1)+'" style:num-format="1" style:num-suffix="."/>':'<text:list-level-style-bullet text:level="'+(i+1)+'" text:bullet-char="•"/>').join('');
  styles.push('<text:list-style style:name="'+name+'">'+levels+'</text:list-style>');return name;
 }
 const styles:string[]=[], styleNames=new Map<string,string>();
 function style(family:'text'|'paragraph',props:Record<string,string>,textProps:Record<string,string>={},kind?:string){
  const key=JSON.stringify([family,props,textProps,kind]),old=styleNames.get(key);if(old)return old;
  const name='CV'+(styleNames.size+1);styleNames.set(key,name);
  styles.push('<style:style style:name="'+name+'" style:family="'+family+'"'+(kind?' style:display-name="'+esc(kind)+'"':'')+'>'+
    (family==='paragraph'?'<style:paragraph-properties'+attr(props)+'/>':'')+
    (family==='text'||Object.keys(textProps).length?'<style:text-properties'+attr(family==='text'?props:textProps)+'/>':'')+'</style:style>');
  return name;
 }
 function inline(node:DocumentContent):string{
  if(node.type==='inlineImage')return picture(node);
  if(node.type==='hardBreak')return '<text:line-break/>';
  if(node.type==='documentTab')return '<text:tab/>';
  if(node.type!=='text')return unsupported(node.type);
  let value=textXml(node.text??''),link:string|undefined;
  const p:Record<string,string>={};
  for(const m of node.marks??[]){
   const a=m.attrs??{};
   switch(m.type){
    case 'bold':p['fo:font-weight']='bold';break;
    case 'italic':p['fo:font-style']='italic';break;
    case 'underline':p['style:text-underline-style']='solid';p['style:text-underline-width']='auto';break;
    case 'strike':p['style:text-line-through-style']='solid';break;
    case 'scriptPosition':p['style:text-position']=a.position==='sub'?'sub 58%':'super 58%';break;
    case 'highlight':p['fo:background-color']=odfColor(a.color??'#ffff00');break;
    case 'textStyle':
     for(const [k,v] of Object.entries(a)){
      if(v===null||v===undefined||v==='')continue;
      if(k==='fontFamily'){const font=safeFontFamily(v);if(!font)return unsupported('font');p['fo:font-family']=font;}
      else if(k==='fontSize'&&typeof v==='string'){p['fo:font-size']=v.endsWith('px')?Number((parseFloat(v)*.75).toFixed(2))+'pt':v;}
      else if(k==='color')p['fo:color']=odfColor(v);
      else if(k==='backgroundColor')p['fo:background-color']=odfColor(v);
      else return unsupported(k);
     }break;
    case 'link':if(!isSafeLink(a.href)||a.href.startsWith('#'))return unsupported('liên kết nội bộ');link=a.href;break;
    default:return unsupported(m.type);
   }
  }
  if(Object.keys(p).length)value='<text:span text:style-name="'+style('text',p)+'">'+value+'</text:span>';
  return link?'<text:a xlink:type="simple" xlink:href="'+esc(link)+'">'+value+'</text:a>':value;
 }
 const propertyMap={spaceBefore:'fo:margin-top',spaceAfter:'fo:margin-bottom',indentLeft:'fo:margin-left',indentRight:'fo:margin-right',indentFirst:'fo:text-indent'} as const;
 function block(n:DocumentContent):string{
  if(n.type==='embeddedImage')return '<text:p text:style-name="'+style('paragraph',{'fo:text-align':String(n.attrs?.alignment??'center')})+'">'+picture(n)+'</text:p>';
  if(n.type==='bulletList'||n.type==='orderedList'){
   const a=n.attrs??{};if(a.numberingMode||a.bulletGlyph||a.listStyle&&a.listStyle!=='decimal'&&a.listStyle!=='disc')return unsupported('kiểu đánh số tùy chỉnh');
   const name=listStyle(n.type==='orderedList');
   return '<text:list text:style-name="'+name+'">'+(n.content??[]).map((li,i)=>{
    if(li.type!=='listItem')return unsupported(li.type);
    const start=i===0&&n.type==='orderedList'&&Number(a.start??1)!==1?' text:start-value="'+Number(a.start)+'"':'';
    return '<text:list-item'+start+'>'+(li.content??[]).map(block).join('')+'</text:list-item>';
   }).join('')+'</text:list>';
  }
  if(n.type==='table'){
   const rows=n.content??[],width=(rows[0]?.content??[]).reduce((sum,c)=>sum+Number(c.attrs?.colspan??1),0);
   if(width<1||width>100||rows.length>500)return unsupported('kích thước bảng');
   if(Object.values(n.attrs??{}).some(v=>v!=null))return unsupported('thuộc tính bảng nâng cao');
   const grid=Array.from({length:rows.length},()=>Array<DocumentContent|null|undefined>(width));
   for(let y=0;y<rows.length;y++){
    const r=rows[y]!;if(r.type!=='tableRow'||Object.values(r.attrs??{}).some(v=>v!=null&&v!==false))return unsupported('thuộc tính hàng nâng cao');
    let x=0;
    for(const c of r.content??[]){
     while(x<width&&grid[y]![x]!==undefined)x++;
     const a=c.attrs??{},w=Number(a.colspan??1),h=Number(a.rowspan??1);
     if(!['tableCell','tableHeader'].includes(c.type??'')||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||x+w>width||y+h>rows.length)return unsupported('vùng ô gộp');
     for(let dy=0;dy<h;dy++)for(let dx=0;dx<w;dx++){
      if(grid[y+dy]![x+dx]!==undefined)return unsupported('ô gộp chồng nhau');
      grid[y+dy]![x+dx]=dx||dy?null:c;
     }
     x+=w;
    }
    if(grid[y]!.includes(undefined))return unsupported('bảng không đều');
   }
   let header=0;while(header<rows.length&&rows[header]?.content?.every(c=>c.type==='tableHeader'))header++;
   if(rows.slice(header).some(r=>r.content?.some(c=>c.type==='tableHeader')))return unsupported('tiêu đề bảng hỗn hợp');
   if(rows.slice(0,header).some((r,y)=>r.content?.some(c=>y+Number(c.attrs?.rowspan??1)>header)))return unsupported('ô gộp qua hàng tiêu đề');
   const cell=(c:DocumentContent|null|undefined)=>{
    if(c===null)return '<table:covered-table-cell/>';
    if(!c)return unsupported('ô thiếu');
    const a=c.attrs??{},p:Record<string,string>={};
    const allowed=new Set(['colspan','rowspan','colwidth','cellBackground','cellVertical']);
    for(const side of ['Top','Right','Bottom','Left']){
     const key='cellPadding'+side;allowed.add(key);if(typeof a[key]==='number')p['fo:padding-'+side.toLowerCase()]=px(a[key]);
     const keys=['border'+side+'Width','border'+side+'Style','border'+side+'Color'];keys.forEach(k=>allowed.add(k));
     if(keys.some(k=>a[k]!=null)){
      if(keys.some(k=>a[k]==null))return unsupported('viền ô thiếu thuộc tính');
      p['fo:border-'+side.toLowerCase()]=a[keys[1]!] === 'none'?'none':px(Number(a[keys[0]!]))+' '+a[keys[1]!]+' '+odfColor(a[keys[2]!]);
     }
    }
    if(Object.entries(a).some(([k,v])=>v!=null&&!allowed.has(k)))return unsupported('thuộc tính ô bảng nâng cao');
    if(a.cellBackground)p['fo:background-color']=odfColor(a.cellBackground);
    if(a.cellVertical)p['style:vertical-align']=String(a.cellVertical);
    let st='';if(Object.keys(p).length){const name='CVCell'+styles.length;styles.push('<style:style style:name="'+name+'" style:family="table-cell"><style:table-cell-properties'+attr(p)+'/></style:style>');st=' table:style-name="'+name+'"';}
    const span=(Number(a.colspan??1)>1?' table:number-columns-spanned="'+a.colspan+'"':'')+(Number(a.rowspan??1)>1?' table:number-rows-spanned="'+a.rowspan+'"':'');
    return '<table:table-cell'+st+span+' office:value-type="string">'+(c.content??[]).map(block).join('')+'</table:table-cell>';
   };
   const row=(r:(DocumentContent|null|undefined)[])=>'<table:table-row>'+r.map(cell).join('')+'</table:table-row>';
   const widths=interchangeColumnWidths(rows,width,pageWidth);
   const columns=widths.map(w=>{
    const name='CVColumn'+styles.length;
    styles.push('<style:style style:name="'+name+'" style:family="table-column"><style:table-column-properties style:column-width="'+px(w)+'"/></style:style>');
    return '<table:table-column table:style-name="'+name+'"/>';
   }).join('');
   return '<table:table>'+columns+(header?'<table:table-header-rows>'+grid.slice(0,header).map(row).join('')+'</table:table-header-rows>':'')+grid.slice(header).map(row).join('')+'</table:table>';
  }
  if(n.type==='pageBreak')return '<text:p text:style-name="'+style('paragraph',{'fo:break-before':'page'})+'"/>';
  if(n.type!=='paragraph'&&n.type!=='heading')return unsupported(n.type);
  const a=n.attrs??{},p:Record<string,string>={},t:Record<string,string>={};
  const allowed=new Set(['level','paragraphKind','textAlign','paragraphLineHeight','spaceBefore','spaceAfter','indentLeft','indentRight','indentFirst','pageBreakBefore','keepWithNext','keepLinesTogether','widowControl']);
  for(const [key,v] of Object.entries(a))if(v!=null&&v!==false&&v!==''&&!allowed.has(key))return unsupported(key);
  if(a.textAlign)p['fo:text-align']=a.textAlign;
  if(typeof a.paragraphLineHeight==='number')p['fo:line-height']=String(a.paragraphLineHeight*100)+'%';
  for(const [k,prop] of Object.entries(propertyMap))if(typeof a[k]==='number')p[prop]=px(a[k]);
  if(a.pageBreakBefore)p['fo:break-before']='page';
  if(a.keepWithNext)p['fo:keep-with-next']='always';
  if(a.keepLinesTogether)p['fo:keep-together']='always';
  if(a.widowControl===false){p['fo:widows']='1';p['fo:orphans']='1';}
  else if(a.widowControl===true){p['fo:widows']='2';p['fo:orphans']='2';}
  const level=n.type==='heading'?Number(a.level??1):0;
  if(level){t['fo:font-weight']='bold';t['fo:font-size']=[27,24,21,19.5,18,16.5][level-1]+'pt';}
  else if(a.paragraphKind==='title')t['fo:font-size']='26pt';
  else if(a.paragraphKind==='subtitle')t['fo:font-size']='15pt';
  const kind=a.paragraphKind==='title'?'Converge Title':a.paragraphKind==='subtitle'?'Converge Subtitle':undefined;
  const tag=level?'text:h':'text:p',name=style('paragraph',p,t,kind);
  return '<'+tag+' text:style-name="'+name+'"'+(level?' text:outline-level="'+level+'"':'')+'>'+(n.content??[]).map(inline).join('')+'</'+tag+'>';
 }
 // Page geometry is preserved on export; the import dialog inserts only body
 // content. Reject unsupported running region variants instead of dropping them.
 if(layout.headerDesign||layout.footerDesign||layout.firstHeaderDesign||layout.firstFooterDesign||layout.evenHeaderDesign||layout.evenFooterDesign||layout.numberStart!==1||layout.paragraphStyles)unsupported('đầu/chân trang giàu định dạng, số bắt đầu hoặc kiểu đoạn tùy chỉnh');
 const body=(doc.content??[]).map(block).join('');
 const manifest='<manifest:manifest xmlns:manifest="'+ns.manifest+'" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="'+mime+'" manifest:version="1.3"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>'+imageParts.map(im=>'<manifest:file-entry manifest:full-path="'+im.path+'" manifest:media-type="'+im.type+'"/>').join('')+'</manifest:manifest>';
 zip.file('META-INF/manifest.xml',xmlDecl+manifest);
 const dims=pageDimensions(layout),geom={'fo:page-width':dims.width+'mm','fo:page-height':dims.height+'mm','style:print-orientation':layout.landscape?'landscape':'portrait','fo:margin-top':layout.top+'mm','fo:margin-bottom':layout.bottom+'mm','fo:margin-left':layout.left+'mm','fo:margin-right':layout.right+'mm','fo:background-color':layout.color};
 const first=layout.differentFirst||layout.numbers&&!layout.numberFirst;
 const regions=(['header','footer'] as const).filter(k=>layout[k]||layout.numbers&&layout.numberPosition===k||(first&&(k==='header'?layout.firstHeader:layout.firstFooter))||(layout.differentEven&&(k==='header'?layout.evenHeader:layout.evenFooter)));
 const running=regions.flatMap(k=>{
  const render=(tag:string,value:string,numbered:boolean)=>{
   const text=value?'<text:p text:style-name="CVRunningText">'+textXml(value)+'</text:p>':'';
   const number=numbered?'<text:p text:style-name="CVPageNumber"><text:page-number text:select-page="current">1</text:page-number>'+(layout.numberTotal?'<text:s text:c="1"/>/<text:s text:c="1"/><text:page-count>1</text:page-count>':'')+'</text:p>':'';
   return '<style:'+tag+'>'+text+number+'</style:'+tag+'>';
  };
  const numbered=layout.numbers&&layout.numberPosition===k;
  const variants=[render(k,layout[k],numbered)];
  if(layout.differentEven)variants.push(render(k+'-left',k==='header'?layout.evenHeader:layout.evenFooter,numbered));
  if(first)variants.push(render(k+'-first',layout.differentFirst?(k==='header'?layout.firstHeader:layout.firstFooter):layout[k],numbered&&layout.numberFirst));
  return variants;
 }).join('');
 const runProp=regions.map(k=>{
  const total=k==='header'?layout.top:layout.bottom,distance=k==='header'?layout.headerDistance:layout.footerDistance;
  if(distance+4>total)return unsupported('khoảng cách đầu/chân trang vượt lề');
  geom[k==='header'?'fo:margin-top':'fo:margin-bottom']=distance+'mm';
  return '<style:'+k+'-style><style:header-footer-properties style:dynamic-spacing="true" fo:min-height="'+Number((total-distance).toFixed(2))+'mm"/></style:'+k+'-style>';
 }).join('');
 const runningText='<style:style style:name="CVRunningText" style:family="paragraph"><style:paragraph-properties fo:margin-top="0mm" fo:margin-bottom="0mm" fo:line-height="100%"/><style:text-properties fo:font-size="11pt"/></style:style>';
 zip.file('styles.xml',xmlDecl+'<office:document-styles'+decl+' office:version="1.3"><office:styles>'+runningText+'<style:style style:name="CVPageNumber" style:family="paragraph" style:parent-style-name="CVRunningText"><style:paragraph-properties fo:text-align="'+layout.numberAlign+'"/></style:style></office:styles><office:automatic-styles><style:page-layout style:name="CVPage"><style:page-layout-properties'+attr(geom)+'/>'+runProp+'</style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="CVPage">'+running+'</style:master-page></office:master-styles></office:document-styles>');
 zip.file('content.xml',xmlDecl+'<office:document-content'+decl+' office:version="1.3"><office:automatic-styles>'+styles.join('')+'</office:automatic-styles><office:body><office:text>'+body+'</office:text></office:body></office:document-content>');
 return zip.generateAsync({type:'blob',mimeType:mime,compression:'DEFLATE'});
}

// Only read known XML/mimetype entries, never extract archive paths. The
// central directory limits declared sizes and streamed inflate limits actual
// output even if a malicious entry lies about its expanded size.
const MAX_XML=2_000_000;
function crc32(bytes:Uint8Array){let crc=0xffffffff;for(const b of bytes){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
async function readOdtParts(file:File){
 if(file.size<22||file.size>10_000_000)throw new Error('Chọn ODT tối đa 10 MB.');
 const b=await file.arrayBuffer(),v=new DataView(b),decoder=new TextDecoder('utf-8',{fatal:true});
 let end=b.byteLength-22;while(end>=Math.max(0,b.byteLength-65557)&&v.getUint32(end,true)!==0x06054b50)end--;
 if(end<Math.max(0,b.byteLength-65557)||v.getUint16(end+4,true)||v.getUint16(end+6,true)||end+22+v.getUint16(end+20,true)!==b.byteLength)throw new Error('ZIP ODT không hợp lệ.');
 const count=v.getUint16(end+10,true),start=v.getUint32(end+16,true),len=v.getUint32(end+12,true);
 if(count>2000||count!==v.getUint16(end+8,true)||start+len!==end)throw new Error('ZIP ODT không được hỗ trợ.');
 const entries=new Map<string,{method:number;flags:number;compressed:number;size:number;offset:number;crc:number}>();
 let pos=start;
 for(let i=0;i<count;i++){
  if(pos+46>end||v.getUint32(pos,true)!==0x02014b50)throw new Error('ZIP ODT bị lỗi.');
  const n=v.getUint16(pos+28,true),e=v.getUint16(pos+30,true),c=v.getUint16(pos+32,true),next=pos+46+n+e+c;
  if(next>end)throw new Error('ZIP ODT bị cắt.');
  const name=decoder.decode(b.slice(pos+46,pos+46+n));if(entries.has(name))throw new Error('ZIP ODT trùng tên.');
  entries.set(name,{flags:v.getUint16(pos+8,true),method:v.getUint16(pos+10,true),crc:v.getUint32(pos+16,true),compressed:v.getUint32(pos+20,true),size:v.getUint32(pos+24,true),offset:v.getUint32(pos+42,true)});
  pos=next;
 }
 if(pos!==end)throw new Error('ZIP ODT có thư mục không hợp lệ.');
 async function readBytes(name:string,optional=false,max=MAX_XML):Promise<Uint8Array>{
  const e=entries.get(name);if(!e){if(optional)return new Uint8Array();throw new Error('Thiếu '+name+' trong ODT.');}
  const at=e.offset;if(e.size>max||e.flags&1||![0,8].includes(e.method)||at+30>start||v.getUint32(at,true)!==0x04034b50)throw new Error('ODT mã hóa, quá lớn hoặc không hỗ trợ.');
  const n=v.getUint16(at+26,true),x=v.getUint16(at+28,true),from=at+30+n+x;
  if(from+e.compressed>start||decoder.decode(b.slice(at+30,at+30+n))!==name||v.getUint16(at+8,true)!==e.method||v.getUint16(at+6,true)!==e.flags)throw new Error('ZIP ODT header không khớp.');
  let bytes:Uint8Array;
  if(e.method===0){bytes=new Uint8Array(b.slice(from,from+e.compressed));}
  else{
   const reader=new Blob([b.slice(from,from+e.compressed)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
   const chunks:Uint8Array[]=[];let size=0;
   try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>e.size||size>max)throw new Error('ODT giải nén vượt giới hạn.');chunks.push(x.value);}}
   finally{await reader.cancel().catch(()=>{});}
   bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.byteLength;}
  }
  if(bytes.length!==e.size||crc32(bytes)!==e.crc)throw new Error('ZIP ODT dữ liệu không khớp.');
  return bytes;
 }
 const read=async(name:string,optional=false)=>decoder.decode(await readBytes(name,optional));
 if(await read('mimetype')!==mime)throw new Error('Tệp không phải ODT.');
 const manifest=await read('META-INF/manifest.xml');
 if(/encryption-data/i.test(manifest))throw new Error('ODT mã hóa chưa được hỗ trợ.');
 return {content:await read('content.xml'),styles:await read('styles.xml',true),readBytes};
}
const parseXml=(s:string)=>{
 if(/<!DOCTYPE|<!ENTITY/i.test(s))throw new Error('ODT không cho phép DTD/entity.');
 const xml=new DOMParser().parseFromString(s,'application/xml');if(xml.querySelector('parsererror'))throw new Error('XML ODT không hợp lệ.');
 if(xml.getElementsByTagName('*').length>50000)throw new Error('ODT quá phức tạp.');
 return xml;
};
const get=(el:Element,k:keyof typeof ns,name:string)=>el.getAttributeNS(ns[k],name);
type Props={p:Record<string,string>;t:Record<string,string>;kind?:string};
const prop=(el:Element|undefined)=>Object.fromEntries(Array.from(el?.attributes??[]).map(a=>[(Object.entries(ns).find(([,v])=>v===a.namespaceURI)?.[0]??'unknown')+':'+a.localName,a.value]));
const pxValue=(s:string)=>{const m=s.match(/^(-?\d+(?:\.\d+)?)(cm|mm|in|pt|px)$/);if(!m)return undefined;const factors={cm:96/2.54,mm:96/25.4,in:96,pt:96/72,px:1};return Math.round(Number(m[1])*factors[m[2] as keyof typeof factors]*100)/100;};
export async function importOdtDocument(file:File,storeImage?:(file:File)=>Promise<ImageSource>):Promise<{content:DocumentContent;geometry?:PageGeometry;running?:Partial<PageLayout>}>{
 const parts=await readOdtParts(file),doc=parseXml(parts.content),other=parts.styles?parseXml(parts.styles):null;
 const styles=new Map<string,{p:Record<string,string>;t:Record<string,string>;parent?:string;kind?:string;master?:string}>();
 const faces=new Map<string,string>();
 const defaultParagraph:{p:Record<string,string>;t:Record<string,string>}={p:{},t:{}};
 for(const d of [other,doc])if(d){
  for(const el of Array.from(d.getElementsByTagNameNS(ns.style,'font-face'))){const name=get(el,'style','name'),family=get(el,'svg','font-family')??get(el,'fo','font-family');if(name&&family)faces.set(name,family);}
  for(const el of Array.from(d.getElementsByTagNameNS(ns.style,'default-style'))){
   if(get(el,'style','family')!=='paragraph')continue;
   const child=(tag:string)=>Array.from(el.children).find(x=>x.namespaceURI===ns.style&&x.localName===tag);
   Object.assign(defaultParagraph.p,prop(child('paragraph-properties')));Object.assign(defaultParagraph.t,prop(child('text-properties')));
  }
  for(const el of Array.from(d.getElementsByTagNameNS(ns.style,'style'))){
   const name=get(el,'style','name'),family=get(el,'style','family');if(!name||!['text','paragraph'].includes(family??''))continue;
   const child=(tag:string)=>Array.from(el.children).find(x=>x.namespaceURI===ns.style&&x.localName===tag);
   styles.set(name,{p:prop(child('paragraph-properties')),t:prop(child('text-properties')),parent:get(el,'style','parent-style-name')??undefined,kind:get(el,'style','display-name')??name,master:get(el,'style','master-page-name')??undefined});
  }
 }
 function resolve(name:string|null,seen=new Set<string>()):Props{
  if(!name)return {p:{},t:{}};
  if(seen.has(name)||seen.size>32)throw new Error('ODT style có vòng lặp.');
  const item=styles.get(name);if(!item)return {p:{},t:{},kind:name};
  seen.add(name);const parent=resolve(item.parent??null,seen);
  return {p:{...parent.p,...item.p},t:{...parent.t,...item.t},kind:item.kind??parent.kind};
 }
 const body=doc.getElementsByTagNameNS(ns.office,'text')[0];
 if(!body||doc.documentElement.namespaceURI!==ns.office||doc.documentElement.localName!=='document-content')throw new Error('ODT thiếu nội dung văn bản.');
 const masterFor=(name:string|null,seen=new Set<string>()):string|undefined=>{
  if(!name)return undefined;if(seen.has(name)||seen.size>32)return unsupported('style master có vòng lặp');seen.add(name);
  const style=styles.get(name);return style?.master??masterFor(style?.parent??null,seen);
 };
 const bodyParagraphs=Array.from(body.children).filter(el=>el.namespaceURI===ns.text&&['p','h'].includes(el.localName));
 const requestedMasters=new Set(bodyParagraphs.map(p=>masterFor(get(p,'text','style-name'))).filter(Boolean));
 if(requestedMasters.size>1)return unsupported('nhiều master page trong nội dung');
 const masters=Array.from(other?.getElementsByTagNameNS(ns.style,'master-page')??[]);
 const master=requestedMasters.size?masters.find(m=>get(m,'style','name')===[...requestedMasters][0]):masters.length===1?masters[0]:undefined;
 if((requestedMasters.size||masters.length)&&!master)return unsupported('master page không xác định');
 if(master&&get(master,'style','next-style-name')&&get(master,'style','next-style-name')!==get(master,'style','name'))return unsupported('chuỗi master page nhiều bố cục');
 const pageLayouts=Array.from(other?.getElementsByTagNameNS(ns.style,'page-layout')??[]);
 const pageLayout=master?pageLayouts.find(el=>get(el,'style','name')===get(master,'style','page-layout-name')):pageLayouts.length===1?pageLayouts[0]:undefined;
 const page=pageLayout&&Array.from(pageLayout.children).find(el=>el.namespaceURI===ns.style&&el.localName==='page-layout-properties');
 const cellStyles=new Map<string,Record<string,string>>();
 for(const d of [other,doc])if(d)for(const el of Array.from(d.getElementsByTagNameNS(ns.style,'style'))){if(get(el,'style','family')==='table-cell'){const name=get(el,'style','name');if(name)cellStyles.set(name,prop(Array.from(el.children).find(x=>x.namespaceURI===ns.style&&x.localName==='table-cell-properties')));}}
 const columnStyles=new Map<string,number>();
 for(const d of [other,doc])if(d)for(const el of Array.from(d.getElementsByTagNameNS(ns.style,'style'))){
  if(get(el,'style','family')!=='table-column')continue;
  const name=get(el,'style','name'),p=prop(Array.from(el.children).find(x=>x.namespaceURI===ns.style&&x.localName==='table-column-properties'));
  const w=pxValue(p['style:column-width']??'');if(name&&w!==undefined&&w>=1&&w<=2000)columnStyles.set(name,w);
 }
 const listStyles=new Map<string,Element>();
 for(const d of [other,doc])if(d)for(const el of Array.from(d.getElementsByTagNameNS(ns.text,'list-style'))){const name=get(el,'style','name');if(name)listStyles.set(name,el);}
 const images=new Map<Element,DocumentContent>();let totalImages=0;
 const pendingImages:{node:DocumentContent;file:File}[]=[];
 const frames=Array.from(body.getElementsByTagNameNS(ns.draw,'frame'));
 if(frames.length>100)throw Error('ODT quá nhiều ảnh.');
 for(const frame of frames){
  const im=Array.from(frame.children).find(e=>e.namespaceURI===ns.draw&&e.localName==='image');
  const path=im&&get(im,'xlink','href');
  if(!path||!/^Pictures\/[A-Za-z0-9_.-]+\.(png|jpe?g)$/i.test(path)||path.includes('..'))return unsupported('ảnh ngoài hoặc đường dẫn không hợp lệ');
  const bytes=await parts.readBytes(path,false,8*1024*1024);totalImages+=bytes.length;if(totalImages>8_000_000)return unsupported('tổng ảnh vượt giới hạn 8 MB');
  const type=/\.png$/i.test(path)?'png':'jpeg',dim=rasterDimensions(bytes,type);
  const imageFile=new File([new Uint8Array(bytes)],path.split('/').at(-1)!,{type:'image/'+type});
  const bitmap=await createImageBitmap(imageFile);if(bitmap.width!==dim.width||bitmap.height!==dim.height){bitmap.close();return unsupported('kích thước ảnh không khớp');}bitmap.close();
  const large=bytes.length>MAX_EMBEDDED_IMAGE_BYTES;
  if(large&&!storeImage)return unsupported('ảnh lớn cần kho ảnh của tài liệu');
  const src=large?null:'data:image/'+type+';base64,'+btoa(Array.from(bytes,c=>String.fromCharCode(c)).join(''));
  const alt=Array.from(frame.children).find(e=>e.namespaceURI===ns.svg&&e.localName==='desc')?.textContent??'';
  const w=pxValue(get(frame,'svg','width')??''),h=pxValue(get(frame,'svg','height')??'');

  const available=page?(pxValue(get(page,'fo','page-width')??'')??794)-(pxValue(get(page,'fo','margin-left')??'')??95)-(pxValue(get(page,'fo','margin-right')??'')??95):604;
  if(available<=0||!w||!h||w<=0||h<=0)return unsupported('kích thước ảnh');
  const height=Math.round(h),size=Math.abs(h-w*dim.height/dim.width)>1?{imageSize:[false,height]}:{};
  if('imageSize' in size&&(height<10||height>2000))return unsupported('chiều cao ảnh');
  // Placeholder only in the local parsed candidate, never written to a document.
  const image:DocumentContent={type:'inlineImage',attrs:{src,alt:alt.slice(0,300),width:Math.max(10,Math.min(100,Math.round(w/available*100))),imageLayout:'inline',imageMargin:0,...size}};
  if(large)pendingImages.push({node:image,file:imageFile});images.set(frame,image);
 }
 let nodes=0,chars=0;
 function check(depth:number){if(++nodes>50000||depth>64)throw new Error('ODT quá phức tạp.');}
 function marks(t:Record<string,string>,link?:string){
  const out:NonNullable<DocumentContent['marks']>=[];
  if(t['fo:font-weight']==='bold'||Number(t['fo:font-weight'])>=600)out.push({type:'bold'});
  if(t['fo:font-style']==='italic'||t['fo:font-style']==='oblique')out.push({type:'italic'});
  if(t['style:text-underline-style']&&t['style:text-underline-style']!=='none')out.push({type:'underline'});
  if(t['style:text-line-through-style']&&t['style:text-line-through-style']!=='none')out.push({type:'strike'});
  if(t['style:text-position']?.startsWith('super'))out.push({type:'scriptPosition',attrs:{position:'super'}});
  if(t['style:text-position']?.startsWith('sub'))out.push({type:'scriptPosition',attrs:{position:'sub'}});
  const attrs:Record<string,string>={};
  const f=t['fo:font-family']??faces.get(t['style:font-name']??'');
  if(f){const family=safeFontFamily(f);if(!family)return unsupported('font '+f);attrs.fontFamily=family;}
  const size=t['fo:font-size'];if(size){const p=pxValue(size);if(p===undefined)return unsupported('cỡ chữ '+size);attrs.fontSize=Number((p*.75).toFixed(2))+'pt';}
  if(t['fo:color']&&isSafeColor(t['fo:color']))attrs.color=t['fo:color'];
  if(Object.keys(attrs).length)out.push({type:'textStyle',attrs});
  if(t['fo:background-color']&&t['fo:background-color']!=='transparent'&&isSafeColor(t['fo:background-color']))out.push({type:'highlight',attrs:{color:t['fo:background-color']}});
  if(link)out.push({type:'link',attrs:{href:link}});
  return out;
 }
 function run(text:string,t:Record<string,string>,link?:string):DocumentContent[]{
  if(!text)return [];chars+=text.length;if(chars>1_000_000)throw new Error('ODT quá dài.');
  const m=marks(t,link);return [{type:'text',text,...(m.length?{marks:m}:{})}];
 }
 function inline(node:globalThis.Node,t:Record<string,string>,link:string|undefined,depth:number):DocumentContent[]{
  check(depth);
  if(node.nodeType===3)return run(node.textContent??'',t,link);
  if(node.nodeType!==1)return [];
  const el=node as Element;
  if(el.namespaceURI===ns.draw&&el.localName==='frame'){const image=images.get(el);if(!image)return unsupported('frame');return [image];}
  if(el.namespaceURI!==ns.text)return unsupported(el.tagName);
  const name=el.localName;
  if(name==='s'){const count=Number(get(el,'text','c')??1);if(!Number.isInteger(count)||count<1||count>10000)throw new Error('ODT khoảng trắng quá dài.');return run(' '.repeat(count),t,link);}
  if(name==='tab')return [{type:'documentTab'}];
  if(name==='line-break')return [{type:'hardBreak'}];
  if(name==='soft-page-break')return [];
  if(!['span','a'].includes(name))return unsupported(el.tagName);
  if(name==='a'){const h=get(el,'xlink','href');if(!isSafeLink(h)||h.startsWith('#'))return unsupported('liên kết nội bộ hoặc không an toàn');link=h;}
  const style=resolve(get(el,'text','style-name'));
  return Array.from(el.childNodes).flatMap(x=>inline(x,{...t,...style.t},link,depth+1));
 }
 function readBlocks(parent:Element,depth=0,listDepth=1,inheritedList?:string):DocumentContent[]{
  const blocks:DocumentContent[]=[];
  for(const node of Array.from(parent.childNodes)){
  check(depth);
  if(node.nodeType===3&&!(node.textContent??'').trim())continue;
  if(node.nodeType!==1)return unsupported('nội dung ODT');
  const el=node as Element;
  if(el.namespaceURI===ns.text&&el.localName==='list'){
   const name=get(el,'text','style-name')??inheritedList;
   const definition=name&&listStyles.get(name);
   const lev=definition&&Array.from(definition.children).find(c=>Number(get(c,'text','level'))===listDepth);
   if(!lev||!['list-level-style-number','list-level-style-bullet'].includes(lev.localName))return unsupported('kiểu danh sách ODT');
   const ordered=lev.localName==='list-level-style-number',items=Array.from(el.children);
   if(!items.length||items.some(li=>li.namespaceURI!==ns.text||li.localName!=='list-item'))return unsupported('mục danh sách');
   const start=Number(get(items[0]!,'text','start-value')??get(lev,'text','start-value')??1);
   if(ordered&&(!Number.isInteger(start)||start<1||start>99999||items.slice(1).some(li=>get(li,'text','start-value')!==null)))return unsupported('đánh số ODT');
   blocks.push({type:ordered?'orderedList':'bulletList',...(ordered?{attrs:{start}}:{}),content:items.map(li=>({type:'listItem',content:readBlocks(li,depth+1,listDepth+1,name??undefined)}))});continue;
  }
  if(el.namespaceURI===ns.table&&el.localName==='table'){
   const rows:DocumentContent[]=[],occupied=new Set<string>();let width=0;
   const widths:(number|undefined)[]=[];
   for(const col of Array.from(el.children).filter(c=>c.namespaceURI===ns.table&&c.localName==='table-column')){
    const repeat=Number(get(col,'table','number-columns-repeated')??1);
    if(!Number.isInteger(repeat)||repeat<1||widths.length+repeat>100)return unsupported('cột lặp');
    for(let j=0;j<repeat;j++)widths.push(columnStyles.get(get(col,'table','style-name')??''));
   }
   function row(r:Element,header:boolean){
    if(r.namespaceURI!==ns.table||r.localName!=='table-row'||get(r,'table','number-rows-repeated')||rows.length>=500)return unsupported('hàng lặp hoặc quá lớn');
    const y=rows.length,cells:DocumentContent[]=[];let x=0;
    for(const c of Array.from(r.children)){
     const repeat=Number(get(c,'table','number-columns-repeated')??1);
     if(c.namespaceURI!==ns.table||!Number.isInteger(repeat)||repeat<1||x+repeat>100)return unsupported('ô lặp');
     for(let j=0;j<repeat;j++,x++){
      const key=y+':'+x;
      if(c.localName==='covered-table-cell'){
       if(!occupied.delete(key)||c.textContent?.trim())return unsupported('ô phủ không hợp lệ');continue;
      }
      if(c.localName!=='table-cell'||occupied.has(key))return unsupported('ô gộp chồng nhau');
      const w=Number(get(c,'table','number-columns-spanned')??1),h=Number(get(c,'table','number-rows-spanned')??1);
      if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||x+w>100||y+h>500)return unsupported('kích thước ô gộp');
      for(let dy=0;dy<h;dy++)for(let dx=0;dx<w;dx++)if(dx||dy){const k=(y+dy)+':'+(x+dx);if(occupied.has(k))return unsupported('ô gộp chồng nhau');occupied.add(k);}
      const a:Record<string,unknown>={colspan:w,rowspan:h};
      const measured=widths.slice(x,x+w);if(measured.length===w&&measured.every(v=>v!==undefined))a.colwidth=measured.map(v=>Math.round(v!));
      const p=cellStyles.get(get(c,'table','style-name')??'')??{};
      if(/^#[0-9a-f]{6}$/i.test(p['fo:background-color']??''))a.cellBackground=p['fo:background-color'];
      if(['top','middle','bottom'].includes(p['style:vertical-align']??''))a.cellVertical=p['style:vertical-align'];
      for(const side of ['Top','Right','Bottom','Left']){
       const k=side.toLowerCase(),padding=pxValue(p['fo:padding-'+k]??p['fo:padding']??'');
       if(padding!==undefined)a['cellPadding'+side]=padding;
       const border=p['fo:border-'+k]??p['fo:border'];
       if(border==='none'){a['border'+side+'Style']='none';a['border'+side+'Width']=0;a['border'+side+'Color']='#000000';}
       else if(border){const m=border.match(/^(\S+) (solid|dashed|dotted|double) (#[0-9a-f]{6})$/i);if(!m)return unsupported('viền ô');a['border'+side+'Width']=pxValue(m[1]!);a['border'+side+'Style']=m[2];a['border'+side+'Color']=m[3];}
      }
      cells.push({type:header?'tableHeader':'tableCell',attrs:a,content:readBlocks(c,depth+1)});
     }
    }
    if(!cells.length||!x||width&&x!==width||[...occupied].some(k=>k.startsWith(y+':')))return unsupported('bảng không đều hoặc thiếu ô phủ');
    width=x;rows.push({type:'tableRow',content:cells});
   }
   for(const child of Array.from(el.children)){
    if(child.localName==='table-column')continue;
    if(child.localName==='table-header-rows'){for(const r of Array.from(child.children))row(r,true);}
    else row(child,false);
   }
   if(!rows.length||occupied.size||widths.length&&widths.length!==width)return unsupported('bảng trống hoặc vùng gộp vượt bảng');blocks.push({type:'table',content:rows});continue;
  }
  if(el.namespaceURI!==ns.text||!['p','h'].includes(el.localName))return unsupported(el.tagName);
  const style=resolve(get(el,'text','style-name')),p={...defaultParagraph.p,...style.p},a:Record<string,unknown>={};
  if(el.localName==='h'){const level=Number(get(el,'text','outline-level')??1);if(!Number.isInteger(level)||level<1||level>6)return unsupported('cấp heading');a.level=level;}
  if(el.localName==='p'&&['Converge Title','Title'].includes(style.kind??''))a.paragraphKind='title';
  if(el.localName==='p'&&['Converge Subtitle','Subtitle'].includes(style.kind??''))a.paragraphKind='subtitle';
  if(['left','right','center','justify','start','end'].includes(p['fo:text-align']??''))a.textAlign=p['fo:text-align']==='start'?'left':p['fo:text-align']==='end'?'right':p['fo:text-align'];
  for(const [k,key] of [['spaceBefore','fo:margin-top'],['spaceAfter','fo:margin-bottom'],['indentLeft','fo:margin-left'],['indentRight','fo:margin-right'],['indentFirst','fo:text-indent']] as const){if(p[key]){const n=pxValue(p[key]);if(n!==undefined)a[k]=n;}}
  if(p['fo:line-height']?.endsWith('%'))a.paragraphLineHeight=Number(p['fo:line-height'].slice(0,-1))/100;
  if(p['fo:break-before']==='page'&&!(el===bodyParagraphs[0]&&masterFor(get(el,'text','style-name'))))a.pageBreakBefore=true;
  if(p['fo:keep-with-next']==='always')a.keepWithNext=true;
  if(p['fo:keep-together']==='always')a.keepLinesTogether=true;
  if(p['fo:widows']&&p['fo:orphans'])a.widowControl=Number(p['fo:widows'])>=2&&Number(p['fo:orphans'])>=2;
  const content=Array.from(el.childNodes).flatMap(x=>inline(x,{...defaultParagraph.t,...style.t},undefined,depth+1));
  if(content.length===1&&content[0]?.type==='inlineImage'){const image=content[0];image.type='embeddedImage';Object.assign(image.attrs!,{imageLayout:'block',alignment:a.textAlign==='left'||a.textAlign==='right'?a.textAlign:'center'});blocks.push(image);continue;}
  blocks.push({type:el.localName==='h'?'heading':'paragraph',attrs:a,...(content.length?{content}:{})});
 }
 return blocks.length?blocks:[{type:'paragraph'}];
 }
 const content:DocumentContent={type:'doc',content:readBlocks(body)};
 // Validate candidate structure with a tiny valid raster placeholder before upload.
 for(const pending of pendingImages)pending.node.attrs!.src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAF0lEQVR4nGOUSznBQApgIkn1qIYRpAEAEMMBYl3ka/IAAAAASUVORK5CYII=';
 validateContent(content);
 let geometry:PageGeometry|undefined,running:Partial<PageLayout>|undefined;
 const runningDistance:Partial<PageLayout>={};
 if(page&&pageLayout){
  const mm=(key:string)=>{const value=pxValue(get(page,'fo',key)??'');return value===undefined?NaN:Math.round(value*25.4/96*100)/100;};
  const bodyMargin=(k:'header'|'footer')=>{
   const side=k==='header'?'top':'bottom',outer=mm('margin-'+side);
   const wrapper=Array.from(pageLayout.children).find(el=>el.namespaceURI===ns.style&&el.localName===k+'-style');
   const props=wrapper&&Array.from(wrapper.children).find(el=>el.namespaceURI===ns.style&&el.localName==='header-footer-properties');
   if(!props)return outer;
   const min=pxValue(get(props,'fo','min-height')??get(props,'svg','height')??'0mm'),gap=pxValue(get(props,'fo','margin-'+(k==='header'?'bottom':'top'))??'0mm');
   if(min===undefined||gap===undefined||min<0||gap<0)return unsupported('kích thước đầu/chân trang');
   if(outer>=0&&outer<=41)runningDistance[k==='header'?'headerDistance':'footerDistance']=outer;
   return Math.round((outer+(min+gap)*25.4/96)*100)/100;
  };
  const w=mm('page-width'),h=mm('page-height'),candidate:PageGeometry={size:'Custom',customWidth:Math.min(w,h),customHeight:Math.max(w,h),landscape:w>h,top:bodyMargin('header'),bottom:bodyMargin('footer'),left:mm('margin-left'),right:mm('margin-right')};
  if(isValidPageGeometry(candidate))geometry=candidate;
 }
 if(master&&geometry){
  const regions=Array.from(master.children);
  const candidate:Partial<PageLayout>={header:'',footer:'',numbers:false,numberTotal:false,numberFirst:true,numberStart:1,differentFirst:false,differentEven:false,headerDesign:'',footerDesign:'',firstHeader:'',firstFooter:'',evenHeader:'',evenFooter:'',firstHeaderDesign:'',firstFooterDesign:'',evenHeaderDesign:'',evenFooterDesign:'',...runningDistance};
  type RegionKey='header'|'footer'|'firstHeader'|'firstFooter'|'evenHeader'|'evenFooter';
  const regionNames:Record<string,RegionKey>={header:'header',footer:'footer','header-first':'firstHeader','footer-first':'firstFooter','header-left':'evenHeader','footer-left':'evenFooter'};
  const numbers=new Map<RegionKey,{align:'left'|'center'|'right';total:boolean}>();
  const seen=new Set<RegionKey>();
  let representable=true;
  for(const region of regions){
   const k=regionNames[region.localName];if(region.namespaceURI!==ns.style||!k||seen.has(k)){representable=false;break;}
   seen.add(k);
   if(k.startsWith('first'))candidate.differentFirst=true;
   if(k.startsWith('even'))candidate.differentEven=true;
   const paragraphs=Array.from(region.children);
   const texts:string[]=[];
   for(const p of paragraphs){
    if(p.namespaceURI!==ns.text||p.localName!=='p'){representable=false;break;}
    const fields=Array.from(p.children),number=fields.filter(x=>x.namespaceURI===ns.text&&x.localName==='page-number'),total=fields.filter(x=>x.namespaceURI===ns.text&&x.localName==='page-count');
    if(number.length){
     if(number.length!==1||total.length>1||numbers.has(k)||fields.some(x=>x.namespaceURI!==ns.text||!['page-number','page-count','s'].includes(x.localName))){representable=false;break;}
     const style=resolve(get(p,'text','style-name')).p,align=style['fo:text-align'];
     const literal=Array.from(p.childNodes).filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim();
     if(literal!==(total.length?'/':'')){representable=false;break;}
     numbers.set(k,{total:total.length===1,align:align==='left'||align==='right'?align:'center'});
    }else{
     if(fields.some(x=>x.namespaceURI!==ns.text||!['s','tab','line-break'].includes(x.localName))){representable=false;break;}
     const value=Array.from(p.childNodes).map(n=>n.nodeType===3?n.textContent??'':(n as Element).localName==='s'?' '.repeat(Math.min(180,Math.max(1,Number(get(n as Element,'text','c')??1)||1))):(n as Element).localName==='tab'?'\t':'\n').join('');
     texts.push(value);
    }
   }
   const value=texts.join('\n');if(value.length>180){representable=false;break;}candidate[k]=value;
  }
  // Missing variants inherit the default region rather than becoming blank.
  for(const [key,main] of [['firstHeader','header'],['firstFooter','footer'],['evenHeader','header'],['evenFooter','footer']] as const){
   if(!seen.has(key)){candidate[key]=candidate[main];const n=numbers.get(main);if(n&&(key.startsWith('first')?candidate.differentFirst:candidate.differentEven))numbers.set(key,n);}
  }
  const mains=[...numbers].filter(([key])=>key==='header'||key==='footer');
  if(mains.length>1||numbers.size&&!mains.length)representable=false;
  if(mains.length===1){
   const [key,n]=mains[0]!;candidate.numbers=true;candidate.numberPosition=key as 'header'|'footer';candidate.numberAlign=n.align;candidate.numberTotal=n.total;
   const firstKey=key==='header'?'firstHeader':'firstFooter',evenKey=key==='header'?'evenHeader':'evenFooter';
   candidate.numberFirst=!candidate.differentFirst||numbers.has(firstKey);
   const allowed:RegionKey[]=[key];if(candidate.differentEven)allowed.push(evenKey);if(candidate.differentFirst&&candidate.numberFirst)allowed.push(firstKey);
   if(allowed.some(k=>!numbers.has(k))||[...numbers].some(([k,v])=>!allowed.includes(k)||v.align!==n.align||v.total!==n.total))representable=false;
  }
  if(!representable)return unsupported('đầu/chân trang hoặc số trang riêng từng biến thể');
  running=candidate;
 }

 for(const pending of pendingImages)Object.assign(pending.node.attrs!,await storeImage!(pending.file));
 return {content:validateContent(content),geometry,running};
}
export async function importOdt(file:File):Promise<DocumentContent>{return (await importOdtDocument(file)).content;}

