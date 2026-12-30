import nodemailer from 'nodemailer';
import {z} from 'zod';
import * as Y from 'yjs';
import {contentToText,readContent,validateContent} from '@converge/shared';
import type {FastifyInstance} from 'fastify';
import {binary,type Database} from './database.js';
import {currentUser,documentRole,requireOwner,HttpError} from './security.js';
import type {Config} from './config.js';

export function registerDocumentEmail(app:FastifyInstance,db:Database,config:Config){
 const route='/api/documents/:id/branches/:branchId/email';
 const ids=z.object({id:z.uuid(),branchId:z.uuid()});
 // No credentials or document bytes in the browser. A saved TXT snapshot
 // can only be sent by its owner to an active, verified member.
 const transport=config.smtp?nodemailer.createTransport({host:config.smtp.host,port:config.smtp.port,secure:config.smtp.port===465,requireTLS:true,auth:{user:config.smtp.user,pass:config.smtp.password},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true}):undefined;
 app.get(route,async request=>{
  const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params);requireOwner(await documentRole(db,id,user.id));
  const branch=(await db.query<{revision:number}>('SELECT revision FROM branches WHERE id=$1 AND document_id=$2',[branchId,id])).rows[0];if(!branch)throw new HttpError(404,'Không tìm thấy nhánh.');
  const recipients=(await db.query<{id:string;name:string;email:string}>('SELECT u.id,u.name,u.email FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1 AND u.email_verified_at IS NOT NULL AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) ORDER BY u.name,u.id',[id])).rows;
  return {available:!!transport,revision:branch.revision,recipients};
 });
 app.post(route,{config:{rateLimit:{max:3,timeWindow:'1 minute'}}},async request=>{
  const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params),body=z.object({recipientId:z.uuid(),revision:z.number().int().nonnegative(),confirm:z.literal(true)}).strict().parse(request.body);
  requireOwner(await documentRole(db,id,user.id));
  if(!transport||!config.smtp)throw new HttpError(503,'Chưa cấu hình dịch vụ SMTP gửi tài liệu.');
  // Prepare a revision-checked snapshot; never send an unsaved client draft.
  const snapshot=await db.transaction(async tx=>{
   const actor=await currentUser(tx,request);
   const d=(await tx.query('SELECT id FROM documents WHERE id=$1 FOR SHARE',[id])).rows[0];if(!d)throw new HttpError(404,'Không tìm thấy tài liệu.');
   requireOwner(await documentRole(tx,id,actor.id));
   const branch=(await tx.query<{revision:number;state:unknown}>('SELECT revision,state FROM branches WHERE id=$1 AND document_id=$2 FOR SHARE',[branchId,id])).rows[0];
   if(!branch||branch.revision!==body.revision)throw new HttpError(409,'Phiên bản đã thay đổi. Mở lại hộp thoại để xác nhận.');
   const recipient=(await tx.query<{email:string}>('SELECT u.email FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1 AND m.user_id=$2 AND u.email_verified_at IS NOT NULL AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) FOR SHARE OF m,u',[id,body.recipientId])).rows[0];
   if(!recipient)throw new HttpError(403,'Người nhận không còn quyền hoặc chưa xác minh email.');
   const y=new Y.Doc();try{Y.applyUpdate(y,binary(branch.state));const text=contentToText(validateContent(readContent(y)));if(Buffer.byteLength(text,'utf8')>1000000)throw new HttpError(413,'Bản văn bản vượt 1 MB.');return {email:recipient.email,text};}finally{y.destroy();}
  });
  try{const result=await transport.sendMail({from:config.smtp.from,to:{name:'',address:snapshot.email},subject:'Tài liệu Converge (bản văn bản)',text:'Bạn nhận được bản TXT của một tài liệu Converge do chủ sở hữu gửi. Bản này không chứa định dạng, hình ảnh hay tệp đính kèm khác.',attachments:[{filename:'converge-document.txt',content:Buffer.from(snapshot.text,'utf8'),contentType:'text/plain; charset=utf-8'}]});if(!result.accepted.length)throw Error('SMTP did not accept');}
  catch{throw new HttpError(502,'Máy chủ SMTP chưa xác nhận tiếp nhận. Kiểm tra cấu hình; tránh gửi lại liên tục vì có thể thư đã được nhận.');}
  return {accepted:true};
 });
}
