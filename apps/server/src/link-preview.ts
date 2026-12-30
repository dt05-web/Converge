import {lookup} from 'node:dns/promises';
import {get} from 'node:https';
import {isIP} from 'node:net';
import {checkServerIdentity} from 'node:tls';
export function publicIPv4(ip:string){
 if(isIP(ip)!==4)return false;const [a,b,c]=ip.split('.').map(Number) as [number,number,number,number];
 return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function previewURL(raw:string){
 const u=new URL(raw);
 if(u.protocol!=='https:'||u.username||u.password||u.port||isIP(u.hostname)||!u.hostname.includes('.')||u.hostname.endsWith('.')||/(?:^|\.)(localhost|local|internal|test|invalid|onion|home|lan)$/.test(u.hostname)||raw.length>500)throw Error('Unsupported preview URL');
 u.hash='';return u;
}
const decode=(s:string)=>s.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos|nbsp);/gi,(_,num,name)=>{
 if(num){const v=num[0].toLowerCase()==='x'?parseInt(num.slice(1),16):Number(num);return v>0&&v<=0x10ffff&&!(v>=0xd800&&v<=0xdfff)?String.fromCodePoint(v):'';}
 return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '} as Record<string,string>)[String(name).toLowerCase()]??'';
});
const clean=(s:string,max:number)=>decode(s).replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export function extractPreview(html:string){
 const head=html.slice(0,262144).split(/<\/head\s*>/i)[0]??'';
 // Never interpret HTML; only extract scalar attributes and title.
 const values=new Map<string,string>();
 for(const match of head.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>/gi,'').matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)){
  const attrs=new Map<string,string>();
  for(const a of match[0].matchAll(/([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))attrs.set(a[1]!.toLowerCase(),a[2]??a[3]??a[4]??'');
  const name=(attrs.get('property')??attrs.get('name')??'').toLowerCase();
  if(['og:title','og:description','description'].includes(name)&&!values.has(name))values.set(name,attrs.get('content')??'');
 }
 const title=clean(values.get('og:title')||head.match(/<title\b[^>]*>([^<]{0,3000})<\/title\s*>/i)?.[1]||'',200);
 const description=clean(values.get('og:description')||values.get('description')||'',500);
 if(!title&&!description)throw Error('No preview metadata');return {title,description};
}
export async function fetchLinkPreview(raw:string){
 const url=previewURL(raw);
 const records=await Promise.race([lookup(url.hostname,{all:true}),new Promise<never>((_,reject)=>{const timer=setTimeout(()=>reject(Error('DNS timeout')),4000);timer.unref();})]);
 const ipv4=records.filter(r=>r.family===4);
 if(!ipv4.length||ipv4.some(r=>!publicIPv4(r.address)))throw Error('Blocked address');
 // Connect to the verified IPv4 address; preserve SNI/Host and verify TLS against original host.
 // Do not follow redirects, send cookies, forward auth, or fetch referenced assets.
 const html=await new Promise<string>((resolve,reject)=>{
  const req=get({hostname:ipv4[0]!.address,port:443,servername:url.hostname,path:url.pathname+url.search,agent:false,headers:{Host:url.hostname,Accept:'text/html','Accept-Encoding':'identity','User-Agent':'Converge-LinkPreview/1.0'},checkServerIdentity:(_host,cert)=>checkServerIdentity(url.hostname,cert)},res=>{
   if(res.statusCode!==200||!/^text\/html(?:;|$)/i.test(String(res.headers['content-type']??''))||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){res.destroy();reject(Error('Unsupported response'));return;}
   const chunks:Buffer[]=[];let total=0;
   res.on('data',(chunk:Buffer)=>{total+=chunk.length;if(total>262144){res.destroy();reject(Error('Preview exceeds limit'));}else chunks.push(chunk);});
   res.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')));res.on('error',reject);
  });
  const timer=setTimeout(()=>req.destroy(Error('Preview timeout')),7000);timer.unref();req.on('close',()=>clearTimeout(timer));req.on('error',reject);
 });
 return {url:url.href,host:url.hostname,...extractPreview(html)};
}
