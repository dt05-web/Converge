import {NextResponse} from 'next/server';
import catalogue from '@/app/vendor-fonts/catalog.json';
export const runtime='nodejs';
const entries=new Map(catalogue.fonts.map(f=>[f.id,f]));
type Face={weight:number;style:string;subset:string;range:string;file:string};
type FontManifest={family:string;version:string;license:string;faces:Face[]};
const pending=new Map<string,{expires:number;manifest:FontManifest}>();
async function manifest(id:string):Promise<FontManifest>{
 const cached=pending.get(id);if(cached&&cached.expires>Date.now())return cached.manifest;
 const entry=entries.get(id);if(!entry)throw Error('Unknown family');
 const response=await fetch('https://api.fontsource.org/v1/fonts/'+id,{signal:AbortSignal.timeout(8000),redirect:'error',next:{revalidate:86400}});
 if(!response.ok)throw Error('Font metadata unavailable');
 const m=await response.json();
 if(m.id!==id||m.family!==entry.family||m.license!==entry.license||!/^\d+\.\d+\.\d+$/.test(m.npmVersion))throw Error('Unexpected metadata');
 const version=m.npmVersion;
 const faces:Face[]=[];
 for(const weight of [400,700])for(const style of ['normal','italic'])for(const subset of ['latin','latin-ext','vietnamese']){
   const url=m.variants?.[String(weight)]?.[style]?.[subset]?.url?.woff2;
   const file=subset+'-'+weight+'-'+style+'.woff2';
   const expected='https://cdn.jsdelivr.net/fontsource/fonts/'+id+'@'+version+'/'+file;
   const range=m.unicodeRange?.[subset];
   if(url!==expected||typeof range!=='string'||range.length>6000||!/^U\+[0-9A-F?-]+(?:,\s*U\+[0-9A-F?-]+)*$/i.test(range))continue;
   faces.push({weight,style,subset,range,file});
 }
 if(!faces.some(f=>f.weight===400&&f.style==='normal'&&f.subset==='latin'))throw Error('No usable web font');
 const result={family:entry.family,version,license:entry.license,faces};
 if(pending.size>=128)pending.delete(pending.keys().next().value!);
 pending.set(id,{expires:Date.now()+86400000,manifest:result});return result;
}
const noCache={'Cache-Control':'no-store'};
export async function GET(_request:Request,{params}:{params:Promise<{id:string;asset:string}>}){
 const {id,asset}=await params;
 if(!entries.has(id))return NextResponse.json({error:'Unknown font'},{status:404,headers:noCache});
 try{
  const m=await manifest(id);
  if(asset==='manifest.json')return NextResponse.json(m,{headers:{'Cache-Control':'public,max-age=86400'}});
  if(asset==='license.txt'){
    const response=await fetch('https://cdn.jsdelivr.net/npm/@fontsource/'+id+'@'+m.version+'/LICENSE',{signal:AbortSignal.timeout(8000),redirect:'error',next:{revalidate:86400}});
    if(!response.ok)return new Response(null,{status:502,headers:noCache});
    const value=await response.text();if(value.length>100000)throw Error('License too large');
    return new Response(value,{headers:{'Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=86400'}});
  }
  const face=m.faces.find(f=>m.version+'-'+f.file===asset);
  if(!face)return new Response(null,{status:404,headers:noCache});
  const response=await fetch('https://cdn.jsdelivr.net/fontsource/fonts/'+id+'@'+m.version+'/'+face.file,{signal:AbortSignal.timeout(10000),redirect:'error',next:{revalidate:604800}});
  if(!response.ok||Number(response.headers.get('content-length'))>500000)return new Response(null,{status:502,headers:noCache});
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>500000||new TextDecoder().decode(bytes.slice(0,4))!=='wOF2')throw Error('Invalid WOFF2');
  return new Response(bytes,{headers:{'Content-Type':'font/woff2','X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=604800,immutable'}});
 }catch{return NextResponse.json({error:'Font temporarily unavailable'},{status:503,headers:noCache});}
}