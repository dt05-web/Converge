import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {request} from 'node:https';
import {HttpError} from './security.js';

const MAX_BYTES=8*1024*1024;
// Deliberately IPv4-only, public unicast only. Reject special-use ranges,
// including shared carrier NAT, documentation, benchmarking and multicast.
export function publicAssetIPv4(ip:string){
  if(isIP(ip)!==4)return false;
  const [a,b,c]=ip.split('.').map(Number) as [number,number,number,number];
  return !(a===0||a===10||a===127||a>=224||
    a===100&&b>=64&&b<=127||a===169&&b===254||
    a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===88&&c===99)||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function parseAssetUrl(raw:string){
  let url:URL;
  try{url=new URL(raw);}catch{throw new HttpError(400,'URL ảnh không hợp lệ.');}
  if(raw.length>2048||url.protocol!=='https:'||url.username||url.password||url.port||url.hash||
    isIP(url.hostname)||url.hostname.startsWith('[')||!url.hostname.includes('.')||url.hostname.endsWith('.')||
    /\.(localhost|local|internal|invalid|test|onion|home|lan)$/i.test(url.hostname))
    throw new HttpError(400,'Chỉ hỗ trợ URL HTTPS công khai, không chuyển hướng hoặc địa chỉ IP.');
  return url;
}
export async function resolveAssetHost(host:string){
  const records=await lookup(host,{all:true,verbatim:true});
  const ips=records.filter(r=>r.family===4).map(r=>r.address);
  if(!ips.length||ips.some(ip=>!publicAssetIPv4(ip)))throw new HttpError(400,'Máy chủ ảnh không có địa chỉ IPv4 công khai an toàn.');
  return ips[0]!;
}
export type RemoteRaster={bytes:Buffer;mime:string;filename:string};
export async function downloadAssetUrl(raw:string):Promise<RemoteRaster>{
  const url=parseAssetUrl(raw);
  const signal=AbortSignal.timeout(15000);
  let ip:string;
  try{
    ip=await Promise.race([resolveAssetHost(url.hostname),new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('DNS timeout')),{once:true}))]);
  }catch(error){if(error instanceof HttpError)throw error;throw new HttpError(400,'Không phân giải được máy chủ ảnh.');}
  return await new Promise<RemoteRaster>((resolve,reject)=>{
    // Pin the vetted address for the actual connection; keep original host
    // for TLS hostname verification and Host. Never follow redirects or use proxy.
    const req=request(url,{method:'GET',agent:false,family:4,rejectUnauthorized:true,signal,
      lookup:(_host,_opts,callback)=>callback(null,ip,4),
      headers:{Accept:'image/png,image/jpeg,image/webp','Accept-Encoding':'identity','User-Agent':'Converge-ImageImporter/1.0'}},res=>{
      const fail=(message:string,status=400)=>{res.destroy();reject(new HttpError(status,message));};
      if(res.statusCode!==200)return fail('Máy chủ ảnh phải trả HTTP 200; không hỗ trợ chuyển hướng.');
      const mime=String(res.headers['content-type']??'').split(';')[0]!.trim().toLowerCase();
      if(!['image/png','image/jpeg','image/webp'].includes(mime))return fail('URL không trả ảnh PNG, JPEG hoặc WebP.',415);
      if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity')return fail('Không hỗ trợ dữ liệu ảnh nén truyền tải.');
      if(Number(res.headers['content-length'])>MAX_BYTES)return fail('Ảnh vượt quá 8 MB.',413);
      let size=0;const chunks:Buffer[]=[];
      res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>MAX_BYTES){fail('Ảnh vượt quá 8 MB.',413);return;}chunks.push(chunk);});
      res.on('error',()=>reject(new HttpError(400,'Không tải được ảnh từ URL.')));
      res.on('aborted',()=>reject(new HttpError(400,'Máy chủ ảnh ngắt kết nối.')));
      res.on('end',()=>resolve({bytes:Buffer.concat(chunks),mime,filename:'image-url.'+(mime==='image/jpeg'?'jpg':mime.split('/')[1])}));
    });
    req.on('socket',socket=>socket.on('secureConnect',()=>{if(socket.remoteAddress!==ip){req.destroy(new Error('Unexpected address'));}}));
    req.on('error',()=>reject(new HttpError(400,'Không kết nối HTTPS an toàn đến máy chủ ảnh.')));
    req.end();
  });
}
