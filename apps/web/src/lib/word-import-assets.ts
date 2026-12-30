import {blobDataUrl,type ImageSource} from './asset-client';

/** Detached import scope; not a real document or a fetchable asset URL.
 * One collector is shared by both reviewed projections. */
export function createWordImportAssets(){
 const scope=crypto.randomUUID(),images:{id:string;filename:string;mime:string;base64:string}[]=[],hashes=new Map<string,string>();
 let total=0;
 async function store(file:File):Promise<ImageSource>{
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');
  let id=hashes.get(hash);
  if(!id){
   if(images.length>=30||total+file.size>10_000_000)throw Error('Tối đa 30 ảnh lớn, tổng 10 MB khi nhập Word.');
   id=crypto.randomUUID();
   const base64=(await blobDataUrl(file)).split(',')[1]!;
   images.push({id,filename:file.name,mime:file.type,base64});hashes.set(hash,id);total+=file.size;
  }
  return {src:null,assetId:id,assetDocumentId:scope,assetPending:null};
 }
 return {store,envelope:()=>images.length?{scope,images}:undefined};
}
