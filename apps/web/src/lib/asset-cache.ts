import {assetImageUrl,type AssetReference} from '@converge/shared';

type Cached={key:string;blob:Blob;sha256:string;cachedAt:number};
const MAX_BYTES=8*1024*1024;
const DB='converge-assets-v1';
const keyFor=(userId:string,ref:AssetReference)=>userId+':'+ref.assetDocumentId+':'+ref.assetId;
const validBlob=(blob:Blob)=>blob.size>0&&blob.size<=MAX_BYTES&&['image/png','image/jpeg','image/webp'].includes(blob.type);
async function hash(blob:Blob){
  const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
function openCache():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('assets'))req.result.createObjectStore('assets',{keyPath:'key'});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(new Error('Kho ảnh ngoại tuyến đang bị khóa.'));
  });
}
async function transact<T>(mode:IDBTransactionMode,fn:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await openCache();
  try{return await new Promise<T>((resolve,reject)=>{
    const tx=db.transaction('assets',mode);const req=fn(tx.objectStore('assets'));
    tx.oncomplete=()=>resolve(req.result);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error??new Error('Không lưu được ảnh ngoại tuyến.'));
  });}finally{db.close();}
}
async function remove(key:string){await transact('readwrite',store=>store.delete(key)).catch(()=>{});}
async function cached(key:string){
  const result=await transact<Cached|undefined>('readonly',store=>store.get(key)).catch(()=>undefined);
  if(!result || !validBlob(result.blob))return null;
  if(await hash(result.blob)!==result.sha256){await remove(key);return null;}
  return result.blob;
}
export async function readAssetBlob(ref:AssetReference,userId?:string,signal?:AbortSignal):Promise<{blob:Blob;cached:boolean;offline:boolean}>{
  const key=userId?keyFor(userId,ref):null;
  let response:Response;
  try{response=await fetch(assetImageUrl(ref),{credentials:'same-origin',cache:'no-store',signal});}
  catch(error){
    if(signal?.aborted)throw error;
    const blob=key?await cached(key):null;
    if(!blob)throw new Error('Ảnh chưa có trong bộ nhớ ngoại tuyến.');
    return {blob,cached:true,offline:true};
  }
  if(!response.ok){
    // HTTP is an authoritative server result. Do not bypass ACL/missing
    // data with a previously downloaded copy on an online request.
    if(key&&[401,403,404,410].includes(response.status))await remove(key);
    if(response.status===429)throw new Error('Đã đạt giới hạn đọc ảnh tạm thời. Hãy thử lại sau một phút.');
    throw new Error(response.status===410?'Ảnh bị thiếu hoặc hỏng trong kho.':'Không đọc được ảnh hoặc không còn quyền truy cập.');
  }
  const blob=await response.blob(), expected=response.headers.get('X-Asset-SHA256');
  if(!validBlob(blob)||!expected||await hash(blob)!==expected)throw new Error('Ảnh tải về không đúng checksum.');
  let stored=false;
  if(key&&!signal?.aborted){
    try{await transact('readwrite',store=>store.put({key,blob,sha256:expected,cachedAt:Date.now()} satisfies Cached));stored=true;}
    catch{/* browser quota/cache failure must not pretend offline readiness */}
  }
  return {blob,cached:stored,offline:false};
}
