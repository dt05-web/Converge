import {downloadAssetUrl} from './asset-url.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, rename, rm, stat, readdir, lstat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Database, Queryable } from './database.js';
import type { Config } from './config.js';
import { currentUser, documentRole, requireWrite, HttpError, type Role } from './security.js';
import { assetReference, listAssetReferences, listPendingAssetReferences, isAssetId, type DocumentContent } from '@converge/shared';

export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 12_000_000;
const MAX_EDGE = 8192;
const MAX_COUNT = 512;
const MAX_DOCUMENT_BYTES = 200 * 1024 * 1024;
const supported = ['image/png','image/jpeg','image/webp'] as const;
type Mime = typeof supported[number];
type Asset = {id:string; filename:string; mimeType:Mime; byteSize:number; width:number; height:number; sha256:string; uploadedBy:string; createdAt:string};
const fields = 'id,filename,mime_type AS "mimeType",byte_size AS "byteSize",width,height,sha256,uploaded_by AS "uploadedBy",created_at AS "createdAt"';
const ids=z.object({id:z.uuid()});
const assetIds=ids.extend({assetId:z.uuid()});
const uploadQuery=z.object({name:z.string().trim().min(1).max(180)}).strict();
const listQuery=z.object({offset:z.coerce.number().int().min(0).max(MAX_COUNT).default(0),limit:z.coerce.number().int().min(1).max(100).default(50)}).strict();
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');

function actualMime(input: Buffer): Mime | undefined {
  if (input.length>=8 && input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (input.length>=3 && input[0]===255 && input[1]===216 && input[2]===255) return 'image/jpeg';
  if (input.length>=12 && input.toString('ascii',0,4)==='RIFF' && input.toString('ascii',8,12)==='WEBP') return 'image/webp';
  return undefined;
}

/** Canonical private raster, stripped of embedded metadata and never interpreted as markup.
 * Decode and re-encode the entire image, not just a magic header. Original asset
 * pixels are immutable after ingestion; later edits must be separate attributes.
 */
export async function normalizeAsset(input:Buffer, mime:unknown) {
  if (!Buffer.isBuffer(input) || input.length<1 || input.length>MAX_ASSET_BYTES)
    throw new HttpError(413,'Ảnh phải có dung lượng từ 1 byte đến 8 MB.');
  const format=actualMime(input);
  if (!format || format!==mime) throw new HttpError(415,'Định dạng ảnh không khớp với nội dung tệp.');
  try {
    const image=sharp(input,{limitInputPixels:MAX_PIXELS,failOn:'warning',pages:1});
    const metadata=await image.metadata();
    if (!metadata.width || !metadata.height || metadata.width>MAX_EDGE || metadata.height>MAX_EDGE ||
      metadata.width*metadata.height>MAX_PIXELS || (metadata.pages??1)!==1 ||
      'image/'+metadata.format!==format) throw new Error('Invalid dimensions or format');
    const oriented=image.autoOrient();
    const pipeline=format==='image/png'?oriented.png({compressionLevel:9}):format==='image/jpeg'?oriented.jpeg({quality:94}):oriented.webp({lossless:true});
    const {data,info}=await pipeline.toBuffer({resolveWithObject:true});
    if (data.length>MAX_ASSET_BYTES || info.width>MAX_EDGE || info.height>MAX_EDGE || info.width*info.height>MAX_PIXELS) throw new Error('Canonical output too large');
    return {data,mimeType:format,width:info.width,height:info.height,sha256:digest(data),byteSize:data.length};
  } catch { throw new HttpError(400,'Ảnh bị lỗi, có nhiều khung hoặc vượt giới hạn kích thước.'); }
}

async function lockedRole(tx:Queryable,documentId:string,userId:string) {
  const row=(await tx.query<{role:Role}>('SELECT role FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now()) FOR SHARE',[documentId,userId])).rows[0];
  if(!row) throw new HttpError(404,'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.');
  return row.role;
}

export class AssetStorage {
  private closed=false;
  private constructor(readonly root:string,private readonly temporary:boolean,private readonly lease:string) {}
  static async acquire(root:string,temporary=false){
    await mkdir(root,{recursive:true,mode:0o700});
    const lease=join(root,'.asset-store-lease');
    await mkdir(lease,{mode:0o700}).catch(error=>{if(error?.code==='EEXIST')throw new Error('Asset store already in use or stale lease; stop all writers and verify before manual recovery.');throw error;});
    return new AssetStorage(root,temporary,lease);
  }
  static async create(config:Config) {
    const temporary=config.dataDir==='memory://' && !config.assetDir;
    const root=temporary?await mkdtemp(join(tmpdir(),'converge-assets-')):resolve(config.assetDir??join(config.dataDir,'..','assets'));
    return AssetStorage.acquire(root,temporary);
  }
  private path(id:string) {
    // Never accept a storage key or a filename from the network.
    if (!z.uuid().safeParse(id).success) throw new Error('Invalid internal asset ID');
    return join(this.root,id+'.bin');
  }
  async put(id:string,bytes:Buffer) {
    if(process.env.CONVERGE_DISABLE_ASSET_WRITES==='1'){
      throw new HttpError(403,'Bản demo miễn phí đang tắt lưu ảnh trong tài liệu.');
    }
    const dest=this.path(id), staging=dest+'.'+randomUUID()+'.tmp';
    const handle=await open(staging,'wx',0o600);
    try {await handle.writeFile(bytes);await handle.sync();}
    finally {await handle.close();}
    // New UUID for each record; same-filesystem rename, file complete before DB commit.
    await rename(staging,dest);
    // POSIX durability for the directory entry; Windows does not allow opening directories this way.
    if(process.platform!=='win32'){
      const directory=await open(this.root,'r');
      try {await directory.sync();} finally {await directory.close();}
    }
  }
  async get(asset:Pick<Asset,'id'|'byteSize'|'sha256'>) {
    try {
      const path=this.path(asset.id), info=await stat(path);
      if(!info.isFile() || info.size!==asset.byteSize || info.size>MAX_ASSET_BYTES) throw new Error('Missing or corrupt asset');
      const data=await readFile(path);
      if(data.length!==asset.byteSize || digest(data)!==asset.sha256) throw new Error('Asset checksum mismatch');
      return data;
    } catch {throw new HttpError(410,'Ảnh không còn trong kho lưu trữ hoặc dữ liệu ảnh bị lỗi.');}
  }
  async inventory(){
    const files=await readdir(this.root,{withFileTypes:true});
    return files.filter(f=>f.isFile()&&/^[0-9a-f-]{36}\.bin$/.test(f.name)&&z.uuid().safeParse(f.name.slice(0,-4)).success).map(f=>f.name.slice(0,-4));
  }
  async quarantine(id:string,cutoff:number){
    const path=this.path(id),info=await lstat(path);
    if(!info.isFile()||info.mtimeMs>cutoff)return false;
    const folder=join(this.root,'quarantine');await mkdir(folder,{recursive:true,mode:0o700});
    await rename(path,join(folder,id+'.'+Date.now()+'.'+randomUUID()+'.bin'));
    return true;
  }
  async purgeQuarantine(protectedIds:Set<string>,cutoff:number,apply:boolean){
    const folder=join(this.root,'quarantine');
    const files=await readdir(folder,{withFileTypes:true}).catch(error=>{if(error?.code==='ENOENT')return [];throw error;});
    const eligible:string[]=[];
    for(const file of files){
      const match=file.name.match(/^([0-9a-f-]{36})\.(\d{13})\.([0-9a-f-]{36})\.bin$/);
      if(!file.isFile()||!match||!z.uuid().safeParse(match[1]).success||!z.uuid().safeParse(match[3]).success||protectedIds.has(match[1]!)||Number(match[2])>cutoff)continue;
      eligible.push(file.name);
      if(apply)await rm(join(folder,file.name),{force:false});
    }
    return eligible;
  }
  async close(){if(this.closed)return;this.closed=true;if(this.temporary)await rm(this.root,{recursive:true,force:true});else await rm(this.lease,{recursive:true,force:true});}
}

/** Scope validation is separate from schema validation: a syntactically valid UUID
 * cannot grant access to another document. Assets are never automatically deleted. */
export async function assertDocumentAssets(tx:Queryable,documentId:string,content:DocumentContent) {
  if(listPendingAssetReferences(content).length)throw new HttpError(400,'Ảnh ngoại tuyến chưa được máy chủ xác nhận.');
  const refs=listAssetReferences(content);
  if(!refs.length)return;
  if(refs.some(ref=>ref.assetDocumentId!==documentId))throw new HttpError(400,'Ảnh thuộc tài liệu khác. Hãy tải ảnh vào tài liệu này.');
  const ids=refs.map(ref=>ref.assetId);
  const rows=(await tx.query<{id:string}>('SELECT id FROM document_assets WHERE document_id=$1 AND id=ANY($2::text[])',[documentId,ids])).rows;
  if(rows.length!==ids.length)throw new HttpError(400,'Tham chiếu ảnh không tồn tại trong tài liệu.');
}

/** Copy assets into the new document under new IDs. The caller inserts the new
 * document in the same DB transaction before invoking this function. */
export async function copyDocumentAssets(tx:Queryable,storage:AssetStorage,sourceId:string,targetId:string,actorId:string,content:DocumentContent) {
  await assertDocumentAssets(tx,sourceId,content);
  const copies=new Map<string,string>();
  for(const ref of listAssetReferences(content)){
    const source=(await tx.query<Asset>('SELECT '+fields+' FROM document_assets WHERE document_id=$1 AND id=$2',[sourceId,ref.assetId])).rows[0]!;
    const bytes=await storage.get(source), id=randomUUID();
    await storage.put(id,bytes);
    await tx.query('INSERT INTO document_assets(id,document_id,uploaded_by,sha256,filename,mime_type,byte_size,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,targetId,actorId,source.sha256,source.filename,source.mimeType,source.byteSize,source.width,source.height]);
    copies.set(source.id,id);
  }
  const clone=structuredClone(content);
  function remap(node:DocumentContent){
    const ref=node.type==='embeddedImage'||node.type==='inlineImage'?assetReference(node.attrs):null;
    if(ref)node.attrs={...node.attrs,assetId:copies.get(ref.assetId)!,assetDocumentId:targetId};
    node.content?.forEach(remap);
  }
  remap(clone);
  return clone;
}

/** Import-only namespace. Client IDs are ephemeral tokens, never storage keys.
 * Validate and decode all payloads before inserting any document or asset rows. */
export const importAssetEnvelope=z.object({
 scope:z.string().refine(isAssetId),
 images:z.array(z.object({id:z.string().refine(isAssetId),filename:z.string().min(1).max(180),mime:z.enum(supported),base64:z.string().min(4).max(Math.ceil(MAX_ASSET_BYTES/3)*4)}).strict()).min(1).max(30)
}).strict();
export async function prepareImportedAssets(envelope:z.infer<typeof importAssetEnvelope>|undefined,contents:DocumentContent[]){
 const refs=contents.flatMap(listAssetReferences);
 if(contents.some(c=>listPendingAssetReferences(c).length))throw new HttpError(400,'Không nhập tham chiếu ảnh ngoại tuyến.');
 if(!envelope){if(refs.length)throw new HttpError(400,'Không được tham chiếu kho ảnh của tài liệu khác.');return undefined;}
 const ids=new Set(envelope.images.map(i=>i.id));
 if(ids.size!==envelope.images.length||refs.some(r=>r.assetDocumentId!==envelope.scope||!ids.has(r.assetId))||[...ids].some(id=>!refs.some(r=>r.assetId===id)))throw new HttpError(400,'Tham chiếu ảnh nhập không khớp gói dữ liệu.');
 if(envelope.images.reduce((n,i)=>n+i.base64.length,0)>Math.ceil(10_000_000/3)*4+120)throw new HttpError(413,'Tổng ảnh nhập vượt 10 MB.');
 const prepared=[];
 for(const item of envelope.images){
  const bytes=Buffer.from(item.base64,'base64');
  if(bytes.toString('base64')!==item.base64)throw new HttpError(400,'Dữ liệu ảnh nhập không hợp lệ.');
  const raster=await normalizeAsset(bytes,item.mime);
  prepared.push({token:item.id,filename:item.filename.replace(/[\u0000-\u001f\u007f/\\]/g,'_'),raster});
  if(prepared.reduce((n,i)=>n+i.raster.byteSize,0)>MAX_DOCUMENT_BYTES)throw new HttpError(413,'Kho ảnh của tài liệu vượt giới hạn.');
 }
 return prepared;
}
export async function persistImportedAssets(tx:Queryable,storage:AssetStorage,documentId:string,userId:string,prepared:NonNullable<Awaited<ReturnType<typeof prepareImportedAssets>>>,contents:DocumentContent[]){
 const byHash=new Map<string,string>(),byToken=new Map<string,string>();
 for(const {token,filename,raster} of prepared){
  let id=byHash.get(raster.sha256);
  if(!id){
   id=randomUUID();await storage.put(id,raster.data);
   await tx.query('INSERT INTO document_assets(id,document_id,uploaded_by,sha256,filename,mime_type,byte_size,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,documentId,userId,raster.sha256,filename,raster.mimeType,raster.byteSize,raster.width,raster.height]);
   byHash.set(raster.sha256,id);
  }
  byToken.set(token,id);
 }
 return contents.map(content=>{
  const copy=structuredClone(content);
  function remap(node:DocumentContent){
   const ref=assetReference(node.attrs);
   if((node.type==='inlineImage'||node.type==='embeddedImage')&&ref){
    const id=byToken.get(ref.assetId);if(!id)throw new HttpError(400,'Thiếu ảnh nhập.');
    node.attrs={...node.attrs,assetId:id,assetDocumentId:documentId,assetPending:null};
   }
   node.content?.forEach(remap);
  }
  remap(copy);return copy;
 });
}

export function registerAssetRoutes(app:FastifyInstance,db:Database,storage:AssetStorage) {
  app.addContentTypeParser([...supported],{parseAs:'buffer',bodyLimit:MAX_ASSET_BYTES},(_request,body,done)=>done(null,body));
  const route='/api/documents/:id/assets';
  async function persist(request:FastifyRequest,id:string,filename:string,raster:Awaited<ReturnType<typeof normalizeAsset>>){
    return db.transaction(async tx=>{
      // Serializes dedup, quota and writes in this document. Recheck session/ACL
      // after potentially slow decoding. Member removal cannot race this commit.
      const doc=(await tx.query('SELECT id FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!doc) throw new HttpError(404,'Không tìm thấy tài liệu.');
      const actor=await currentUser(tx,request);
      requireWrite(await lockedRole(tx,id,actor.id));
      const existing=(await tx.query<Asset>('SELECT '+fields+' FROM document_assets WHERE document_id=$1 AND sha256=$2',[id,raster.sha256])).rows[0];
      if(existing) {
        // A retry never acknowledges a missing file as a successful upload.
        await storage.get(existing);
        return {asset:existing,created:false};
      }
      const usage=(await tx.query<{n:string|number;bytes:string|number}>('SELECT count(*) AS n,coalesce(sum(byte_size),0) AS bytes FROM document_assets WHERE document_id=$1',[id])).rows[0]!;
      if(Number(usage.n)>=MAX_COUNT || Number(usage.bytes)+raster.byteSize>MAX_DOCUMENT_BYTES) throw new HttpError(413,'Kho ảnh của tài liệu đã đạt giới hạn.');
      const assetId=randomUUID();
      // No destructive rollback: a crash/unknown commit can leave an orphan,
      // but cannot acknowledge metadata referencing an unwritten file.
      await storage.put(assetId,raster.data);
      const asset=(await tx.query<Asset>('INSERT INTO document_assets(id,document_id,uploaded_by,sha256,filename,mime_type,byte_size,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING '+fields,[assetId,id,actor.id,raster.sha256,filename,raster.mimeType,raster.byteSize,raster.width,raster.height])).rows[0]!;
      return {asset,created:true};
    });
  }
  app.post(route,{bodyLimit:MAX_ASSET_BYTES,config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async(request,reply)=>{
    const {id}=ids.parse(request.params);
    const user=await currentUser(db,request);
    requireWrite(await documentRole(db,id,user.id));
    const {name}=uploadQuery.parse(request.query);
    const filename=name.replace(/[\u0000-\u001f\u007f/\\]/g,'_').trim();
    const raster=await normalizeAsset(request.body as Buffer,request.headers['content-type']);
    const result=await persist(request,id,filename,raster);
    return reply.code(result.created?201:200).send(result);
  });
  app.post(route+'/from-url',{bodyLimit:4096,config:{rateLimit:{max:6,timeWindow:'1 minute'}}},async(request,reply)=>{
    const {id}=ids.parse(request.params);
    const user=await currentUser(db,request);
    requireWrite(await documentRole(db,id,user.id));
    const {url}=z.object({url:z.string().min(1).max(2048)}).strict().parse(request.body);
    const remote=await downloadAssetUrl(url);
    const raster=await normalizeAsset(remote.bytes,remote.mime);
    const result=await persist(request,id,remote.filename,raster);
    return reply.code(result.created?201:200).send(result);
  });
  app.get(route,async request=>{
    const {id}=ids.parse(request.params),user=await currentUser(db,request),{offset,limit}=listQuery.parse(request.query);
    // Join the verified membership in the same query so no listing uses a stale role.
    await documentRole(db,id,user.id);
    const rows=(await db.query<Asset>('SELECT '+fields+' FROM document_assets a WHERE document_id=$1 AND EXISTS(SELECT 1 FROM document_members m WHERE m.document_id=a.document_id AND m.user_id=$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now())) ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4',[id,user.id,limit+1,offset])).rows;
    return {assets:rows.slice(0,limit),nextOffset:rows.length>limit?offset+limit:null};
  });
  // Large documents legitimately burst immutable raster reads during render/export.
  // Keep a separate, bounded per-verified-user (or unauthenticated IP) budget;
  // do not consume the mutation/control API budget or bypass membership checks.
  app.get(route+'/:assetId',{config:{rateLimit:{max:240,timeWindow:'1 minute'}}},async(request,reply)=>{
    const {id,assetId}=assetIds.parse(request.params),user=await currentUser(db,request);
    const asset=(await db.query<Asset>('SELECT '+fields+' FROM document_assets a WHERE document_id=$1 AND id=$2 AND EXISTS(SELECT 1 FROM document_members m WHERE m.document_id=a.document_id AND m.user_id=$3 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()))',[id,assetId,user.id])).rows[0];
    if(!asset) throw new HttpError(404,'Không tìm thấy ảnh hoặc bạn không có quyền truy cập.');
    const data=await storage.get(asset);
    return reply.type(asset.mimeType).header('Content-Disposition','inline').header('Cross-Origin-Resource-Policy','same-origin').header('Cache-Control','private, no-store').header('X-Asset-SHA256',asset.sha256).send(data);
  });
}
