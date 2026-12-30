import { randomBytes, randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import {readContent,validateContent,assetReference,isSafeEmbeddedImage,type DocumentContent} from '@converge/shared';
import {binary} from './database.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database, Queryable } from './database.js';
import type { Collaboration } from './collaboration.js';
import { currentUser, documentPermissions, documentRole, hashToken, HttpError, requireOwner } from './security.js';

const role=z.enum(['viewer','commenter','editor']);
const ids=z.object({id:z.uuid()});
const root='/api/documents/:id';
export async function lockOwner(tx:Queryable,id:string,userId:string){
  const doc=(await tx.query<{owner_id:string}>('SELECT owner_id FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!doc)throw new HttpError(404,'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.');
  requireOwner(await documentRole(tx,id,userId));
  if(doc.owner_id!==userId)throw new HttpError(403,'Quyền sở hữu đã thay đổi.');
}
export function registerSharingRoutes(app:FastifyInstance,db:Database,collaboration:Collaboration){
  app.get(root+'/permissions',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    return {permissions:await documentPermissions(db,id,user.id)};
  });
  app.put(root+'/sharing/policy',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({download:z.boolean(),print:z.boolean(),copy:z.boolean(),editorsCanShare:z.boolean()}).strict().parse(request.body);
    await db.transaction(async tx=>{await lockOwner(tx,id,user.id);await tx.query('UPDATE documents SET allow_download=$2,allow_print=$3,allow_copy=$4,editors_can_share=$5 WHERE id=$1',[id,body.download,body.print,body.copy,body.editorsCanShare]);});
    return {ok:true};
  });
  app.get(root+'/sharing',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    requireOwner(await documentRole(db,id,user.id));
    const row=(await db.query<{link_role:string|null;link_public_read:boolean;allow_download:boolean;allow_print:boolean;allow_copy:boolean;editors_can_share:boolean}>('SELECT link_role,link_public_read,allow_download,allow_print,allow_copy,editors_can_share FROM documents WHERE id=$1',[id])).rows[0]!;
    const requests=(await db.query('SELECT r.id,r.user_id AS "userId",u.name,u.email,r.requested_role AS role,r.message,r.created_at AS "createdAt" FROM document_access_requests r JOIN users u ON u.id=r.user_id WHERE r.document_id=$1 AND r.status=\'pending\' ORDER BY r.created_at',[id])).rows;
    return {linkRole:row.link_role,publicRead:row.link_public_read,requests,policy:{download:row.allow_download,print:row.allow_print,copy:row.allow_copy,editorsCanShare:row.editors_can_share}};
  });
  // Bearer token is returned only at creation/rotation; DB retains its hash.
  // Rotate or restrict revokes all memberships granted by the old link.
  app.put(root+'/sharing/link',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const {linkRole,publicRead}=z.object({linkRole:role.nullable(),publicRead:z.boolean().default(false)}).strict().refine(v=>!v.publicRead||v.linkRole==='viewer',{message:'Truy cập ẩn danh chỉ được cấp quyền xem.'}).parse(request.body);
    const token=linkRole?randomBytes(32).toString('base64url'):null;
    const removed=await db.transaction(async tx=>{
      await lockOwner(tx,id,user.id);
      await tx.query('UPDATE documents SET link_role=$2,link_token_hash=$3,link_public_read=$4 WHERE id=$1',[id,linkRole,token?hashToken(token):null,publicRead]);
      return (await tx.query<{user_id:string}>("DELETE FROM document_members WHERE document_id=$1 AND grant_source='link' RETURNING user_id",[id])).rows;
    });
    for(const member of removed)collaboration.revoke(id,member.user_id);
    await collaboration.refreshPresence(id);
    return {linkRole,token,publicRead};
  });
  app.post(root+'/sharing/public-read',async(request,reply)=>{
    const {id}=ids.parse(request.params);
    const {token}=z.object({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict().parse(request.body);
    // A single SQL statement checks the capability and reads only the main branch.
    const row=(await db.query<{title:string;state:Uint8Array;revision:number;allow_copy:boolean;allow_print:boolean}>("SELECT d.title,b.state,b.revision,d.allow_copy,d.allow_print FROM documents d JOIN branches b ON b.document_id=d.id AND b.is_main=true WHERE d.id=$1 AND d.link_public_read=true AND d.link_role='viewer' AND d.link_token_hash=$2",[id,hashToken(token)])).rows[0];
    if(!row)throw new HttpError(404,'Liên kết công khai không còn hiệu lực.');
    const doc=new Y.Doc();try{Y.applyUpdate(doc,binary(row.state));
      // Do not disclose private asset identifiers, URLs, member identities,
      // branch history or any other authenticated resource through a capability.
      const sanitize=(node:DocumentContent):DocumentContent=>{
        if((node.type==='embeddedImage'||node.type==='inlineImage')&&(assetReference(node.attrs)||!isSafeEmbeddedImage(node.attrs?.src))){const text:DocumentContent={type:'text',text:'[Hình ảnh cần đăng nhập]'};return node.type==='inlineImage'?text:{type:'paragraph',content:[text]};}
        return {...node,...node.content?{content:node.content.map(sanitize)}:{}};
      };
      reply.header('Referrer-Policy','no-referrer');return {title:row.title,revision:row.revision,content:sanitize(validateContent(readContent(doc))),permissions:{copy:row.allow_copy,print:row.allow_print}};
    }finally{doc.destroy();}
  });
  app.post(root+'/sharing/redeem',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const {token}=z.object({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict().parse(request.body);
    const result=await db.transaction(async tx=>{
      const doc=(await tx.query<{link_role:string|null;link_token_hash:string|null}>('SELECT link_role,link_token_hash FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!doc?.link_role||doc.link_token_hash!==hashToken(token))throw new HttpError(404,'Liên kết không còn hiệu lực.');
      if((await tx.query('SELECT 1 FROM document_link_blocks WHERE document_id=$1 AND user_id=$2',[id,user.id])).rows.length)throw new HttpError(404,'Liên kết không còn hiệu lực.');
      if((await tx.query('SELECT 1 FROM document_members WHERE document_id=$1 AND user_id=$2 AND access_expires_at<=now()',[id,user.id])).rows.length)throw new HttpError(404,'Quyền truy cập đã hết hạn.');
      // Explicit membership always takes precedence, including a lower role.
      return (await tx.query<{role:string}>(`INSERT INTO document_members(document_id,user_id,role,grant_source)
        VALUES($1,$2,$3,'link') ON CONFLICT(document_id,user_id) DO UPDATE SET role=document_members.role RETURNING role`,[id,user.id,doc.link_role])).rows[0]!;
    });
    await collaboration.refreshPresence(id);
    return result;
  });
  app.post(root+'/access-requests',async(request,reply)=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({role,message:z.string().trim().max(500).default('')}).strict().parse(request.body);
    await db.transaction(async tx=>{
      const doc=(await tx.query('SELECT id FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!doc)return;
      const existing=(await tx.query('SELECT 1 FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now())',[id,user.id])).rows[0];
      if(existing)return;
      await tx.query(`INSERT INTO document_access_requests(id,document_id,user_id,requested_role,message,status)
        VALUES($1,$2,$3,$4,$5,'pending') ON CONFLICT(document_id,user_id) DO UPDATE
        SET requested_role=EXCLUDED.requested_role,message=EXCLUDED.message,status='pending',created_at=now()`,[randomUUID(),id,user.id,body.role,body.message]);
    });
    // Do not reveal document existence to an outsider.
    return reply.code(202).send({ok:true});
  });
  app.post(root+'/access-requests/:requestId/decide',async request=>{
    const user=await currentUser(db,request),p=ids.extend({requestId:z.uuid()}).parse(request.params);
    const body=z.discriminatedUnion('action',[z.object({action:z.literal('deny')}).strict(),z.object({action:z.literal('approve'),role}).strict()]).parse(request.body);
    const granted=await db.transaction(async tx=>{
      await lockOwner(tx,p.id,user.id);
      const row=(await tx.query<{user_id:string;status:string}>('SELECT user_id,status FROM document_access_requests WHERE id=$1 AND document_id=$2 FOR UPDATE',[p.requestId,p.id])).rows[0];
      if(!row||row.status!=='pending')throw new HttpError(409,'Yêu cầu không còn chờ xử lý.');
      if(body.action==='approve'){await tx.query("INSERT INTO document_members(document_id,user_id,role,grant_source) VALUES($1,$2,$3,'direct') ON CONFLICT(document_id,user_id) DO UPDATE SET role=EXCLUDED.role,grant_source='direct',access_expires_at=NULL WHERE document_members.access_expires_at<=now()",[p.id,row.user_id,body.role]);await tx.query('DELETE FROM document_link_blocks WHERE document_id=$1 AND user_id=$2',[p.id,row.user_id]);}
      await tx.query('UPDATE document_access_requests SET status=$2 WHERE id=$1',[p.requestId,body.action==='approve'?'approved':'denied']);
      return body.action==='approve'?row.user_id:null;
    });
    if(granted)await collaboration.refreshPresence(p.id);
    return {ok:true};
  });
  app.post(root+'/ownership-transfer',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({userId:z.uuid()}).strict().parse(request.body);
    await db.transaction(async tx=>{
      await lockOwner(tx,id,user.id);
      if(body.userId===user.id)throw new HttpError(400,'Bạn đã là chủ tài liệu.');
      const member=(await tx.query<{role:string}>("SELECT role FROM document_members WHERE document_id=$1 AND user_id=$2 AND grant_source='direct' AND (access_expires_at IS NULL OR access_expires_at>now()) FOR UPDATE",[id,body.userId])).rows[0];
      if(!member||member.role!=='editor')throw new HttpError(400,'Chỉ chuyển quyền cho thành viên Editor được mời trực tiếp.');
      await tx.query('UPDATE documents SET transfer_to=$2 WHERE id=$1',[id,body.userId]);
    });
    return {ok:true};
  });
  app.get(root+'/ownership-transfer',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const role=await documentRole(db,id,user.id);
    const doc=(await db.query<{owner_id:string;transfer_to:string|null}>('SELECT owner_id,transfer_to FROM documents WHERE id=$1',[id])).rows[0]!;
    return {pending:doc.transfer_to===user.id||role==='owner'?doc.transfer_to:null};
  });
  app.post(root+'/ownership-transfer/decide',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const {accept}=z.object({accept:z.boolean()}).strict().parse(request.body);
    const changed=await db.transaction(async tx=>{
      const doc=(await tx.query<{owner_id:string;transfer_to:string|null}>('SELECT owner_id,transfer_to FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!doc||doc.transfer_to!==user.id)throw new HttpError(404,'Không có lời mời chuyển quyền.');
      const member=await documentRole(tx,id,user.id);
      if(member!=='editor')throw new HttpError(409,'Quyền người nhận đã thay đổi.');
      if(accept){
        await tx.query("UPDATE document_members SET role='editor' WHERE document_id=$1 AND user_id=$2 AND role='owner'",[id,doc.owner_id]);
        await tx.query("UPDATE document_members SET role='owner',grant_source='direct',access_expires_at=NULL WHERE document_id=$1 AND user_id=$2",[id,user.id]);
        await tx.query('UPDATE documents SET owner_id=$2,transfer_to=NULL WHERE id=$1',[id,user.id]);
        return doc.owner_id;
      }
      await tx.query('UPDATE documents SET transfer_to=NULL WHERE id=$1',[id]);return null;
    });
    if(changed){collaboration.revoke(id,changed,true);collaboration.revoke(id,user.id,true);await collaboration.refreshPresence(id);}
    return {ok:true};
  });
  app.delete(root+'/ownership-transfer',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    await db.transaction(async tx=>{await lockOwner(tx,id,user.id);await tx.query('UPDATE documents SET transfer_to=NULL WHERE id=$1',[id]);});
    return {ok:true};
  });
}
