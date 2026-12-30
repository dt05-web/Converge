import {type AssetReference,isAssetId} from '@converge/shared';

const DB='converge-asset-outbox-v1',MAX_BYTES=8*1024*1024,MAX_TOTAL=64*1024*1024,MAX_COUNT=64;
type PendingAsset={key:string;ref:AssetReference;userId:string;file:Blob;filename:string;sha256:string;createdAt:number};
function keyFor(userId:string,ref:AssetReference){return userId+':'+ref.assetDocumentId+':'+ref.assetId;}
async function sha(blob:Blob){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
}
function open():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('pending',{keyPath:'key'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(new Error('Kho ảnh chờ đồng bộ bị khóa.'));
  });
}
async function validate(file:File){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size<1||file.size>MAX_BYTES)throw new Error('Chỉ nhận PNG, JPEG, WebP tối đa 8 MB.');
  const bytes=new Uint8Array(await file.slice(0,24).arrayBuffer());
  const matches=(sig:number[],offset=0)=>sig.every((v,i)=>bytes[i+offset]===v);
  if(!(file.type==='image/png'?matches([137,80,78,71,13,10,26,10]):file.type==='image/jpeg'?matches([255,216,255]):matches([82,73,70,70])&&matches([87,69,66,80],8)))throw new Error('Định dạng ảnh không khớp nội dung.');
  if(file.type==='image/png'&&bytes.length>=24){const v=new DataView(bytes.buffer);if(v.getUint32(16)*v.getUint32(20)>12_000_000)throw new Error('Ảnh vượt 12 triệu pixel.');}
  const bitmap=await createImageBitmap(file);
  try{if(!bitmap.width||!bitmap.height||Math.max(bitmap.width,bitmap.height)>8192||bitmap.width*bitmap.height>12_000_000)throw new Error('Ảnh vượt giới hạn pixel.');}finally{bitmap.close();}
}
/** Write bytes before returning a reference. No CRDT edit may depend on an
 * uncommitted IndexedDB request. Keep bytes for undo/retry and local history. */
export async function stageAsset(userId:string,documentId:string,file:File){
  if(!userId||!isAssetId(documentId))throw new Error('Không xác định được kho ảnh ngoại tuyến.');
  await validate(file);
  const ref={assetId:crypto.randomUUID(),assetDocumentId:documentId};
  const row:PendingAsset={key:keyFor(userId,ref),ref,userId,file,filename:file.name.slice(0,180)||'offline-image',sha256:await sha(file),createdAt:Date.now()};
  const db=await open();
  try{await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('pending','readwrite',{durability:'strict'}),store=tx.objectStore('pending');
    let failure:Error|undefined,count=0,size=0;
    const request=store.openCursor();
    request.onsuccess=()=>{
      const cursor=request.result;
      if(cursor){const item=cursor.value as PendingAsset;if(item.userId===userId&&item.ref.assetDocumentId===documentId){count++;size+=item.file.size;}cursor.continue();return;}
      if(count>=MAX_COUNT||size+file.size>MAX_TOTAL){failure=new Error('Kho ảnh ngoại tuyến đã đạt 64 ảnh hoặc 64 MB.');tx.abort();return;}
      store.add(row);
    };
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(failure??tx.error);tx.onabort=()=>reject(failure??tx.error??new Error('Không lưu được ảnh ngoại tuyến.'));
  });}finally{db.close();}
  return {src:null,...ref,assetPending:true as const};
}
export async function readStagedAsset(userId:string,ref:AssetReference):Promise<File>{
  const db=await open();
  let row:PendingAsset|undefined;
  try{row=await new Promise<PendingAsset|undefined>((resolve,reject)=>{
    const tx=db.transaction('pending','readonly'),request=tx.objectStore('pending').get(keyFor(userId,ref));
    tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
  if(!row||row.userId!==userId||row.ref.assetDocumentId!==ref.assetDocumentId||row.ref.assetId!==ref.assetId||!(row.file instanceof Blob)||row.file.size>MAX_BYTES||row.file.size<1||await sha(row.file)!==row.sha256)throw new Error('Ảnh chờ đồng bộ bị thiếu hoặc hỏng trên thiết bị.');
  return new File([row.file],row.filename,{type:row.file.type});
}
