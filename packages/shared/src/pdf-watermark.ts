/** Atomic, bounded page watermark. Legacy plain text is kept readable. */
export type PdfWatermark={kind:'text'|'image';text:string;src:string;width:number;height:number;color:string;angle:number;opacity:number;scale:number};
export const DEFAULT_WATERMARK:PdfWatermark={kind:'text',text:'',src:'',width:1,height:1,color:'#777777',angle:-35,opacity:22,scale:100};
const integer=(x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isInteger(x)&&x>=min&&x<=max;
const safeText=(x:unknown)=>typeof x==='string'&&x.length<=80&&!/[\u0000-\u001f\u007f]/u.test(x);
const PREFIX='CVGWM1:';
function valid(x:unknown):x is PdfWatermark{
 if(!x||typeof x!=='object'||Array.isArray(x))return false;
 const d=x as PdfWatermark;
 if(Object.keys(d).length!==9||!Object.keys(d).every(k=>Object.hasOwn(DEFAULT_WATERMARK,k))||!safeText(d.text)||typeof d.src!=='string'||!integer(d.width,1,2048)||!integer(d.height,1,2048)||!/^#[0-9a-f]{6}$/i.test(d.color)||!integer(d.angle,-180,180)||!integer(d.opacity,5,90)||!integer(d.scale,20,100))return false;
 if(d.kind==='text')return !!d.text.trim()&&d.src===''&&d.width===1&&d.height===1;
 if(d.kind!=='image'||d.text!==''||d.src.length>56000)return false;
 return /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(d.src)&&(d.src.startsWith('data:image/png;base64,iVBORw0KGgo')||d.src.startsWith('data:image/jpeg;base64,/9j/'));
}
export function decodePdfWatermark(raw:unknown):PdfWatermark|null{
 if(typeof raw!=='string'||raw.length>57000||!raw)return null;
 if(raw.startsWith(PREFIX)){
  try{const d:unknown=JSON.parse(raw.slice(PREFIX.length));return valid(d)?d:null;}catch{return null;}
 }
 return safeText(raw)&&raw.trim()?{...DEFAULT_WATERMARK,text:raw}:null;
}
export function encodePdfWatermark(d:PdfWatermark):string{
 if(d.kind==='text'&&!d.text.trim()||d.kind==='image'&&!d.src)return '';
 const data={...d,text:d.kind==='text'?d.text.trim():'',src:d.kind==='image'?d.src:'',width:d.kind==='image'?d.width:1,height:d.kind==='image'?d.height:1};
 if(!valid(data))throw Error('Invalid PDF watermark');
 if(data.kind==='text'&&data.color===DEFAULT_WATERMARK.color&&data.angle===DEFAULT_WATERMARK.angle&&data.opacity===DEFAULT_WATERMARK.opacity&&data.scale===DEFAULT_WATERMARK.scale&&!data.text.startsWith(PREFIX))return data.text;
 return PREFIX+JSON.stringify(data);
}
export function validPdfWatermark(raw:unknown){return raw===''||decodePdfWatermark(raw)!==null;}
/** Fit rotated content into a bounded printable rectangle without shrinking body text. */
export function watermarkSize(design:PdfWatermark,width:number,height:number,measuredTextWidth:number){
 const radians=design.angle*Math.PI/180,c=Math.abs(Math.cos(radians)),s=Math.abs(Math.sin(radians));
 const w=design.kind==='image'?design.width:Math.max(1,measuredTextWidth),h=design.kind==='image'?design.height:64;
 const max=Math.min(Math.max(1,width-4)/(w*c+h*s),Math.max(1,height-4)/(w*s+h*c));
 const ratio=Math.max(.001,Math.min(design.kind==='image'?max:Math.min(1,max),max)*design.scale/100);
 return design.kind==='image'?{width:w*ratio,height:h*ratio,fontSize:64}:{width:w*ratio,height:h*ratio,fontSize:64*ratio};
}
