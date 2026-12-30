import {loadImageBytes} from './asset-client';
import {assetReference} from '@converge/shared';
import {interchangeColumnWidths} from './interchange-table';
import {rasterDimensions} from './interchange-raster';
import {validateContent,safeFontFamily,isSafeLink,isSafeEmbeddedImage,readImageEdit,imageEditChanged,readImageLayout,pageDimensions,type DocumentContent,type PageLayout} from '@converge/shared';

/** Emit ASCII RTF with UTF-16 signed escapes, including surrogate pairs.
 * The fallback character is exactly one byte per code unit (\uc1). */
export function rtfText(text:string){
 let out='';
 for(let i=0;i<text.length;i++){
  const c=text.charCodeAt(i),ch=text[i]!;
  if(ch==='\\'||ch==='{'||ch==='}')out+='\\'+ch;
  else if(ch==='\t')out+='\\tab ';
  else if(ch==='\n'||ch==='\r')out+='\\line ';
  else if(c<32||c>126)out+='\\u'+(c>32767?c-65536:c)+'?';
  else out+=ch;
 }
 return out;
}
const twips=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?Math.round(n*15):undefined;
const mm=(n:number)=>Math.round(n*1440/25.4);
const rgb=(v:unknown)=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v)?v.toLowerCase():undefined;

type RtfRaster={bytes:Uint8Array;type:'png'|'jpeg'};
const key=(a:Record<string,unknown>)=>{const ref=assetReference(a);return ref?ref.assetDocumentId+'/'+ref.assetId:null;};
export async function exportRtfWithAssets(content:DocumentContent,layout:PageLayout,userId?:string):Promise<string>{
 const data=validateContent(content),images=new Map<string,RtfRaster>();let total=0;
 async function visit(n:DocumentContent){
  if(n.type==='embeddedImage'||n.type==='inlineImage'){
   const a=n.attrs??{},id=key(a);
   if(id&&!images.has(id)){
    const blob=await loadImageBytes(a,userId);
    if(!['image/png','image/jpeg'].includes(blob.type)||blob.size>900000)throw Error('RTF chỉ hỗ trợ PNG/JPEG tối đa 900 KB mỗi ảnh.');
    total+=blob.size;if(total>900000)throw Error('Tổng ảnh RTF vượt 900 KB.');
    const bytes=new Uint8Array(await blob.arrayBuffer()),type=blob.type==='image/png'?'png':'jpeg';
    const dim=rasterDimensions(bytes,type),bitmap=await createImageBitmap(blob);
    try{if(bitmap.width!==dim.width||bitmap.height!==dim.height)throw Error('Kích thước ảnh không hợp lệ.');}finally{bitmap.close();}
    images.set(id,{bytes,type});
   }
  }
  for(const c of n.content??[])await visit(c);
 }
 await visit(data);return exportRtf(data,layout,images);
}
export function exportRtf(content:DocumentContent,layout:PageLayout,images=new Map<string,RtfRaster>()):string{
 const doc=validateContent(content);
 const fonts=['Arial'],colors:string[]=[];
 const lists:{id:number;ordered:boolean;start:number;depth:number}[]=[];
 const contentWidth=mm(pageDimensions(layout).width-layout.left-layout.right);
 const font=(name:unknown)=>{
  const valid=safeFontFamily(name);
  if(!valid||/[;{}\\]/.test(valid))throw new Error('RTF không hỗ trợ tên font này.');
  if(!fonts.includes(valid))fonts.push(valid);
  return fonts.indexOf(valid);
 };
 const color=(value:unknown)=>{
  const valid=rgb(value);if(!valid)throw new Error('RTF không hỗ trợ giá trị màu này.');
  if(!colors.includes(valid))colors.push(valid);
  return colors.indexOf(valid)+1;
 };
 const cellAllowed=new Set(['rowspan','colspan','colwidth','cellBackground','cellVertical','cellPaddingTop','cellPaddingRight','cellPaddingBottom','cellPaddingLeft',...['Top','Right','Bottom','Left'].flatMap(side=>['Color','Width','Style'].map(k=>'border'+side+k))]);
 const unsupported=(kind:unknown):never=>{throw new Error('RTF hiện chưa bảo toàn '+String(kind)+'. Hãy dùng DOCX hoặc HTML.');};
 function picture(node:DocumentContent){
  const a=node.attrs??{},edit=readImageEdit(a),mode=readImageLayout(a);
  if(imageEditChanged(edit)||!['block','inline'].includes(mode.layout)||mode.caption)return unsupported('bố trí ảnh nâng cao');
  const ref=key(a),loaded=ref?images.get(ref):undefined;
  if(!loaded&&(!isSafeEmbeddedImage(a.src)||!/^data:image\/(png|jpeg);/.test(a.src)))return unsupported('ảnh ngoài hoặc ảnh chưa được tải');
  const src=typeof a.src==='string'?a.src:'';
  const type=loaded?.type??(src.startsWith('data:image/png;')?'png':'jpeg');
  const bytes=loaded?.bytes??Uint8Array.from(atob(src.split(',')[1]!),c=>c.charCodeAt(0));
  const {width:w,height:h}=rasterDimensions(bytes,type),goal=Math.round(contentWidth*Number(a.width??100)/100),goalH=edit.heightPx!==null?edit.heightPx*15:Math.round(goal*h/w);
  if(!w||!h||w*h>16000000||goalH<1||goalH>100000)return unsupported('kích thước ảnh');
  const hex=Array.from(bytes,c=>c.toString(16).padStart(2,'0')).join('');
  return '{\\pict\\'+(type==='png'?'pngblip':'jpegblip')+'\\picw'+w+'\\pich'+h+'\\picwgoal'+goal+'\\pichgoal'+goalH+'\n'+hex+'}';
 }
 function run(node:DocumentContent):string{
  if(node.type==='inlineImage')return picture(node);
  if(node.type==='hardBreak')return '\\line ';
  if(node.type==='documentTab')return '\\tab ';
  if(node.type!=='text')return unsupported(node.type);
  let flags='',link:string|undefined;
  for(const mark of node.marks??[]){
   const a=mark.attrs??{};
   switch(mark.type){
    case 'bold':flags+='\\b';break;
    case 'italic':flags+='\\i';break;
    case 'underline':flags+='\\ul';break;
    case 'strike':flags+='\\strike';break;
    case 'scriptPosition':flags+=a.position==='sub'?'\\sub':'\\super';break;
    case 'code':flags+='\\f'+font('Courier New');break;
    case 'highlight':flags+='\\highlight'+color(a.color??'#ffff00');break;
    case 'textStyle':
     for(const [key,value] of Object.entries(a)){
      if(value==null)continue;
      if(key==='fontFamily')flags+='\\f'+font(value);
      else if(key==='fontSize'&&typeof value==='string'){
       const size=parseFloat(value)*(value.endsWith('px')?0.75:1);
       if(!Number.isFinite(size)||size<1||size>400)return unsupported('cỡ chữ');
       flags+='\\fs'+Math.round(size*2);
      }else if(key==='color')flags+='\\cf'+color(value);
      else if(key==='backgroundColor')flags+='\\highlight'+color(value);
      else return unsupported(key);
     }break;
    case 'link':
     if(!isSafeLink(a.href)||typeof a.href!=='string'||/["\\{}\r\n]/.test(a.href))return unsupported('liên kết');
     link=a.href;break;
    default:return unsupported(mark.type);
   }
  }
  const text='{'+(flags?flags+' ':'')+rtfText(node.text??'')+'}';
  return link?'{\\field{\\*\\fldinst HYPERLINK "'+rtfText(link)+'"}{\\fldrslt '+text+'}}':text;
 }
 function block(node:DocumentContent,context:{table?:boolean;list?:number;depth?:number}={}):string{
  if(node.type==='embeddedImage'){
   if(context.table||context.list)return unsupported('ảnh khối trong bảng/danh sách');
   const align=node.attrs?.alignment==='left'?'\\ql':node.attrs?.alignment==='right'?'\\qr':'\\qc';
   return '\\pard\\plain'+align+' '+picture(node)+'\\par\n';
  }
  if(node.type==='orderedList'||node.type==='bulletList'){
   const depth=context.depth??0;
   if(context.table||depth>8)return unsupported('danh sách quá sâu hoặc trong bảng');
   const a=node.attrs??{},ordered=node.type==='orderedList',id=lists.length+1,start=Number(a.start??1);
   if(id>500||a.numberingMode||a.bulletGlyph||a.listStyle&&a.listStyle!==(ordered?'decimal':'disc'))return unsupported('kiểu danh sách nâng cao');
   lists.push({id,ordered,start,depth});
   return (node.content??[]).map(li=>{
    if(li.type!=='listItem'||li.content?.[0]?.type!=='paragraph'||li.content.slice(1).some(c=>!['orderedList','bulletList'].includes(c.type??'')))return unsupported('mục nhiều đoạn hoặc nội dung lồng khác');
    return block(li.content[0],{list:id,depth})+li.content.slice(1).map(c=>block(c,{depth:depth+1})).join('');
   }).join('');
  }
  if(node.type==='table'){
   if(context.table||context.list)return unsupported('bảng lồng');
   const rows=node.content??[],cols=(rows[0]?.content??[]).reduce((n,c)=>n+Number(c.attrs?.colspan??1),0);
   if(!cols||cols>100||rows.length>500)return unsupported('kích thước bảng');
   const grid=Array.from({length:rows.length},()=>Array<{c:DocumentContent;dx:number;dy:number;w:number;h:number}|undefined>(cols));
   for(let y=0;y<rows.length;y++){
    const r=rows[y]!;let x=0;
    if(r.type!=='tableRow')return unsupported('hàng bảng');
    for(const c of r.content??[]){
     while(x<cols&&grid[y]![x])x++;
     const attrs=c.attrs??{},w=Number(attrs.colspan??1),h=Number(attrs.rowspan??1);
     if(!['tableCell','tableHeader'].includes(c.type??'')||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||x+w>cols||y+h>rows.length||Object.entries(attrs).some(([k,v])=>v!=null&&!cellAllowed.has(k)))return unsupported('ô gộp hoặc định dạng ô nâng cao');
     if(!c.content?.length||c.content.some(n=>n.type!=='paragraph'))return unsupported('nội dung ô nâng cao');
     for(let dy=0;dy<h;dy++)for(let dx=0;dx<w;dx++){
      if(grid[y+dy]![x+dx])return unsupported('ô gộp chồng nhau');
      grid[y+dy]![x+dx]={c,dx,dy,w,h};
     }x+=w;
    }if(grid[y]!.includes(undefined))return unsupported('bảng không đều');
   }
   const widths=interchangeColumnWidths(rows,cols,contentWidth/15);
   const edges=widths.map((_,i)=>Math.round(widths.slice(0,i+1).reduce((a,b)=>a+b,0)*15));
   const nativeRows=grid.map(row=>{
    const header=row.every(slot=>slot?.c.type==='tableHeader');
    if(!header&&row.some(slot=>slot?.c.type==='tableHeader'))return unsupported('hàng tiêu đề hỗn hợp');
    // Horizontal spans are represented by the actual cell boundary, not
    // clmgf/clmrg placeholders (Word can misread rectangular 2D merges).
    const actual=row.map((slot,i)=>({slot:slot!,i})).filter(({slot})=>slot.dx===0);
    const props=actual.map(({slot,i})=>{
     const {w,h,dy}=slot;
     const a=slot.c.attrs??{};let formatting='';
     if(a.cellBackground)formatting+='\\clcbpat'+color(a.cellBackground);
     if(a.cellVertical)formatting+=({top:'\\clvertalt',middle:'\\clvertalc',bottom:'\\clvertalb'} as Record<string,string>)[String(a.cellVertical)];
     for(const [side,short] of [['Top','t'],['Right','r'],['Bottom','b'],['Left','l']] as const){
      // Word RTF uses clpadl for top and clpadt for left (verified by native reader).
      const pad=a['cellPadding'+side],padSide=short==='t'?'l':short==='l'?'t':short;if(typeof pad==='number')formatting+='\\clpad'+padSide+Math.round(pad*15)+'\\clpadf'+padSide+'3';
      const width=a['border'+side+'Width'],style=a['border'+side+'Style'],col=a['border'+side+'Color'];
      if(width!=null||style!=null||col!=null){
       if(width==null||style==null||col==null)return unsupported('viền ô thiếu thuộc tính');
       const code=({solid:'brdrs',dashed:'brdrdash',dotted:'brdrdot',double:'brdrdb',none:'brdrnil'} as Record<string,string>)[String(style)];
       if(!code)return unsupported('viền ô');
       formatting+='\\clbrdr'+short+'\\'+code+(style==='none'?'':'\\brdrw'+Math.round(Number(width)*15)+'\\brdrcf'+color(col));
      }
     }
     return (h>1?(dy?'\\clvmrg':'\\clvmgf'):'')+formatting+'\\cellx'+edges[i+w-1]!;
    }).join('');
    return '\\trowd\\trgaph108\\trleft0'+(header?'\\trhdr':'')+props+'\n'+actual.map(({slot})=>{
     if(slot.dy)return '\\pard\\plain\\intbl \\cell\n';
     const c=slot!.c;return c.content!.map((n,i)=>{const para=block(n,{table:true});return i===c.content!.length-1?para.replace(/\\par\n$/,'\\cell\n'):para;}).join('');
    }).join('')+'\\row\n';
   });
   return nativeRows.join('')+'\\pard\\plain\n';
  }
  if(node.type==='pageBreak')return '\\page\n';
  if(node.type!=='paragraph'&&node.type!=='heading')return unsupported(node.type);
  const a=node.attrs??{};
  const allowed=new Set(['level','paragraphKind','textAlign','paragraphLineHeight','spaceBefore','spaceAfter','indentLeft','indentRight','indentFirst','pageBreakBefore','keepWithNext','keepLinesTogether','widowControl']);
  for(const [key,value] of Object.entries(a))if(value!=null&&!allowed.has(key))return unsupported(key);
  let flags='\\pard\\plain\\f0\\fs22'+(context.table?'\\intbl':'')+(context.list?'\\ls'+context.list+'\\ilvl'+(context.depth??0):'');
  const level=node.type==='heading'?Number(a.level??1):0;
  if(level)flags+='\\outlinelevel'+(level-1)+'\\b\\fs'+[36,32,28,26,24,22][level-1];
  else if(a.paragraphKind==='title')flags+='\\fs52';
  else if(a.paragraphKind==='subtitle')flags+='\\fs30';
  flags+=a.textAlign==='center'?'\\qc':a.textAlign==='right'?'\\qr':a.textAlign==='justify'?'\\qj':'\\ql';
  for(const [key,control] of [['spaceBefore','sb'],['spaceAfter','sa'],['indentLeft','li'],['indentRight','ri'],['indentFirst','fi']] as const){
   const n=twips(a[key]);if(n!==undefined)flags+='\\'+control+n;
  }
  if(typeof a.paragraphLineHeight==='number')flags+='\\sl'+Math.round(a.paragraphLineHeight*240)+'\\slmult1';
  if(a.pageBreakBefore)flags+='\\pagebb';
  if(a.keepWithNext)flags+='\\keepn';
  if(a.keepLinesTogether)flags+='\\keep';
  if(a.widowControl===false)flags+='\\nowidctlpar';else if(a.widowControl===true)flags+='\\widctlpar';
  return flags+' '+(node.content??[]).map(run).join('')+'\\par\n';
 }
 // Build body before tables so all referenced fonts/colors are registered.
 const body=(doc.content??[]).map(n=>block(n)).join('');
 const paper=pageDimensions(layout);
 const geometry='\\paperw'+mm(paper.width)+'\\paperh'+mm(paper.height)+(layout.landscape?'\\landscape':'')+'\\margl'+mm(layout.left)+'\\margr'+mm(layout.right)+'\\margt'+mm(layout.top)+'\\margb'+mm(layout.bottom);
 if(layout.headerDesign||layout.footerDesign||layout.firstHeaderDesign||layout.firstFooterDesign||layout.evenHeaderDesign||layout.evenFooterDesign||layout.paragraphStyles)unsupported('đầu/chân trang giàu định dạng hoặc style tùy chỉnh');
 const first=layout.differentFirst||layout.numbers&&!layout.numberFirst;
 const runningFlags=(layout.differentEven?'\\facingp':'')+(layout.numberStart!==1?'\\pgnstart'+layout.numberStart:'')+'\\sectd'+(first?'\\titlepg':'')+(layout.numberStart!==1?'\\pgnrestart\\pgnstarts'+layout.numberStart:'');
 const running=(['header','footer'] as const).flatMap(k=>{
  const render=(name:string,value:string,numbered:boolean)=>{
   const text=value?'\\pard\\plain\\ql '+rtfText(value)+'\\par\n':'';
   const num=numbered?'\\pard\\plain\\q'+(layout.numberAlign==='left'?'l':layout.numberAlign==='right'?'r':'c')+' {\\field{\\*\\fldinst PAGE}{\\fldrslt '+layout.numberStart+'}}'+(layout.numberTotal?' / {\\field{\\*\\fldinst NUMPAGES}{\\fldrslt 1}}':'')+'\\par\n':'';
   return '{\\'+name+(text||num?text+num:'\\pard\\plain\\par')+'}';
  };
  const numbered=layout.numbers&&layout.numberPosition===k;
  const variants:string[]=[];
  if(layout[k]||numbered||layout.differentEven||first)variants.push(render(k+(layout.differentEven?'r':''),layout[k],numbered));
  if(layout.differentEven)variants.push(render(k+'l',k==='header'?layout.evenHeader:layout.evenFooter,numbered));
  if(first)variants.push(render(k+'f',layout.differentFirst?(k==='header'?layout.firstHeader:layout.firstFooter):layout[k],numbered&&layout.numberFirst));
  return variants;
 }).join('');

 const fontTable='{\\fonttbl'+fonts.map((name,i)=>'{\\f'+i+'\\fnil\\fcharset0 '+rtfText(name)+';}').join('')+'}';
 const listTable=lists.length?'{\\*\\listtable'+lists.map(l=>'{\\list\\listtemplateid'+l.id+(l.depth===0?'\\listsimple1':'\\listhybrid')+Array.from({length:l.depth===0?1:9},(_,i)=>'{\\listlevel\\levelnfc'+(l.ordered?0:23)+'\\leveljc0\\levelfollow0\\levelstartat'+l.start+(l.ordered?"{\\leveltext\\'02\\'"+i.toString(16).padStart(2,'0')+".;}{\\levelnumbers\\'01;}":"{\\leveltext\\'01\\u8226 ?;}{\\levelnumbers;}")+'\\fi-360\\li'+720*(i+1)+'}').join('')+'\\listid'+l.id+'}').join('')+'}{\\*\\listoverridetable'+lists.map(l=>'{\\listoverride\\listid'+l.id+'\\listoverridecount0\\ls'+l.id+'}').join('')+'}':'';
 const colorTable='{\\colortbl;'+colors.map(c=>'\\red'+parseInt(c.slice(1,3),16)+'\\green'+parseInt(c.slice(3,5),16)+'\\blue'+parseInt(c.slice(5,7),16)+';').join('')+'}';
 const output='{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1'+fontTable+colorTable+listTable+geometry+'\\headery'+mm(layout.headerDistance)+'\\footery'+mm(layout.footerDistance)+runningFlags+running+'\n'+body+'}';
 if(output.length>2_000_000)throw Error('RTF vượt giới hạn 2 MB.');return output;
}
