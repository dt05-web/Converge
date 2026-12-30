import { assetImageUrl, assetReference, isSafeEmbeddedImage, type AssetReference } from '@converge/shared';
import { api } from './api';
import { readAssetBlob } from './asset-cache';
import {readStagedAsset} from './asset-outbox-store';

export type AssetMetadata={id:string;filename:string;mimeType:'image/png'|'image/jpeg'|'image/webp';byteSize:number;width:number;height:number;sha256:string;uploadedBy:string;createdAt:string};
export type ImageSource={src:string;assetId:null;assetDocumentId:null;assetPending?:null}|({src:null;assetPending?:true|null}&AssetReference);
export const MAX_ASSET_BYTES=8*1024*1024;

export function imageSource(attrs:Record<string,unknown>|undefined):string|null{
  const ref=assetReference(attrs);
  return ref?(attrs?.assetPending===true?null:assetImageUrl(ref)):isSafeEmbeddedImage(attrs?.src)?attrs.src:null;
}
export function librarySource(documentId:string,asset:AssetMetadata):ImageSource{
  return {src:null,assetId:asset.id,assetDocumentId:documentId,assetPending:null};
}
export async function listAssets(documentId:string,offset=0,signal?:AbortSignal){
  return api<{assets:AssetMetadata[];nextOffset:number|null}>(`/documents/${documentId}/assets?offset=${offset}&limit=50`,{signal});
}

export async function importImageUrl(documentId:string,url:string,signal?:AbortSignal){
  const result=await api<{asset:AssetMetadata;created:boolean}>(`/documents/${documentId}/assets/from-url`,{method:'POST',body:JSON.stringify({url}),signal});
  return result.asset;
}

/** XHR reports actual request-body transfer, not an invented progress timer.
 * An abort can occur after a server commit; retry dedups by canonical hash. */
export function uploadImageAsset(documentId:string,file:File,options:{signal?:AbortSignal;onProgress?:(value:number)=>void}={}):Promise<AssetMetadata>{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type))return Promise.reject(new Error('Chỉ nhận ảnh PNG, JPEG hoặc WebP.'));
  if(file.size<1||file.size>MAX_ASSET_BYTES)return Promise.reject(new Error('Ảnh tối đa 8 MB. Hãy nén ảnh trước khi tải.'));
  if(options.signal?.aborted)return Promise.reject(new DOMException('Đã hủy tải ảnh.','AbortError'));
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    const abort=()=>xhr.abort();
    const cleanup=()=>options.signal?.removeEventListener('abort',abort);
    xhr.open('POST',`/api/documents/${documentId}/assets?name=${encodeURIComponent(file.name.slice(0,180)||'image')}`);
    xhr.setRequestHeader('Content-Type',file.type);
    xhr.responseType='json';
    xhr.timeout=90000;
    xhr.upload.onprogress=event=>{if(event.lengthComputable)options.onProgress?.(Math.min(100,Math.round(event.loaded/event.total*100)));};
    xhr.onload=()=>{
      cleanup();
      const data=xhr.response;
      if((xhr.status===200||xhr.status===201)&&data?.asset){options.onProgress?.(100);resolve(data.asset);}
      else reject(new Error(typeof data?.error==='string'?data.error:'Không thể tải ảnh. Hãy thử lại.'));
    };
    xhr.onerror=()=>{cleanup();reject(new Error('Kết nối bị gián đoạn. Hãy thử tải lại.'));};
    xhr.ontimeout=()=>{cleanup();reject(new Error('Tải ảnh quá thời gian. Hãy thử lại.'));};
    xhr.onabort=()=>{cleanup();reject(new DOMException('Đã hủy tải ảnh.','AbortError'));};
    options.signal?.addEventListener('abort',abort,{once:true});
    xhr.send(file);
  });
}

export async function loadImageBytes(attrs:Record<string,unknown>,userId?:string):Promise<Blob>{
  if(isSafeEmbeddedImage(attrs.src)){
    const [metadata,raw]=attrs.src.split(',');
    const bytes=Uint8Array.from(atob(raw!),c=>c.charCodeAt(0));
    return new Blob([bytes],{type:metadata!.slice(5,-7)});
  }
  const ref=assetReference(attrs);
  if(!ref)throw new Error('Tham chiếu ảnh không hợp lệ.');
  if(attrs.assetPending===true){if(!userId)throw new Error('Ảnh chỉ có trên thiết bị của người tạo.');return readStagedAsset(userId,ref);}
  return (await readAssetBlob(ref,userId)).blob;
}
export async function blobDataUrl(blob:Blob):Promise<string>{
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Không đọc được ảnh.'));reader.readAsDataURL(blob);});
}

/** Explicit opt-in, never mutates a stored asset. Server still validates decoded raster. */
export async function compressImage(file:File):Promise<File>{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>16*1024*1024)throw new Error('Ảnh nén đầu vào không được vượt 16 MB và phải là PNG, JPEG hoặc WebP.');
  const bitmap=await createImageBitmap(file);
  try{
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>12_000_000)throw new Error('Ảnh vượt giới hạn 12 triệu pixel.');
    const scale=Math.min(1,2048/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(result=>result?resolve(result):reject(new Error('Không nén được ảnh.')),'image/webp',.86));
    return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:blob.type});
  }finally{bitmap.close();}
}
