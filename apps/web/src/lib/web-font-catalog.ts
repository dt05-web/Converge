import {safeFontFamily} from '@converge/shared';
import catalog from '@/app/vendor-fonts/catalog.json';
import bundled from '@/app/vendor-fonts/manifest.json';
export const publicFontCatalog=catalog.fonts;
export const bundledFontNames=new Set(['Be Vietnam Pro',...bundled.map(f=>f.family)]);
const byFamily=new Map(publicFontCatalog.map(f=>[f.family.toLowerCase(),f]));
type Manifest={family:string;version:string;license:string;faces:{weight:number;style:string;range:string;subset:string;file:string}[]};
const loads=new Map<string,Promise<void>>();
const failures=new Map<string,number>();
const CACHE='converge-fonts-v1';
async function cached(path:string):Promise<Response>{
 let cache:Cache|undefined;
 try{cache=await caches.open(CACHE);const saved=await cache.match(path);if(saved?.ok)return saved;}catch{}
 const response=await fetch(path,{signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Không tải được font từ máy chủ.');
 if(cache)try{await cache.put(path,response.clone());const keys=await cache.keys();if(keys.length>800)await Promise.all(keys.slice(0,keys.length-800).map(key=>cache!.delete(key)));}catch{}
 return response;
}
type FontContent={attrs?:Record<string,unknown>;marks?:{attrs?:Record<string,unknown>}[];content?:FontContent[]};
export function collectWebFontNames(content:FontContent):string[]{
 const result=new Set<string>();const stack=[content];
 while(stack.length&&result.size<64){
  const node=stack.pop()!;
  const candidates=[node.attrs?.fontFamily,node.attrs?.tocFont,...(node.marks??[]).map(mark=>mark.attrs?.fontFamily)];
  for(const raw of candidates){const family=safeFontFamily(raw);if(family&&isCatalogFont(family)&&!bundledFontNames.has(family))result.add(family);}
  for(const child of node.content??[])stack.push(child);
 }
 return [...result].slice(0,64);
}
export async function prepareContentFonts(content:FontContent){
 const names=collectWebFontNames(content);
 const settled=await Promise.allSettled(names.map(ensureWebFont));
 await document.fonts.ready;
 return names.filter((_,i)=>settled[i]?.status==='rejected');
}
export function isCatalogFont(family:string){return byFamily.has(family.toLowerCase());}
export function ensureWebFont(family:string):Promise<void>{
 if(bundledFontNames.has(family)||!isCatalogFont(family))return Promise.resolve();
 const item=byFamily.get(family.toLowerCase())!;
 const existing=loads.get(item.id);if(existing)return existing;
 if((failures.get(item.id)??0)>Date.now())return Promise.reject(Error('Font đang chờ thử lại.'));
 const load=(async()=>{
  const prefix='/editor-fonts/'+item.id+'/';
  const m=await (await cached(prefix+'manifest.json')).json() as Manifest;
  if(m.family!==item.family||m.license!==item.license||!/^\d+\.\d+\.\d+$/.test(m.version)||!Array.isArray(m.faces)||m.faces.length>12)throw Error('Metadata font không hợp lệ.');
  // Keep a copy of the redistribution license alongside cached font bytes.
  await cached(prefix+'license.txt');
  const faces=await Promise.all(m.faces.map(async f=>{
    if(!['latin','latin-ext','vietnamese'].includes(f.subset)||![400,700].includes(f.weight)||!['normal','italic'].includes(f.style)||f.file!==f.subset+'-'+f.weight+'-'+f.style+'.woff2'||!/^U\+[0-9A-F?-]+(?:,\s*U\+[0-9A-F?-]+)*$/i.test(f.range))throw Error('Face không hợp lệ.');
    const bytes=await (await cached(prefix+m.version+'-'+f.file)).arrayBuffer();
    if(bytes.byteLength>500000||new TextDecoder().decode(bytes.slice(0,4))!=='wOF2')throw Error('Dữ liệu font không hợp lệ.');
    return await new FontFace(item.family,bytes,{weight:String(f.weight),style:f.style,unicodeRange:f.range,display:'swap'}).load();
  }));
  if(!faces.length)throw Error('Font không có dữ liệu.');
  for(const face of faces)document.fonts.add(face);
  // Faces loaded before insertion do not necessarily produce loadingdone.
  document.dispatchEvent(new Event('converge-web-font-ready'));
 })();
 loads.set(item.id,load);
 void load.catch(()=>{if(loads.get(item.id)===load)loads.delete(item.id);failures.set(item.id,Date.now()+15000);});
 return load;
}
