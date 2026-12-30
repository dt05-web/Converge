import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {binary,type Database,type Queryable} from './database.js';
import type {Collaboration} from './collaboration.js';
import {currentUser,documentRole,requireOwner,HttpError,type Role} from './security.js';

export async function approvalLocked(db:Queryable,branchId:string){
 return Boolean((await db.query("SELECT 1 FROM branch_approvals WHERE branch_id=$1 AND status='pending'",[branchId])).rows.length);
}
export async function assertApprovalUnlocked(db:Queryable,branchId:string){
 if(await approvalLocked(db,branchId))throw new HttpError(409,'Nhánh đang khóa để phê duyệt. Hãy hủy hoặc hoàn tất phê duyệt trước khi chỉnh sửa.');
}
export async function branchGrantRole(db:Queryable,branchId:string,role:Role):Promise<Role>{
 return await approvalLocked(db,branchId)?'viewer':role;
}
export function registerApprovalRoutes(app:FastifyInstance,db:Database,collaboration:Collaboration){
 const route='/api/documents/:id/branches/:branchId',ids=z.object({id:z.uuid(),branchId:z.uuid()});
 async function lockedBranch(tx:Queryable,id:string,branchId:string){
  const row=(await tx.query<{revision:number;state:Uint8Array}>('SELECT revision,state FROM branches WHERE id=$1 AND document_id=$2 FOR UPDATE',[branchId,id])).rows[0];
  if(!row)throw new HttpError(404,'Không tìm thấy nhánh.');
  return row;
 }
 app.get(route+'/approval',async request=>{
  const user=await currentUser(db,request),p=ids.parse(request.params);
  await documentRole(db,p.id,user.id);
  const branch=(await db.query('SELECT id FROM branches WHERE id=$1 AND document_id=$2',[p.branchId,p.id])).rows[0];
  if(!branch)throw new HttpError(404,'Không tìm thấy nhánh.');
  const approval=(await db.query('SELECT id,revision,status,requester_id AS "requesterId",reviewer_id AS "reviewerId",created_at AS "createdAt",decided_at AS "decidedAt" FROM branch_approvals WHERE branch_id=$1 ORDER BY sequence DESC LIMIT 1',[p.branchId])).rows[0]??null;
  return {approval};
 });
 app.post(route+'/approval',async(request,reply)=>{
  const user=await currentUser(db,request),p=ids.parse(request.params);
  const body=z.object({reviewerId:z.uuid(),expectedRevision:z.number().int().nonnegative()}).strict().parse(request.body);
  const result=await db.transaction(async tx=>{
   requireOwner(await documentRole(tx,p.id,user.id));
   const branch=await lockedBranch(tx,p.id,p.branchId);
   if(branch.revision!==body.expectedRevision)throw new HttpError(409,'Phiên bản đã thay đổi. Hãy tải lại.');
   await assertApprovalUnlocked(tx,p.branchId);
   if(body.reviewerId===user.id)throw new HttpError(400,'Hãy chọn người phê duyệt khác.');
   await documentRole(tx,p.id,body.reviewerId);
   const id=randomUUID();
   await tx.query("INSERT INTO branch_approvals(id,branch_id,revision,requester_id,reviewer_id,status) VALUES($1,$2,$3,$4,$5,'pending')",[id,p.branchId,branch.revision,user.id,body.reviewerId]);
   await tx.query("INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,'named')",[randomUUID(),p.branchId,Buffer.from(binary(branch.state)),branch.revision,'Mốc yêu cầu phê duyệt '+branch.revision,user.id]);
   return {id,revision:branch.revision,status:'pending'};
  });
  collaboration.refreshBranchGrant(p.branchId);
  return reply.code(201).send({approval:result});
 });
 app.post(route+'/approval/:approvalId/decide',async request=>{
  const user=await currentUser(db,request),p=ids.extend({approvalId:z.uuid()}).parse(request.params);
  const {decision}=z.object({decision:z.enum(['approved','rejected','cancelled'])}).strict().parse(request.body);
  await db.transaction(async tx=>{
   const role=await documentRole(tx,p.id,user.id);
   const branch=await lockedBranch(tx,p.id,p.branchId);
   const row=(await tx.query<{status:string;revision:number;reviewer_id:string}>('SELECT status,revision,reviewer_id FROM branch_approvals WHERE id=$1 AND branch_id=$2 FOR UPDATE',[p.approvalId,p.branchId])).rows[0];
   if(!row||row.status!=='pending'||row.revision!==branch.revision)throw new HttpError(409,'Yêu cầu không còn hiệu lực.');
   if(decision==='cancelled'?role!=='owner':row.reviewer_id!==user.id)throw new HttpError(403,'Bạn không có quyền xử lý yêu cầu này.');
   await tx.query('UPDATE branch_approvals SET status=$2,decided_at=now() WHERE id=$1',[p.approvalId,decision]);
   if(decision==='approved')await tx.query("INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,'named')",[randomUUID(),p.branchId,Buffer.from(binary(branch.state)),branch.revision,'Đã phê duyệt phiên bản '+branch.revision,user.id]);
  });
  collaboration.refreshBranchGrant(p.branchId);
  return {ok:true};
 });
 // Only committed revisions are exposed, never uncommitted local edits.
 app.get(route+'/changes',async request=>{
  const user=await currentUser(db,request),p=ids.parse(request.params);
  const {after}=z.object({after:z.coerce.number().int().nonnegative().default(0)}).parse(request.query);
  await documentRole(db,p.id,user.id);
  const branch=(await db.query<{revision:number}>('SELECT revision FROM branches WHERE id=$1 AND document_id=$2',[p.branchId,p.id])).rows[0];
  if(!branch)throw new HttpError(404,'Không tìm thấy nhánh.');
  const changes=(await db.query('SELECT d.revision,d.actor_id AS "actorId",u.name AS "actorName",d.created_at AS "createdAt" FROM document_updates d JOIN users u ON u.id=d.actor_id WHERE d.branch_id=$1 AND d.revision>$2 ORDER BY d.revision ASC LIMIT 100',[p.branchId,after])).rows;
  return {revision:branch.revision,changes};
 });
}
