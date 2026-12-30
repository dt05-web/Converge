/** Block image layout: caption stays attached to the image and survives moves. */
export function readImageLayout(attrs:Record<string,unknown>){
  const caption=attrs.caption??'';
  const margin=attrs.imageMargin??8;
  const layout=attrs.imageLayout??'block';
  if(typeof caption!=='string'||caption.length>500||/[\u0000-\u001f\u007f]/.test(caption))throw new Error('Invalid image caption');
  if(typeof margin!=='number'||!Number.isInteger(margin)||margin<0||margin>64)throw new Error('Invalid image margin');
  if(typeof layout!=='string'||!['block','break','inline','wrap','behind','front','fixed'].includes(layout))throw new Error('Unsupported image layout');
  if(layout==='fixed')readFixedImageAnchor(attrs);
  else if(attrs.imageFixed!=null)throw new Error('Fixed anchor requires fixed image layout');
  if(isInlineImageLayout(layout)&&caption)throw new Error('Inline/floating image cannot have a block caption');
  return {caption,margin,layout} as {caption:string;margin:number;layout:'block'|'break'|'inline'|'wrap'|'behind'|'front'|'fixed'};
}
export function isInlineImageLayout(layout:unknown){return layout==='inline'||layout==='wrap'||layout==='behind'||layout==='front'||layout==='fixed';}
export function imageMargins(attrs:Record<string,unknown>):[number,number,number,number]{
  const m=readImageLayout(attrs).margin;
  const value=attrs.imageMargins??[m,m,m,m];
  if(!Array.isArray(value)||value.length!==4||value.some(n=>typeof n!=='number'||!Number.isInteger(n)||n<0||n>64))throw new Error('Invalid image margins');
  return value as [number,number,number,number];
}
/** Atomic physical page index + millimetre offsets, independent of text. */
export function readFixedImageAnchor(attrs:Record<string,unknown>):[number,number,number]{
  const a=attrs.imageFixed;
  if(!Array.isArray(a)||a.length!==3||typeof a[0]!=='number'||!Number.isInteger(a[0])||a[0]<1||a[0]>500||a.slice(1).some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1000||Math.abs(n*10-Math.round(n*10))>1e-6))throw new Error('Invalid fixed image anchor');
  return a as [number,number,number];
}
export function imageLayoutAttributes(){
  return {
    caption:{default:'',rendered:false,parseHTML:(el:HTMLElement)=>el.getAttribute('data-caption')??''},
    imageMargin:{default:null,rendered:false,parseHTML:(el:HTMLElement)=>el.hasAttribute('data-image-margin')?Number(el.getAttribute('data-image-margin')):null},
    imageMargins:{default:null,rendered:false,parseHTML:(el:HTMLElement)=>{try{return JSON.parse(el.getAttribute('data-image-margins')??'null');}catch{return null;}}},
    imageFixed:{default:null,rendered:false,parseHTML:(el:HTMLElement)=>{try{return JSON.parse(el.getAttribute('data-image-fixed')??'null');}catch{return null;}}},
    imageLayout:{default:null,rendered:false,parseHTML:(el:HTMLElement)=>el.getAttribute('data-image-layout')},
  };
}
