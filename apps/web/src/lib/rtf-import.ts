import type {ImageSource} from './asset-client';
import {rasterDimensions} from './interchange-raster';
import {validateContent,isSafeLink,isSafeEmbeddedImage,safeFontFamily,isValidPageGeometry,type PageGeometry,type PageLayout,type DocumentContent} from '@converge/shared';

// Bounded RTF reader for ordinary rich-text paragraphs. Never execute fields,
// load external resources or silently discard an unsupported document object.
type Token={kind:'open'|'close'|'text'|'word'|'hex'|'symbol';value:string;n?:number};
function tokenize(input:string):Token[]{
 if(input.length>2_000_000||!/^\s*\{\\rtf1(?:\\|[ \r\n])/.test(input))throw new Error('RTF không hợp lệ hoặc vượt 2 MB.');
 const tokens:Token[]=[];let i=0,depth=0;
 while(i<input.length){
  if(tokens.length>=200000)throw new Error('RTF quá phức tạp.');
  const c=input[i++]!;
  if(c==='{'){if(++depth>64)throw new Error('RTF lồng quá sâu.');tokens.push({kind:'open',value:c});}
  else if(c==='}'){if(--depth<0)throw new Error('RTF thừa dấu đóng.');tokens.push({kind:'close',value:c});}
  else if(c==='\\'){
   const tail=input.slice(i,i+96);
   const m=tail.match(/^([a-zA-Z]+)(-?\d+)? ?/);
   if(m){i+=m[0].length;const n=m[2]===undefined?undefined:Number(m[2]);if(n!==undefined&&(!Number.isSafeInteger(n)||Math.abs(n)>2147483647))throw new Error('RTF tham số không hợp lệ.');if(m[1]==='bin')throw new Error('RTF không hỗ trợ dữ liệu nhị phân.');tokens.push({kind:'word',value:m[1]!,n});}
   else if(input[i]==="'"){const h=input.slice(i+1,i+3);if(!/^[a-f0-9]{2}$/i.test(h))throw new Error('RTF hex không hợp lệ.');i+=3;tokens.push({kind:'hex',value:h});}
   else {if(i>=input.length)throw new Error('RTF thiếu ký tự escape.');tokens.push({kind:'symbol',value:input[i++]!});}
  }else if(c!=='\r'&&c!=='\n'){
   const start=i-1;while(i<input.length&&!/[{}\\\r\n]/.test(input[i]!))i++;
   tokens.push({kind:'text',value:input.slice(start,i)});
  }
 }
 if(depth!==0)throw new Error('RTF thiếu dấu đóng.');
 return tokens;
}
type Group={items:(Token|Group)[]};
const isGroup=(x:Token|Group):x is Group=>'items' in x;
function tree(tokens:Token[]):Group{
 const root:Group={items:[]};const stack=[root];
 for(const t of tokens){if(t.kind==='open'){const g={items:[]} as Group;stack.at(-1)!.items.push(g);stack.push(g);}else if(t.kind==='close')stack.pop();else stack.at(-1)!.items.push(t);}
 const groups=root.items.filter(isGroup);if(groups.length!==1||root.items.some(t=>!isGroup(t)&&(t.kind!=='text'||t.value.trim())))throw new Error('RTF có nội dung ngoài tài liệu.');return groups[0]!;
}
function destination(g:Group){const a=g.items[0],b=g.items[1];if(a&&!isGroup(a)&&a.kind==='symbol'&&a.value==='*')return b&&!isGroup(b)&&b.kind==='word'?b.value:'*';return a&&!isGroup(a)&&a.kind==='word'?a.value:'';}
type State={uc:number;cp:number;font:number;size:number;color:number;highlight:number;bold:boolean;italic:boolean;underline:boolean;strike:boolean;script?:'super'|'sub';para:Record<string,unknown>;link?:string;ls?:number;level?:number;inTable?:boolean};
const bad=(what:string):never=>{throw new Error('RTF chưa hỗ trợ '+what+'. Hãy dùng DOCX.');};
const decoderCache=new Map<number,TextDecoder>();
function decodeHex(h:string,cp:number){let d=decoderCache.get(cp);if(!d){if(![1250,1251,1252,1253,1254,1255,1256,1257,1258,874].includes(cp))return bad('mã trang '+cp);d=new TextDecoder('windows-'+cp);decoderCache.set(cp,d);}return d.decode(Uint8Array.of(parseInt(h,16)));}
/** Keep source bytes intact until the parser sees ansicpg/uc.
 * TextDecoder('windows-1252') on the whole stream corrupts other encodings. */
export function decodeRtfBytes(bytes:Uint8Array):string{
 if(!bytes.length||bytes.length>2_000_000)throw Error('RTF vượt giới hạn 2 MB.');
 let out='';
 for(const byte of bytes)out+=byte<128?String.fromCharCode(byte):"\\'"+byte.toString(16).padStart(2,'0');
 if(out.length>2_000_000)throw Error('RTF vượt giới hạn phân tích.');
 return out;
}
type PendingRtfImage={node:DocumentContent;file:File};
export function importRtfDocument(input:string,pending?:PendingRtfImage[]):{content:DocumentContent;geometry?:PageGeometry;running?:Partial<PageLayout>}{
 const root=tree(tokenize(input)),fonts=new Map<number,string>(),fontCodepages=new Map<number,number>(),colors:(string|undefined)[]=[];
 let defaultFont=0,initialCp=1252;
 for(const item of root.items)if(!isGroup(item)&&item.kind==='word'){if(item.value==='deff')defaultFont=item.n??0;if(item.value==='ansicpg')initialCp=item.n??1252;}
 const plain=(g:Group,cp=initialCp)=>{
  let out='',skip=0,uc=1;
  function walk(x:Group){for(const t of x.items){if(isGroup(t)){const first=t.items[0];if(!first||isGroup(first)||first.kind!=='symbol'||first.value!=='*')walk(t);continue;}if(t.kind==='word'){if(t.value==='uc')uc=Math.max(0,Math.min(16,t.n??1));if(t.value==='u'){out+=String.fromCharCode((t.n??0)&65535);skip=uc;}}else if(t.kind==='text'||t.kind==='hex'||t.kind==='symbol'&&['\\','{','}'].includes(t.value)){let v=t.kind==='hex'?decodeHex(t.value,cp):t.value;if(skip){const n=Math.min(skip,v.length);v=v.slice(n);skip-=n;}out+=v;}}}
  walk(g);return out;
 };
 for(const g of root.items.filter(isGroup)){
  const dest=destination(g);
  if(dest==='fonttbl')for(const f of g.items.filter(isGroup)){
   const get=(k:string)=>(f.items.find(x=>!isGroup(x)&&x.kind==='word'&&x.value===k) as Token|undefined)?.n;
   const n=get('f'),charset=get('fcharset'),explicit=get('cpg');
   const cp=explicit??({0:initialCp,161:1253,162:1254,163:1258,177:1255,178:1256,186:1257,204:1251,222:874,238:1250} as Record<number,number>)[charset??0];
   let value=plain(f,cp??initialCp).split(';')[0]?.trim();
   // Word writes regional aliases for the same installed font.
   if(charset&&cp&&value)value=value.replace(/ (?:CE|Cyr|Greek|Tur|Baltic|Vietnamese|Hebrew|Arabic|Thai)$/i,'');
   const font=safeFontFamily(value);
   if(n!==undefined&&font){fonts.set(n,font);if(cp!==undefined)fontCodepages.set(n,cp);}
  }
  if(dest==='colortbl'){let r=0,gc=0,b=0,seen=false;for(const t of g.items){if(isGroup(t))continue;if(t.kind==='word'&&['red','green','blue'].includes(t.value)){const n=t.n??0;if(n<0||n>255)throw new Error('RTF màu không hợp lệ.');seen=true;if(t.value==='red')r=n;if(t.value==='green')gc=n;if(t.value==='blue')b=n;}if(t.kind==='text')for(const c of t.value)if(c===';'){colors.push(seen?'#'+[r,gc,b].map(v=>v.toString(16).padStart(2,'0')).join(''):undefined);r=gc=b=0;seen=false;}}}
 }
 const listDefs=new Map<number,{ordered:boolean;start:number}[]>(),listIds=new Map<number,number>();
 const control=(g:Group,name:string)=>g.items.find((t):t is Token=>!isGroup(t)&&t.kind==='word'&&t.value===name)?.n;
 for(const g of root.items.filter(isGroup)){
  if(destination(g)==='listtable')for(const item of g.items.filter(isGroup)){
   if(destination(item)!=='list')continue;
   const id=control(item,'listid'),levels=item.items.filter(isGroup).filter(x=>destination(x)==='listlevel');
   if(id===undefined||!levels.length||levels.length>9)continue;
   const defs=levels.map(l=>({nfc:control(l,'levelnfc'),start:control(l,'levelstartat')??1}));
   if(defs.every(d=>(d.nfc===0||d.nfc===23)&&Number.isInteger(d.start)&&d.start>0&&d.start<=99999))listDefs.set(id,defs.map(d=>({ordered:d.nfc===0,start:d.start})));
  }
  if(destination(g)==='listoverridetable')for(const item of g.items.filter(isGroup)){
   if(destination(item)!=='listoverride'||(control(item,'listoverridecount')??0)!==0)continue;
   const ls=control(item,'ls'),id=control(item,'listid');if(ls!==undefined&&id!==undefined)listIds.set(ls,id);
  }
 }
 const rootRegions=new Set<Group>(),layout:Partial<PageLayout>={header:'',footer:'',numbers:false,numberTotal:false,numberFirst:true,numberStart:1,differentFirst:false,differentEven:false,firstHeader:'',firstFooter:'',evenHeader:'',evenFooter:'',headerDesign:'',footerDesign:'',firstHeaderDesign:'',firstFooterDesign:'',evenHeaderDesign:'',evenFooterDesign:''};
 const enabled=(name:string)=>root.items.some(t=>!isGroup(t)&&t.kind==='word'&&t.value===name&&t.n!==0);
 layout.differentFirst=enabled('titlepg');layout.differentEven=enabled('facingp');
 const start=control(root,'pgnstarts')??control(root,'pgnstart')??1;
 if(!Number.isInteger(start)||start<0||start>999999)return bad('số trang bắt đầu');layout.numberStart=start;
 type RegionKey='header'|'footer'|'firstHeader'|'firstFooter'|'evenHeader'|'evenFooter';
 const mapping:Record<string,RegionKey>={header:'header',headerr:'header',headerl:'evenHeader',headerf:'firstHeader',footer:'footer',footerr:'footer',footerl:'evenFooter',footerf:'firstFooter'};
 const seenRegions=new Set<RegionKey>();
 const pageFields=new Map<RegionKey,{align:'left'|'center'|'right';total:boolean}>();
 for(const g of root.items.filter(isGroup)){
  const name=destination(g),key=mapping[name];if(!key)continue;
  if(seenRegions.has(key)||key.startsWith('first')&&!layout.differentFirst||key.startsWith('even')&&!layout.differentEven)return bad('biến thể đầu/chân trang không hợp lệ');
  seenRegions.add(key);rootRegions.add(g);let regionText='',line='',fieldKinds:string[]=[],align:'left'|'center'|'right'='left',uc=1,skip=0;
  const append=(v:string)=>{if(skip){const n=Math.min(skip,v.length);v=v.slice(n);skip-=n;}line+=v;};
  function flush(){
   if(fieldKinds.length){
    if(pageFields.has(key)||fieldKinds.join(',')!=='PAGE'&&fieldKinds.join(',')!=='PAGE,NUMPAGES'||line.trim()!==(fieldKinds.length===2?'/':''))return bad('trường số trang nâng cao');
    pageFields.set(key,{align,total:fieldKinds.length===2});
   }else if(line)regionText+=(regionText?'\n':'')+line;
   line='';fieldKinds=[];
  }
  const harmless=new Set('ltrpar ltrch rtlch fcs af afs ab ai alang lang langfe langnp langfenp b i f fs cf cs s qj fi li ri rin lin sb sa sl slmult widctlpar wrapdefault aspalpha aspnum faauto adjustright itap pararsid insrsid charrsid kerning cgrid tqc tqr tx'.split(' '));
  function visitRegion(items:(Token|Group)[]){
   for(const t of items){
    if(isGroup(t)){
     if(destination(t)==='field'){
      const instruction=t.items.filter(isGroup).find(x=>destination(x)==='fldinst'),result=t.items.filter(isGroup).find(x=>destination(x)==='fldrslt');
      const kind=instruction&&plain(instruction).trim().toUpperCase();
      if(!result||!kind||!['PAGE','NUMPAGES'].includes(kind))return bad('field đầu/chân trang không an toàn');
      fieldKinds.push(kind);continue;
     }
     const first=t.items[0];if(first&&!isGroup(first)&&first.kind==='symbol'&&first.value==='*')return bad('định dạng đầu/chân trang '+destination(t));
     visitRegion(t.items);continue;
    }
    if(t.kind==='word'){
     switch(t.value){
      case 'pard':case 'plain':break;
      case 'ql':align='left';break;case 'qc':align='center';break;case 'qr':align='right';break;
      case 'par':flush();break;
      case 'line':append('\n');break;case 'tab':append('\t');break;
      case 'uc':uc=t.n??1;if(uc<0||uc>16)return bad('uc');break;
      case 'u':if(t.n===undefined||t.n< -32768||t.n>65535)return bad('Unicode');skip=0;append(String.fromCharCode(t.n&65535));skip=uc;break;
      default:if(!harmless.has(t.value))return bad('định dạng đầu/chân trang '+t.value);
     }
    }else if(t.kind==='text')append(t.value);
    else if(t.kind==='hex')append(decodeHex(t.value,initialCp));
    else if(t.kind==='symbol'&&['\\','{','}'].includes(t.value))append(t.value);
    else return bad('escape đầu/chân trang');
   }
  }
  visitRegion(g.items.slice(1));flush();if(regionText.length>180)return bad('đầu/chân trang quá dài');layout[key]=regionText;
 }
 const mainFields=[...pageFields].filter(([key])=>key==='header'||key==='footer');
 if(mainFields.length>1||pageFields.size&&!mainFields.length)return bad('vị trí số trang không thống nhất');
 if(mainFields.length){
  const [key,number]=mainFields[0]!;layout.numbers=true;layout.numberPosition=key as 'header'|'footer';layout.numberAlign=number.align;layout.numberTotal=number.total;
  const variants:RegionKey[]=[key];if(layout.differentEven)variants.push(key==='header'?'evenHeader':'evenFooter');
  const firstKey=key==='header'?'firstHeader':'firstFooter';layout.numberFirst=!layout.differentFirst||pageFields.has(firstKey);
  if(layout.differentFirst&&layout.numberFirst)variants.push(firstKey);
  if(variants.some(k=>!pageFields.has(k))||[...pageFields].some(([k,n])=>!variants.includes(k)||n.align!==number.align||n.total!==number.total))return bad('số trang riêng từng biến thể chưa hỗ trợ');
 }
 const mm=(name:string)=>{const n=control(root,name);return n===undefined?NaN:Math.round(n*25.4/1440*100)/100;};
 const width=mm('paperw'),height=mm('paperh'),g:PageGeometry={size:'Custom',customWidth:Math.min(width,height),customHeight:Math.max(width,height),landscape:width>height,top:mm('margt'),bottom:mm('margb'),left:mm('margl'),right:mm('margr')};
 const geometry=isValidPageGeometry(g)?g:undefined;
 for(const [name,key] of [['headery','headerDistance'],['footery','footerDistance']] as const){const value=mm(name);if(Number.isFinite(value)&&value>=0&&value<=41)layout[key]=value;}
 const defaultChp=root.items.filter(isGroup).find(g=>destination(g)==='defchp');
 const defaultPap=root.items.filter(isGroup).find(g=>destination(g)==='defpap');
 const defaults:Record<string,unknown>={};
 if(defaultPap)for(const t of defaultPap.items){
  if(isGroup(t)||t.kind!=='word')continue;
  const n=t.n??1;
  if(['ql','qr','qc','qj'].includes(t.value))defaults.textAlign=({ql:'left',qr:'right',qc:'center',qj:'justify'} as Record<string,string>)[t.value];
  else if(['sb','sa','li','ri','fi'].includes(t.value))defaults[({sb:'spaceBefore',sa:'spaceAfter',li:'indentLeft',ri:'indentRight',fi:'indentFirst'} as Record<string,string>)[t.value]!]=Math.round(n/15*100)/100;
  else if(t.value==='sl'&&n>0)defaults.paragraphLineHeight=Math.round(n/240*100)/100;
  else if(t.value==='widctlpar'||t.value==='nowidctlpar')defaults.widowControl=t.value==='widctlpar'&&n!==0;
 }
 const defaultOn=(name:string)=>!!defaultChp?.items.some(t=>!isGroup(t)&&t.kind==='word'&&t.value===name&&t.n!==0);
 const fresh=():State=>({uc:1,cp:fontCodepages.get(defaultFont)??initialCp,font:defaultFont,size:defaultChp?control(defaultChp,'fs')??22:22,color:defaultChp?control(defaultChp,'cf')??0:0,highlight:0,bold:defaultOn('b'),italic:defaultOn('i'),underline:defaultOn('ul'),strike:defaultOn('strike'),para:{...defaults}});
 const blocks:DocumentContent[]=[];let runs:DocumentContent[]=[],skip=0,chars=0,ended=false;
 function append(value:string,s:State){
  if(skip){const n=Math.min(skip,value.length);value=value.slice(n);skip-=n;}if(!value)return;
  chars+=value.length;if(chars>1_000_000)throw new Error('RTF quá dài.');
  const marks:NonNullable<DocumentContent['marks']>=[];
  if(s.bold)marks.push({type:'bold'});if(s.italic)marks.push({type:'italic'});if(s.underline)marks.push({type:'underline'});if(s.strike)marks.push({type:'strike'});if(s.script)marks.push({type:'scriptPosition',attrs:{position:s.script}});
  const a:Record<string,string>={fontSize:s.size/2+'pt'};const f=fonts.get(s.font);if(f)a.fontFamily=f;
  if(s.color){if(!colors[s.color])return bad('màu chưa khai báo');a.color=colors[s.color]!;}
  marks.push({type:'textStyle',attrs:a});
  if(s.highlight){if(!colors[s.highlight])return bad('highlight chưa khai báo');marks.push({type:'highlight',attrs:{color:colors[s.highlight]}});}
  if(s.link)marks.push({type:'link',attrs:{href:s.link}});
  const last=runs.at(-1);if(last?.type==='text'&&JSON.stringify(last.marks)===JSON.stringify(marks))last.text=(last.text??'')+value;else runs.push({type:'text',text:value,marks});
  ended=false;
 }
 let table:DocumentContent|undefined,rowCells:DocumentContent[]|undefined,cellBlocks:DocumentContent[]=[],cellEnds:number[]=[],header=false;
 type MergeFlags={h?:'first'|'next';v?:'first'|'next'};
 let flags:MergeFlags={},cellFlags:MergeFlags[]=[],tableFlags:MergeFlags[][]=[],tableEnds:number[][]=[];
 let cellAppearance:Record<string,unknown>={},cellAppearances:Record<string,unknown>[]=[],borderSide:string|undefined;
 const sides:Record<string,string>={t:'Top',r:'Right',b:'Bottom',l:'Left'};
 let activeLists:{id:number;node:DocumentContent}[]=[];
 function endTable(){
  if(rowCells)return bad('hàng bảng chưa đóng');if(!table)return;
  const rows=table.content!,edges=[...new Set(tableEnds.flat())].sort((a,b)=>a-b),cols=edges.length;
  if(!cols||cols>100||tableEnds.some(ends=>ends.at(-1)!==edges.at(-1)))return bad('biên bảng không đều');
  for(let y=0;y<rows.length;y++){
   const source=rows[y]!.content!,oldFlags=tableFlags[y]!,expanded:DocumentContent[]=[],newFlags:MergeFlags[]=[];let x=0;
   for(let i=0;i<source.length;i++){
    const end=edges.indexOf(tableEnds[y]![i]!)+1,w=end-x,f=oldFlags[i]!;
    if(w<1||w>1&&f.h)return bad('biên ô gộp không hợp lệ');
    for(let dx=0;dx<w;dx++){expanded.push(dx===0?source[i]!:{type:source[i]!.type,content:[{type:'paragraph'}]});newFlags.push({...f,...(w>1?{h:dx?'next' as const:'first' as const}:{})});}
    x=end;
   }
   if(x!==cols)return bad('biên hàng không đều');rows[y]!.content=expanded;tableFlags[y]=newFlags;
  }
  const covered=new Set<string>(),key=(y:number,x:number)=>y+':'+x;
  const empty=(c:DocumentContent)=>c.content?.every(p=>p.type==='paragraph'&&!p.content?.length);
  for(let y=0;y<rows.length;y++){
   const cells:DocumentContent[]=[];
   for(let x=0;x<cols;x++){
    const c=rows[y]!.content![x]!,f=tableFlags[y]![x]!;
    if(covered.has(key(y,x))){if(!empty(c))return bad('ô gộp chứa nội dung riêng');continue;}
    if(f.h==='next'||f.v==='next')return bad('ô gộp thiếu ô đầu');
    let w=1,h=1;
    if(f.h==='first'){while(x+w<cols&&tableFlags[y]![x+w]!.h==='next')w++;if(w===1)return bad('ô gộp ngang không hợp lệ');}
    if(f.v==='first'){while(y+h<rows.length&&tableFlags[y+h]![x]!.v==='next')h++;if(h===1)return bad('ô gộp dọc không hợp lệ');}
    for(let dy=0;dy<h;dy++)for(let dx=0;dx<w;dx++){
     const flag=tableFlags[y+dy]![x+dx]!;
     if((w>1?(dx?'next':'first'):undefined)!==flag.h||(h>1?(dy?'next':'first'):undefined)!==flag.v)return bad('vùng ô gộp không đều');
     if(dx||dy){const k=key(y+dy,x+dx);if(covered.has(k))return bad('ô gộp chồng nhau');covered.add(k);}
    }
    const widths=edges.slice(x,x+w).map((edge,i)=>Math.round((edge-(edges[x+i-1]??0))/15));
    if(widths.some(v=>v<1||v>2000))return bad('độ rộng cột');
    c.attrs={...c.attrs,colspan:w,rowspan:h,colwidth:widths};cells.push(c);
   }
   rows[y]!.content=cells;
  }
  blocks.push(table);table=undefined;tableFlags=[];tableEnds=[];
 }
 function emit(n:DocumentContent,s:State){
  if(s.inTable||rowCells){if(!rowCells||!s.inTable)return bad('đoạn trong bảng không hợp lệ');cellBlocks.push(n);return;}
  endTable();
  if(s.ls!==undefined){
   const level=s.level??0,d=listDefs.get(listIds.get(s.ls)??-1)?.[level];if(!d||n.type!=='paragraph'||level>activeLists.length)return bad('kiểu danh sách hoặc cấp lồng');
   activeLists.length=Math.min(activeLists.length,level+1);
   if(!activeLists[level]||activeLists[level]!.id!==s.ls){
    const node:DocumentContent={type:d.ordered?'orderedList':'bulletList',...(d.ordered?{attrs:{start:d.start}}:{}),content:[]};
    const parent=level===0?blocks:activeLists[level-1]?.node.content?.at(-1)?.content;
    if(!parent)return bad('danh sách thiếu mục cha');parent.push(node);activeLists[level]={id:s.ls,node};
   }
   activeLists[level]!.node.content!.push({type:'listItem',content:[n]});return;
  }
  activeLists=[];blocks.push(n);
 }
 function flush(s:State,force=false){if(!runs.length&&!force)return;const attrs={...s.para};const level=attrs.level;if(runs.length===1&&runs[0]?.type==='inlineImage'&&!s.inTable&&s.ls===undefined){const image=runs[0];image.type='embeddedImage';Object.assign(image.attrs!,{imageLayout:'block',alignment:attrs.textAlign==='left'||attrs.textAlign==='right'?attrs.textAlign:'center'});emit(image,s);}else emit({type:level?'heading':'paragraph',attrs,content:runs},s);runs=[];ended=true;if(blocks.length>20000)throw new Error('RTF quá nhiều đoạn.');}
 const skipDest=new Set(['fonttbl','colortbl','stylesheet','info','generator','listtable','listoverridetable','rsidtbl','latentstyles','themedata','colorschememapping','xmlnstbl','filetbl']);
 const rootMetadata=new Set(['defchp','defpap','mmathPr','wgrffmtfilter','datastore','ftnsep','ftnsepc','aftnsep','aftnsepc','pnseclvl']);
 const docHints=new Set('noqfpromote adeflang adeff stshfdbch stshfloch stshfhich stshfbi themelang themelangfe themelangcs ltrsect ftnbj aenddoc trackmoves trackformatting donotembedsysfont relyonvml donotembedlingdata grfdocevents validatexml showplaceholdtext ignoremixedcontent saveinvalidxml showxmlerrors noxlattoyen expshrtn noultrlspc dntblnsbdb nospaceforul horzdoc dgmargin dghspace dgvspace dghorigin dgvorigin dghshow dgvshow jexpand pgbrdrhead pgbrdrfoot splytwnine ftnlytwnine htmautsp nolnhtadjtbl useltbaln alntblind lytcalctblwd lyttblrtgr lnbrkrule nobrkwrptbl snaptogridincell allowfieldendsel wrppunct asianbrkrule rsidroot newtblstyruls nogrowautofit usenormstyforlist noindnmbrts felnbrelev nocxsptable indrlsweleven noafcnsttbl afelev utinl hwelev spltpgpar notcvasp notbrkcnstfrctbl notvatxbx krnprsnet cachedcolbal nofeaturethrottle ilfomacatclnup linex endnhere sectlinegrid sectdefaultcl sectrsid sftnbj'.split(' '));
 const runHints=new Set('rtlch fcs ab ai af afs alang langnp langfenp kerning cgrid insrsid charrsid pararsid wrapdefault aspalpha aspnum faauto adjustright rin lin'.split(' '));
 const rejected=new Set(['object','objdata','shppict','nonshppict','shp','header','headerl','headerr','headerf','footer','footerl','footerr','footerf','footnote','annotation','atnauthor','atnid','nestcell','nestrow','sect','pntext','pn','revised','deleted','bkmkstart','bkmkend','fldinst','fldrslt']);
 function visit(g:Group,s:State,top=false){
  const dest=destination(g);
  if(rootRegions.has(g)||skipDest.has(dest)||rootMetadata.has(dest)&&root.items.includes(g))return;if(rejected.has(dest))return bad(dest);
  if(dest==='listtext'){if(!s.ls)return bad('nhãn danh sách không có định nghĩa');return;}
  if(dest==='pict'){
   if(g.items.some(isGroup))return bad('ảnh RTF có nhóm lồng');
   const allowed=new Set(['pict','pngblip','jpegblip','picw','pich','picwgoal','pichgoal']);
   if(g.items.some(t=>!isGroup(t)&&(t.kind==='word'&&!allowed.has(t.value)||!['word','text'].includes(t.kind))))return bad('định dạng ảnh RTF');
   const types=g.items.filter((t):t is Token=>!isGroup(t)&&t.kind==='word'&&['pngblip','jpegblip'].includes(t.value));
   if(types.length!==1)return bad('chỉ hỗ trợ PNG/JPEG');
   const type=types[0]!.value==='pngblip'?'png':'jpeg';
   const hex=g.items.filter((t):t is Token=>!isGroup(t)&&t.kind==='text').map(t=>t.value.replace(/\s/g,'')).join('');
   if(hex.length<24||hex.length>(pending?1800000:240000)||hex.length%2||!/^[0-9a-f]+$/i.test(hex))return bad('dữ liệu ảnh');
   const bytes=Uint8Array.from(hex.match(/../g)!,v=>parseInt(v,16));
   const {width:w,height:h}=rasterDimensions(bytes,type),goal=control(g,'picwgoal'),goalH=control(g,'pichgoal');
   if(!w||!h||w*h>12000000||!goal||goal<=0||!goalH||goalH<=0)return bad('kích thước ảnh');
   const get=(name:string,fallback:number)=>control(root,name)??fallback;
   const available=get('paperw',11906)-get('margl',1417)-get('margr',1417);
   if(available<=0)return bad('lề trang ảnh');
   const src='data:image/'+type+';base64,'+btoa(Array.from(bytes,c=>String.fromCharCode(c)).join(''));
   const external=!isSafeEmbeddedImage(src);if(external&&!pending)return bad('ảnh quá lớn');
   const width=Math.max(10,Math.min(100,Math.round(goal/available*100))),height=Math.round(goalH/15);
   const size=Math.abs(goalH-goal*h/w)>15?{imageSize:[false,height]}:{};
   if('imageSize' in size&&(height<10||height>2000))return bad('chiều cao ảnh');
   const node:DocumentContent={type:'inlineImage',attrs:{src:external?'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAF0lEQVR4nGOUSznBQApgIkn1qIYRpAEAEMMBYl3ka/IAAAAASUVORK5CYII=':src,width,imageLayout:'inline',imageMargin:0,...size}};
   if(external){
    if(pending!.length>=30)return bad('quá nhiều ảnh lớn');
    pending!.push({node,file:new File([bytes],'rtf-image-'+(pending!.length+1)+'.'+(type==='png'?'png':'jpg'),{type:'image/'+type})});
   }
   runs.push(node);ended=false;return;
  }
  if(dest==='field'){
   const instruction=g.items.filter(isGroup).find(x=>destination(x)==='fldinst'),result=g.items.filter(isGroup).find(x=>destination(x)==='fldrslt');
   const m=instruction&&plain(instruction,s.cp).trim().match(/^HYPERLINK\s+"([^"]+)"$/i);
   if(!m||!result||!isSafeLink(m[1])||m[1]!.startsWith('#'))return bad('field/liên kết không an toàn');
   visit({items:result.items.slice(1)},{...s,para:{...s.para},link:m[1]});return;
  }
  const first=g.items[0];if(first&&!isGroup(first)&&first.kind==='symbol'&&first.value==='*')return bad('destination '+dest);
  for(const t of g.items){
   if(isGroup(t)){visit(t,{...s,para:{...s.para}});continue;}
   if(t.kind==='text'){append(t.value,s);continue;}
   if(t.kind==='hex'){append(decodeHex(t.value,s.cp),s);continue;}
   if(t.kind==='symbol'){if(['\\','{','}'].includes(t.value))append(t.value,s);else if(t.value==='~')append('\u00a0',s);else if(t.value==='_')append('\u2011',s);else if(t.value==='-')append('\u00ad',s);else if(t.value!=='\r'&&t.value!=='\n')return bad('escape '+t.value);continue;}
   if(t.kind!=='word')continue;
   const k=t.value,n=t.n??1;
   if(rejected.has(k))return bad(k);
   if(top&&docHints.has(k)||runHints.has(k))continue;
   if(k==='gutter'||k==='itap'){if(n!==0)return bad(k);continue;}
   if(k==='s'&&n===0)continue;
   switch(k){
    case 'rtf':if(!top||n!==1)return bad('phiên bản');break;
    case 'facingp':case 'titlepg':case 'pgnstart':case 'pgnstarts':case 'pgnrestart':case 'ansi':case 'deff':case 'deflang':case 'deflangfe':case 'viewkind':case 'viewscale':case 'fet':case 'paperw':case 'paperh':case 'landscape':case 'margl':case 'margr':case 'margt':case 'margb':case 'headery':case 'footery':case 'sectd':case 'ltrpar':case 'ltrch':case 'loch':case 'hich':case 'dbch':case 'lang':case 'langfe':case 'widowctrl':case 'hyphauto':case 'formshade':case 'nouicompat':case 'slmult':break;
    case 'ansicpg':s.cp=n;break;
    case 'uc':if(n<0||n>16)return bad('uc');s.uc=n;break;
    case 'u':if(n< -32768||n>65535)return bad('Unicode');skip=0;append(String.fromCharCode(n&65535),s);skip=s.uc;break;
    case 'par':flush(s,true);break;
    case 'line':runs.push({type:'hardBreak'});ended=false;break;
    case 'tab':runs.push({type:'documentTab'});ended=false;break;
    case 'page':flush(s);endTable();activeLists=[];blocks.push({type:'pageBreak'});break;
    case 'pard':s.para={...defaults};s.ls=undefined;s.level=undefined;s.inTable=false;break;
    case 'ls':if(n<1)return bad('ID danh sách');s.ls=n;break;
    case 'ilvl':if(n<0||n>8)return bad('cấp danh sách');s.level=n;break;
    case 'trowd':
     if(rowCells||runs.length)return bad('bảng lồng hoặc thiếu ngắt đoạn');
     activeLists=[];rowCells=[];cellBlocks=[];cellEnds=[];cellFlags=[];flags={};cellAppearance={};cellAppearances=[];borderSide=undefined;header=false;break;
    case 'trgaph':case 'trleft':break;
    case 'trhdr':header=n!==0;break;
    case 'clmgf':case 'clmrg':if(!rowCells||flags.h)return bad('gộp ngang');flags.h=k==='clmgf'?'first':'next';break;
    case 'clvmgf':case 'clvmrg':if(!rowCells||flags.v)return bad('gộp dọc');flags.v=k==='clvmgf'?'first':'next';break;
    case 'clcbpat':if(!rowCells||!colors[n])return bad('màu ô');cellAppearance.cellBackground=colors[n];break;
    case 'clvertalt':case 'clvertalc':case 'clvertalb':if(!rowCells)return bad('căn ô');cellAppearance.cellVertical={clvertalt:'top',clvertalc:'middle',clvertalb:'bottom'}[k];break;
    case 'clpadt':case 'clpadr':case 'clpadb':case 'clpadl':
     if(!rowCells||n<0||n>1440)return bad('padding ô');cellAppearance['cellPadding'+sides[k.endsWith('t')?'l':k.endsWith('l')?'t':k.at(-1)!]]=Math.round(n/15*100)/100;break;
    case 'clpadft':case 'clpadfr':case 'clpadfb':case 'clpadfl':if(n!==3)return bad('đơn vị padding ô');break;
    case 'clbrdrt':case 'clbrdrr':case 'clbrdrb':case 'clbrdrl':if(!rowCells)return bad('viền ô');borderSide=sides[k.at(-1)!];break;
    case 'brdrs':case 'brdrdash':case 'brdrdot':case 'brdrdb':case 'brdrnil':
     if(!borderSide)return bad('viền ngoài ô');
     cellAppearance['border'+borderSide+'Style']={brdrs:'solid',brdrdash:'dashed',brdrdot:'dotted',brdrdb:'double',brdrnil:'none'}[k];
     if(k==='brdrnil'){cellAppearance['border'+borderSide+'Width']=0;cellAppearance['border'+borderSide+'Color']='#000000';}break;
    case 'brdrw':if(!borderSide||n<0||n>180)return bad('độ rộng viền');cellAppearance['border'+borderSide+'Width']=Math.round(n/15*100)/100;break;
    case 'brdrcf':if(!borderSide||!colors[n])return bad('màu viền');cellAppearance['border'+borderSide+'Color']=colors[n];break;
    case 'cellx':if(!rowCells||cellEnds.length>=100||n<=(cellEnds.at(-1)??0))return bad('biên ô');cellEnds.push(n);cellFlags.push(flags);flags={};cellAppearances.push(cellAppearance);cellAppearance={};borderSide=undefined;break;
    case 'intbl':if(!rowCells)return bad('đoạn ngoài bảng');s.inTable=true;break;
    case 'cell':
     if(!rowCells||!s.inTable||rowCells.length>=cellEnds.length)return bad('ô bảng');
     if(runs.length||!cellBlocks.length)flush(s,true);
     rowCells.push({type:header?'tableHeader':'tableCell',attrs:cellAppearances[rowCells.length],content:cellBlocks});cellBlocks=[];s.inTable=false;break;
    case 'row':
     if(!rowCells||!rowCells.length||rowCells.length!==cellEnds.length||cellBlocks.length||runs.length)return bad('hàng bảng');
     if(!table)table={type:'table',content:[]};
     if(table.content!.length>=500)return bad('bảng quá dài');
     table.content!.push({type:'tableRow',content:rowCells});tableFlags.push(cellFlags);tableEnds.push(cellEnds);rowCells=undefined;s.inTable=false;break;
    case 'plain':Object.assign(s,{...fresh(),para:s.para,uc:s.uc,link:s.link,ls:s.ls,level:s.level,inTable:s.inTable});break;
    case 'b':s.bold=n!==0;break;case 'i':s.italic=n!==0;break;case 'ul':s.underline=n!==0;break;case 'ulnone':s.underline=false;break;case 'strike':s.strike=n!==0;break;
    case 'super':s.script='super';break;case 'sub':s.script='sub';break;case 'nosupersub':s.script=undefined;break;
    case 'f':s.font=n;s.cp=fontCodepages.get(n)??initialCp;break;case 'fs':if(n<2||n>800)return bad('cỡ chữ');s.size=n;break;
    case 'cf':s.color=n;break;case 'highlight':s.highlight=n;break;
    case 'ql':case 'qr':case 'qc':case 'qj':s.para.textAlign={ql:'left',qr:'right',qc:'center',qj:'justify'}[k];break;
    case 'outlinelevel':if(n>=0&&n<6)s.para.level=n+1;else if(n!==9)return bad('cấp tiêu đề');break;
    case 'sb':case 'sa':case 'li':case 'ri':case 'fi':s.para[({sb:'spaceBefore',sa:'spaceAfter',li:'indentLeft',ri:'indentRight',fi:'indentFirst'} as const)[k]]=Math.round(n/15*100)/100;break;
    case 'sl':if(n<=0)return bad('giãn dòng tuyệt đối');s.para.paragraphLineHeight=Math.round(n/240*100)/100;break;
    case 'pagebb':s.para.pageBreakBefore=n!==0;break;case 'keepn':s.para.keepWithNext=n!==0;break;case 'keep':s.para.keepLinesTogether=n!==0;break;case 'widctlpar':s.para.widowControl=n!==0;break;case 'nowidctlpar':s.para.widowControl=false;break;
    case 'emdash':append('\u2014',s);break;case 'endash':append('\u2013',s);break;case 'bullet':append('\u2022',s);break;case 'lquote':append('\u2018',s);break;case 'rquote':append('\u2019',s);break;case 'ldblquote':append('\u201c',s);break;case 'rdblquote':append('\u201d',s);break;
    default:return bad('lệnh '+k);
   }
  }
 }
 const state=fresh();visit(root,state,true);if(runs.length)flush(state);endTable();if(!blocks.length)blocks.push({type:'paragraph'});const content:DocumentContent={type:'doc',content:blocks};const validated=validateContent(content);return {content:pending?content:validated,geometry,running:geometry?layout:undefined};
}
export function importRtf(input:string):DocumentContent{return importRtfDocument(input).content;}
export async function importRtfWithAssets(file:File,store:(file:File)=>Promise<ImageSource>){
 const pending:PendingRtfImage[]=[];
 const result=importRtfDocument(decodeRtfBytes(new Uint8Array(await file.arrayBuffer())),pending);
 // Decode all large rasters before any upload. Placeholder is never committed.
 for(const {file} of pending){const bitmap=await createImageBitmap(file);try{if(bitmap.width*bitmap.height>12_000_000)throw Error('Ảnh RTF quá lớn.');}finally{bitmap.close();}}
 for(const {file,node} of pending)Object.assign(node.attrs!,await store(file));
 return {...result,content:validateContent(result.content)};
}
