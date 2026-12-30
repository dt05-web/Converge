import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {Database,Queryable} from './database.js';
import {currentUser,HttpError} from './security.js';

export const folderId=z.string().regex(/^(?:[a-f0-9-]{36}|legacy-[a-f0-9]{32})$/);
const name=z.string().trim().min(1).max(80).refine(v=>!/[\x00-\x1f]/.test(v));
type Folder={id:string;parentId:string|null;name:string;favorite:boolean;trashedAt:string|null;revision:number};
const fields='id,parent_id AS "parentId",name,favorite,trashed_at AS "trashedAt",revision';
export async function lockOrganization(tx:Queryable,userId:string){
  await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
}
async function folders(tx:Queryable,userId:string){
  return (await tx.query<Folder>('SELECT '+fields+' FROM personal_folders WHERE user_id=$1 ORDER BY name,id',[userId])).rows;
}
function get(list:Folder[],id:string):Folder{
  const item=list.find(f=>f.id===id);if(!item)throw new HttpError(404,'Không tìm thấy thư mục.');return item;
}
function ancestors(list:Folder[],id:string|null){
  const seen=new Set<string>();const result:Folder[]=[];
  while(id){if(seen.has(id)||result.length>=32)throw new HttpError(409,'Cấu trúc thư mục không hợp lệ hoặc quá sâu.');seen.add(id);const f=get(list,id);result.push(f);id=f.parentId;}
  return result;
}
function active(list:Folder[],id:string|null){
  if(ancestors(list,id).some(f=>f.trashedAt))throw new HttpError(409,'Thư mục nằm trong thùng rác.');
}
function unique(list:Folder[],parent:string|null,title:string,except?:string){
  if(list.some(f=>f.id!==except&&f.parentId===parent&&f.name.toLocaleLowerCase('vi')===title.toLocaleLowerCase('vi')&&!f.trashedAt))throw new HttpError(409,'Tên thư mục đã tồn tại.');
}
export async function assignFolder(tx:Queryable,userId:string,documentId:string,id:string){
  const list=await folders(tx,userId);active(list,id);const folder=get(list,id);
  await tx.query('UPDATE document_members SET folder_id=$3,folder_name=$4,organization_revision=organization_revision+1 WHERE document_id=$1 AND user_id=$2',[documentId,userId,id,folder.name]);
}
export async function legacyFolder(tx:Queryable,userId:string,title:string){
  if(!title)return null;
  const list=await folders(tx,userId);
  const existing=list.find(f=>!f.parentId&&!f.trashedAt&&f.name.toLocaleLowerCase('vi')===title.toLocaleLowerCase('vi'));
  if(existing)return existing.id;
  const id=randomUUID();await tx.query('INSERT INTO personal_folders(id,user_id,name) VALUES($1,$2,$3)',[id,userId,title]);return id;
}
export function registerFolderRoutes(app:FastifyInstance,db:Database){
  app.get('/api/folders',async request=>{const user=await currentUser(db,request);return {folders:await folders(db,user.id)};});
  app.post('/api/folders',async(request,reply)=>{
    const user=await currentUser(db,request),body=z.object({name,parentId:folderId.nullable().default(null)}).strict().parse(request.body);
    const folder=await db.transaction(async tx=>{
      await lockOrganization(tx,user.id);const list=await folders(tx,user.id);active(list,body.parentId);unique(list,body.parentId,body.name);
      if(list.length>=1000||ancestors(list,body.parentId).length>=31)throw new HttpError(400,'Vượt giới hạn thư mục.');
      return (await tx.query<Folder>('INSERT INTO personal_folders(id,user_id,parent_id,name) VALUES($1,$2,$3,$4) RETURNING '+fields,[randomUUID(),user.id,body.parentId,body.name])).rows[0];
    });return reply.code(201).send({folder});
  });
  app.patch('/api/folders/:id',async request=>{
    const user=await currentUser(db,request),{id}=z.object({id:folderId}).parse(request.params);
    const body=z.object({expectedRevision:z.number().int().nonnegative(),name:name.optional(),parentId:folderId.nullable().optional(),favorite:z.boolean().optional(),trashed:z.boolean().optional()}).strict().refine(v=>Object.keys(v).length>1).parse(request.body);
    const folder=await db.transaction(async tx=>{
      await lockOrganization(tx,user.id);const list=await folders(tx,user.id),old=get(list,id);
      if(old.revision!==body.expectedRevision)throw new HttpError(409,'Thư mục vừa thay đổi. Hãy tải lại.');
      const parent=body.parentId===undefined?old.parentId:body.parentId,title=body.name??old.name;
      const chain=ancestors(list,parent);if(chain.some(f=>f.id===id))throw new HttpError(409,'Không thể đưa thư mục vào chính nó hoặc thư mục con.');
      if(body.trashed!==true){active(list,parent);if(body.trashed===false||!old.trashedAt)unique(list,parent,title,id);}
      if(body.parentId!==undefined){
        const depth=(f:Folder):number=>ancestors(list,f.id).findIndex(a=>a.id===id);
        if(chain.length+1+Math.max(0,...list.map(depth))>32)throw new HttpError(400,'Vượt độ sâu thư mục.');
      }
      return (await tx.query<Folder>('UPDATE personal_folders SET parent_id=$3,name=$4,favorite=COALESCE($5,favorite),trashed_at=CASE WHEN $6::boolean IS TRUE THEN COALESCE(trashed_at,now()) WHEN $6::boolean IS FALSE THEN NULL ELSE trashed_at END,revision=revision+1 WHERE id=$1 AND user_id=$2 RETURNING '+fields,[id,user.id,parent,title,body.favorite??null,body.trashed??null])).rows[0];
    });return {folder};
  });
  app.post('/api/folders/organize-documents',async request=>{
    const user=await currentUser(db,request);
    const body=z.object({action:z.enum(['favorite','unfavorite','trash','restore']),documents:z.array(z.object({id:z.uuid(),expectedRevision:z.number().int().nonnegative()}).strict()).min(1).max(100)}).strict().parse(request.body);
    if(new Set(body.documents.map(d=>d.id)).size!==body.documents.length)throw new HttpError(400,'Tài liệu bị trùng.');
    await db.transaction(async tx=>{
      await lockOrganization(tx,user.id);
      for(const doc of body.documents){
        const row=(await tx.query<{organization_revision:number}>('SELECT organization_revision FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now()) FOR UPDATE',[doc.id,user.id])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy tài liệu.');
        if(row.organization_revision!==doc.expectedRevision)throw new HttpError(409,'Tài liệu đã thay đổi. Hãy tải lại.');
        const favorite=body.action==='favorite'?true:body.action==='unfavorite'?false:null,trash=body.action==='trash'?true:body.action==='restore'?false:null;
        await tx.query(`UPDATE document_members SET favorite=COALESCE($3,favorite),trashed_at=CASE WHEN $4::boolean IS TRUE THEN COALESCE(trashed_at,now()) WHEN $4::boolean IS FALSE THEN NULL ELSE trashed_at END,organization_revision=organization_revision+1 WHERE document_id=$1 AND user_id=$2`,[doc.id,user.id,favorite,trash]);
      }
    });return {ok:true};
  });
  app.post('/api/folders/move-documents',async request=>{
    const user=await currentUser(db,request);
    const body=z.object({folderId:folderId.nullable(),documents:z.array(z.object({id:z.uuid(),expectedRevision:z.number().int().nonnegative()}).strict()).min(1).max(100)}).strict().parse(request.body);
    if(new Set(body.documents.map(d=>d.id)).size!==body.documents.length)throw new HttpError(400,'Tài liệu bị trùng.');
    await db.transaction(async tx=>{
      await lockOrganization(tx,user.id);const list=await folders(tx,user.id);active(list,body.folderId);
      const title=body.folderId?get(list,body.folderId).name:'';
      for(const doc of body.documents){
        const row=(await tx.query<{organization_revision:number}>('SELECT organization_revision FROM document_members WHERE document_id=$1 AND user_id=$2 AND trashed_at IS NULL AND (access_expires_at IS NULL OR access_expires_at>now()) FOR UPDATE',[doc.id,user.id])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy tài liệu.');
        if(row.organization_revision!==doc.expectedRevision)throw new HttpError(409,'Vị trí tài liệu đã thay đổi. Hãy tải lại.');
        await tx.query('UPDATE document_members SET folder_id=$3,folder_name=$4,organization_revision=organization_revision+1 WHERE document_id=$1 AND user_id=$2',[doc.id,user.id,body.folderId,title]);
      }
    });return {ok:true};
  });
}
