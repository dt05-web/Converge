import {readImageLayout,imageMargins,readFixedImageAnchor} from './image-layout';
/** Non-destructive raster operations: crop, flip, rotate, tone, border. */
export const IMAGE_EDIT_DEFAULTS={cropLeft:0,cropTop:0,cropRight:0,cropBottom:0,rotation:0,flipX:false,flipY:false,opacity:100,brightness:100,contrast:100,borderWidth:0,borderColor:'#000000',heightPx:null as number|null,lockRatio:true};
export type ImageEdit=typeof IMAGE_EDIT_DEFAULTS;
const keys=Object.keys(IMAGE_EDIT_DEFAULTS) as (keyof ImageEdit)[];
const cropKeys=['cropLeft','cropTop','cropRight','cropBottom'] as const;
const sizeKeys=['lockRatio','heightPx'] as const;
const grouped=new Set<keyof ImageEdit>([...cropKeys,...sizeKeys]);
const integer=(v:unknown,min:number,max:number)=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max;
export function readImageEdit(attrs:Record<string,unknown>):ImageEdit{
  const edit={...IMAGE_EDIT_DEFAULTS};
  for(const key of keys)if(attrs[key]!=null)Object.assign(edit,{[key]:attrs[key]});
  // Coupled values must merge atomically, not as independently writable Yjs
  // attributes. Legacy flat fields remain readable for older documents.
  for(const [name,fields] of [['imageCrop',cropKeys],['imageSize',sizeKeys]] as const){
    const group=attrs[name];
    if(group==null)continue;
    if(!Array.isArray(group)||group.length!==fields.length)throw new Error('Invalid image edit group');
    fields.forEach((key,i)=>Object.assign(edit,{[key]:group[i]}));
  }
  for(const k of ['cropLeft','cropTop','cropRight','cropBottom'] as const)if(!integer(edit[k],0,90))throw new Error('Invalid crop');
  if(edit.cropLeft+edit.cropRight>95||edit.cropTop+edit.cropBottom>95)throw new Error('Empty image crop');
  if(![0,90,180,270].includes(edit.rotation))throw new Error('Invalid rotation');
  if(typeof edit.flipX!=='boolean'||typeof edit.flipY!=='boolean'||typeof edit.lockRatio!=='boolean')throw new Error('Invalid image flags');
  if(!integer(edit.opacity,0,100)||!integer(edit.brightness,0,200)||!integer(edit.contrast,0,200)||!integer(edit.borderWidth,0,32)||typeof edit.borderColor!=='string'||!/^#[0-9a-f]{6}$/i.test(edit.borderColor))throw new Error('Invalid image tone or border');
  if(edit.heightPx!==null&&!integer(edit.heightPx,10,2000))throw new Error('Invalid image height');
  if(edit.lockRatio&&edit.heightPx!==null)throw new Error('Locked image must use natural ratio');
  return edit;
}
export function imageEditChanged(e:ImageEdit){return keys.some(k=>!['heightPx','lockRatio'].includes(k)&&e[k]!==IMAGE_EDIT_DEFAULTS[k]);}
export function writeImageEdit(edit:ImageEdit):Record<string,unknown>{
  const e=readImageEdit(edit);
  return {...Object.fromEntries(keys.map(k=>[k,grouped.has(k)||e[k]===IMAGE_EDIT_DEFAULTS[k]?null:e[k]])),
    imageCrop:cropKeys.some(k=>e[k]!==IMAGE_EDIT_DEFAULTS[k])?cropKeys.map(k=>e[k]):null,imageSize:sizeKeys.some(k=>e[k]!==IMAGE_EDIT_DEFAULTS[k])?sizeKeys.map(k=>e[k]):null};
}
export function imageEditAttributes(){
  return Object.fromEntries([...keys,'imageCrop','imageSize'].map(key=>[key,{default:null,rendered:false,parseHTML:(el:HTMLElement)=>{
    try{const raw=JSON.parse(el.getAttribute('data-image-edit')??'{}');return writeImageEdit(readImageEdit(raw))[key]??null;}catch{return null;}
  }}]));
}
export function imageEditData(attrs:Record<string,unknown>){
  const e=readImageEdit(attrs);
  return Object.fromEntries(keys.filter(k=>e[k]!==IMAGE_EDIT_DEFAULTS[k]).map(k=>[k,e[k]]));
}
/** Shared screen/print/Word physical placement, CSS pixels at 96 DPI. */
export function fixedImageBox(attrs:Record<string,unknown>,frame:{width:number;height:number;left:number;right:number},naturalWidth:number,naturalHeight:number){
  const [,xMm,yMm]=readFixedImageAnchor(attrs),edit=readImageEdit(attrs),ratio=Math.max(1,naturalWidth)/Math.max(1,naturalHeight);
  const percent=typeof attrs.width==='number'&&attrs.width>=10&&attrs.width<=100?attrs.width:100;
  let width=Math.max(1,Math.min(frame.width,(frame.width-frame.left-frame.right)*percent/100));
  let height=edit.heightPx===null?width/ratio:edit.heightPx;
  if(height>frame.height){if(edit.heightPx===null)width*=frame.height/height;height=frame.height;}
  const x=Math.max(0,Math.min(frame.width-width,xMm*96/25.4)),y=Math.max(0,Math.min(frame.height-height,yMm*96/25.4));
  return {x,y,width,height,clamped:Math.abs(x-xMm*96/25.4)>.01||Math.abs(y-yMm*96/25.4)>.01};
}
export function imageBlockStyle(attrs:Record<string,unknown>){
  const width=typeof attrs.width==='number'&&attrs.width>=10&&attrs.width<=100?attrs.width:100;
  const edit=readImageEdit(attrs);
  const layout=readImageLayout(attrs);
  const margins=imageMargins(attrs),margin=margins.map(n=>n+'px').join(' ');
  const size='max-width:100%;width:'+width+'%;height:'+(edit.heightPx===null?'auto':edit.heightPx+'px')+';--image-width-factor:'+width/100;
  if(layout.layout==='inline'||layout.layout==='fixed')return 'display:inline-block;vertical-align:middle;margin:'+margin+';'+size;
  if(layout.layout==='wrap')return 'display:block;float:'+(attrs.alignment==='right'?'right':'left')+';margin:'+margin+';'+size+';max-width:calc(100% - '+(margins[1]+margins[3])+'px)';
  if(layout.layout==='behind'||layout.layout==='front')return 'display:block;position:absolute;top:0;'+(attrs.alignment==='right'?'right:0;':attrs.alignment==='center'?'left:50%;transform:translateX(-50%);':'left:0;')+'z-index:'+(layout.layout==='behind'?-1:1)+';margin:'+margin+';'+size;
  return 'display:block;clear:both;margin-block:'+layout.margin+'px;max-width:100%;height:'+(edit.heightPx===null?'auto':edit.heightPx+'px')+';--image-width-factor:'+width/100+';width:'+width+'%;margin-left:'+(attrs.alignment==='left'?'0':'auto')+';margin-right:'+(attrs.alignment==='right'?'0':'auto');
}
