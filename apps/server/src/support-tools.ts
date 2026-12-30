import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {validateExtensionManifest} from '@converge/shared';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {binary,type Database,type Queryable} from './database.js';
import {currentUser,documentRole,documentPermissions,requireWrite,HttpError} from './security.js';

const extensions=['research-outline','review-checklist'] as const;
const ids=z.object({id:z.uuid()});
const attachmentIds=ids.extend({attachmentId:z.uuid()});
const fields='id,filename,mime_type AS "mimeType",byte_size AS "byteSize",sha256,created_at AS "createdAt"';
type Attachment={id:string;filename:string;mimeType:string;byteSize:number;sha256:string;createdAt:string};
export function registerSupportTools(app:FastifyInstance,db:Database){
 const route='/api/documents/:id/attachments';
 async function guard(tx:Queryable,request:FastifyRequest,id:string,write=false){
  const actor=await currentUser(tx,request);
  const locked=await tx.query('SELECT id FROM documents WHERE id=$1 FOR '+(write?'UPDATE':'SHARE'),[id]);
  if(!locked.rows.length)throw new HttpError(404,'Không tìm thấy tài liệu.');
  const member=await tx.query('SELECT role FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now()) FOR SHARE',[id,actor.id]);
  if(!member.rows.length)throw new HttpError(404,'Không tìm thấy tài liệu.');
  const role=await documentRole(tx,id,actor.id);if(write)requireWrite(role);
  return {actor,role};
 }
 app.get(route,async request=>{const {id}=ids.parse(request.params);return db.transaction(async tx=>{
  await guard(tx,request,id);return {attachments:(await tx.query<Attachment>('SELECT '+fields+' FROM document_attachments WHERE document_id=$1 ORDER BY created_at,id',[id])).rows};
 });});
 app.post(route,{bodyLimit:1450000,config:{rateLimit:{max:15,timeWindow:'1 minute'}}},async(request,reply)=>{
  const {id}=ids.parse(request.params),body=z.object({filename:z.string().trim().min(1).max(180),mimeType:z.enum(['application/pdf','text/plain']),base64:z.string().min(4).max(1398104).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict().parse(request.body);
  const filename=body.filename.replace(/[\u0000-\u001f\u007f/\\]/g,'_'),data=Buffer.from(body.base64,'base64');
  if(!data.length||data.length>1048576||data.toString('base64')!==body.base64)throw new HttpError(400,'Tệp không hợp lệ hoặc lớn hơn 1 MB.');
  if(body.mimeType==='application/pdf'){
   if(!filename.toLowerCase().endsWith('.pdf')||data.subarray(0,5).toString()!=='%PDF-')throw new HttpError(415,'Tệp PDF không hợp lệ.');
  }else{
   if(!filename.toLowerCase().endsWith('.txt'))throw new HttpError(415,'Chỉ hỗ trợ TXT UTF-8.');
   try{const decoded=new TextDecoder('utf-8',{fatal:true}).decode(data);if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(decoded))throw new Error();}catch{throw new HttpError(415,'Chỉ hỗ trợ TXT UTF-8 hợp lệ.');}
  }
  const sha=createHash('sha256').update(data).digest('hex');
  const result=await db.transaction(async tx=>{
   const {actor}=await guard(tx,request,id,true);
   const existing=(await tx.query<Attachment>('SELECT '+fields+' FROM document_attachments WHERE document_id=$1 AND sha256=$2',[id,sha])).rows[0];
   if(existing)return {attachment:existing,created:false};
   const usage=(await tx.query<{n:number;bytes:number}>('SELECT count(*) AS n,coalesce(sum(byte_size),0) AS bytes FROM document_attachments WHERE document_id=$1',[id])).rows[0]!;
   if(Number(usage.n)>=10||Number(usage.bytes)+data.length>10485760)throw new HttpError(413,'Tối đa 10 tệp, mỗi tệp 1 MB.');
   const attachment=(await tx.query<Attachment>('INSERT INTO document_attachments(id,document_id,uploader_id,filename,mime_type,byte_size,sha256,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING '+fields,[randomUUID(),id,actor.id,filename,body.mimeType,data.length,sha,data])).rows[0]!;
   return {attachment,created:true};
  });return reply.code(result.created?201:200).send(result);
 });
 app.get(route+'/:attachmentId',async(request,reply)=>{
  const {id,attachmentId}=attachmentIds.parse(request.params);
  const asset=await db.transaction(async tx=>{
   const {actor}=await guard(tx,request,id);
   if(!(await documentPermissions(tx,id,actor.id)).download)throw new HttpError(403,'Chủ tài liệu không cho phép tải xuống.');
   const row=(await tx.query<Attachment&{data:unknown}>('SELECT '+fields+',data FROM document_attachments WHERE document_id=$1 AND id=$2',[id,attachmentId])).rows[0];
   if(!row)throw new HttpError(404,'Không tìm thấy tệp.');
   return row;
  });
  return reply.type('application/octet-stream').header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(asset.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))).header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff').send(Buffer.from(binary(asset.data)));
 });
 app.delete(route+'/:attachmentId',async request=>{
  const {id,attachmentId}=attachmentIds.parse(request.params);await db.transaction(async tx=>{
   const {actor,role}=await guard(tx,request,id,true);
   const deleted=await tx.query('DELETE FROM document_attachments WHERE document_id=$1 AND id=$2 AND ($3::boolean OR uploader_id=$4) RETURNING id',[id,attachmentId,role==='owner',actor.id]);
   if(!deleted.rows.length)throw new HttpError(404,'Không tìm thấy tệp hoặc không có quyền xóa.');
  });return {ok:true};
 });
 app.get('/api/personal-extensions',async request=>{const user=await currentUser(db,request);return {enabled:(await db.query<{id:string}>('SELECT extension_id AS id FROM personal_extensions WHERE user_id=$1 ORDER BY extension_id',[user.id])).rows.map(r=>r.id),packages:(await db.query<{manifest:unknown}>('SELECT manifest FROM personal_extension_packages WHERE user_id=$1 ORDER BY extension_id',[user.id])).rows.map(r=>validateExtensionManifest(r.manifest))};});
 app.post('/api/personal-extensions/packages',{bodyLimit:24000,config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async(request,reply)=>{
  const user=await currentUser(db,request);
  let manifest:ReturnType<typeof validateExtensionManifest>;try{manifest=validateExtensionManifest(request.body);}catch(e){throw new HttpError(400,e instanceof Error?e.message:'Manifest không hợp lệ.');}
  await db.transaction(async tx=>{await currentUser(tx,request);await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
   const count=(await tx.query<{n:number}>('SELECT count(*) AS n FROM personal_extension_packages WHERE user_id=$1',[user.id])).rows[0]!;
   if(Number(count.n)>=10)throw new HttpError(409,'Tối đa 10 tiện ích tùy chỉnh.');
   if((await tx.query('SELECT extension_id FROM personal_extension_packages WHERE user_id=$1 AND extension_id=$2',[user.id,manifest.id])).rows.length)throw new HttpError(409,'ID tiện ích đã tồn tại. Gỡ bản cũ trước khi nhập lại.');
   await tx.query('INSERT INTO personal_extension_packages(user_id,extension_id,manifest) VALUES($1,$2,$3::jsonb)',[user.id,manifest.id,JSON.stringify(manifest)]);
  });return reply.code(201).send({manifest});
 });
 app.delete('/api/personal-extensions/packages/:extensionId',async request=>{
  const user=await currentUser(db,request),{extensionId}=z.object({extensionId:z.string().regex(/^custom-[a-z0-9][a-z0-9-]{0,47}$/)}).parse(request.params);
  await db.transaction(async tx=>{await currentUser(tx,request);await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);await tx.query('DELETE FROM personal_extensions WHERE user_id=$1 AND extension_id=$2',[user.id,extensionId]);await tx.query('DELETE FROM personal_extension_packages WHERE user_id=$1 AND extension_id=$2',[user.id,extensionId]);});return {ok:true};
 });
 app.put('/api/personal-extensions/:extensionId',async request=>{
  const user=await currentUser(db,request),{extensionId}=z.object({extensionId:z.string().min(1).max(56)}).parse(request.params),{enabled}=z.object({enabled:z.boolean()}).strict().parse(request.body);
  await db.transaction(async tx=>{await currentUser(tx,request);await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);if(!(extensions as readonly string[]).includes(extensionId)&&!(await tx.query('SELECT extension_id FROM personal_extension_packages WHERE user_id=$1 AND extension_id=$2',[user.id,extensionId])).rows.length)throw new HttpError(400,'Tiện ích chưa được cài đặt.');if(enabled)await tx.query('INSERT INTO personal_extensions(user_id,extension_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[user.id,extensionId]);else await tx.query('DELETE FROM personal_extensions WHERE user_id=$1 AND extension_id=$2',[user.id,extensionId]);});return {ok:true};
 });
 app.post('/api/support-reports',{config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(request,reply)=>{
  const user=await currentUser(db,request),body=z.object({description:z.string().trim().min(1).max(4000)}).strict().parse(request.body);
  const report=await db.transaction(async tx=>{
   await currentUser(tx,request);await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
   const count=(await tx.query<{n:number}>('SELECT count(*) AS n FROM support_reports WHERE user_id=$1 AND created_at>now()-interval \'1 day\'',[user.id])).rows[0]!;
   if(Number(count.n)>=10)throw new HttpError(429,'Tối đa 10 báo cáo mỗi ngày.');
   return (await tx.query<{id:string;createdAt:string}>('INSERT INTO support_reports(id,user_id,description) VALUES($1,$2,$3) RETURNING id,created_at AS "createdAt"',[randomUUID(),user.id,body.description])).rows[0]!;
  });return reply.code(201).send({report});
 });
 app.get('/api/support-reports',async request=>{const user=await currentUser(db,request);return {reports:(await db.query('SELECT id,description,created_at AS "createdAt" FROM support_reports WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50',[user.id])).rows};});
}
