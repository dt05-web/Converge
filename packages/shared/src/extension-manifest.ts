/** Versioned, capability-limited declarative extension SDK. No executable code. */
export type ExtensionBlock={kind:'paragraph'|'heading'|'bullet';text:string;level?:number};
export type ExtensionManifest={version:1;id:string;name:string;description:string;capabilities:['insert-blocks'];blocks:ExtensionBlock[]};
const isRecord=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).every(k=>keys.includes(k));
const clean=(value:unknown,max:number,min=1):value is string=>typeof value==='string'&&value.trim().length>=min&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
export function validateExtensionManifest(value:unknown):ExtensionManifest{
 if(!isRecord(value)||!exact(value,['version','id','name','description','capabilities','blocks'])||value.version!==1||typeof value.id!=='string'||!/^custom-[a-z0-9][a-z0-9-]{0,47}$/.test(value.id)||!clean(value.name,80)||!clean(value.description,200,0)||!Array.isArray(value.capabilities)||value.capabilities.length!==1||value.capabilities[0]!=='insert-blocks'||!Array.isArray(value.blocks)||value.blocks.length<1||value.blocks.length>20)throw Error('Manifest tiện ích không hợp lệ hoặc yêu cầu quyền chưa hỗ trợ.');
 const blocks:ExtensionBlock[]=value.blocks.map(b=>{
  if(!isRecord(b)||!exact(b,['kind','text','level'])||!['paragraph','heading','bullet'].includes(String(b.kind))||!clean(b.text,1000)||b.kind==='heading'&&(!Number.isInteger(b.level)||Number(b.level)<1||Number(b.level)>6)||b.kind!=='heading'&&b.level!==undefined)throw Error('Khối tiện ích không hợp lệ.');
  return {kind:b.kind as ExtensionBlock['kind'],text:b.text,...b.kind==='heading'?{level:Number(b.level)}:{}};
 });
 if(blocks.reduce((n,b)=>n+b.text.length,0)>8000)throw Error('Nội dung tiện ích vượt giới hạn.');
 return {version:1,id:value.id,name:value.name.trim(),description:value.description.trim(),capabilities:['insert-blocks'],blocks};
}
export function extensionManifestBlocks(manifest:ExtensionManifest){
 const m=validateExtensionManifest(manifest);
 return m.blocks.map(b=>{
  const text={type:'text',text:b.text};
  const paragraph={type:'paragraph',content:[text]};
  return b.kind==='heading'?{type:'heading',attrs:{level:b.level},content:[text]}:b.kind==='bullet'?{type:'bulletList',content:[{type:'listItem',content:[paragraph]}]}:paragraph;
 });
}
