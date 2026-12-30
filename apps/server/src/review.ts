import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as Y from 'yjs';
import { readContent, readPageLayout, validateContent,captureExperimentalOrderLog,experimentalExportSnapshot,restoreExperimentalOrder, patchMergeBlocks, patchMergeStructure, splitSuggestionUnits, newBrokenReferences, type DocumentContent } from '@converge/shared';
import { binary, type Database, type Queryable } from './database.js';
import type { Collaboration } from './collaboration.js';
import { assertDocumentAssets } from './assets.js';
import { suggestionPatch } from './suggestion-patch.js';
import {commentEvent,eligibleMember,notifyComment,notifyMentions} from './review-activity.js';
import { currentUser, documentRole, HttpError, requireWrite } from './security.js';

const route='/api/documents/:id/branches/:branchId';
const branchIds=z.object({id:z.uuid(),branchId:z.uuid()});
const commentIds=branchIds.extend({commentId:z.uuid()});
const replyIds=commentIds.extend({replyId:z.uuid()});
const suggestionIds=branchIds.extend({suggestionId:z.uuid()});
const versionIds=branchIds.extend({versionId:z.string().min(1).max(100)});
const text=z.string().trim().min(1).max(4000);
const revision=z.number().int().nonnegative();
const anchorSchema=z.object({quote:z.string().max(4000),from:z.number().int().min(0).max(2_000_000),to:z.number().int().min(0).max(2_000_000),relativeFrom:z.string().max(4096).optional(),relativeTo:z.string().max(4096).optional(),suggestionId:z.uuid().optional(),objectRef:z.string().max(4096).optional(),objectType:z.enum(['embeddedImage','inlineImage','equationBlock','equationInline','drawingBlock','chartBlock','table']).optional()}).refine(v=>Boolean(v.objectRef)===Boolean(v.objectType)&&!(v.objectRef&&v.suggestionId),{message:'Tham chiếu đối tượng không hợp lệ.'}).refine(v=>v.to>=v.from, { path: ['to'], message: 'Vị trí kết thúc phải bằng hoặc lớn hơn vị trí bắt đầu.' });
type Branch={id:string;state:Uint8Array;revision:number;created_by:string;created_at:Date|string};
type Authored={id:string;authorId:string;authorName:string;createdAt:Date|string};
type Comment=Authored&{body:string;resolved:boolean;anchor:unknown;editedAt:Date|string|null;assignedTo:string|null;taskDone:boolean};
type Reply=Authored&{body:string;commentId:string;editedAt:Date|string|null};
type Suggestion=Authored&{title:string;status:string;baseRevision:number;base_state:Uint8Array;proposed:DocumentContent};
type Version=Authored&{name:string|null;revision:number;kind:string;state:Uint8Array};
const commentFields='c.id,c.body,c.anchor,c.resolved,c.author_id AS "authorId",u.name AS "authorName",c.created_at AS "createdAt",c.edited_at AS "editedAt",c.assigned_to AS "assignedTo",c.task_done AS "taskDone"';
const suggestionFields='s.id,s.title,s.status,s.base_revision AS "baseRevision",s.base_state,s.proposed_content AS proposed,s.author_id AS "authorId",u.name AS "authorName",s.created_at AS "createdAt"';
const versionFields='s.id,s.name,s.revision,s.kind,s.state,COALESCE(s.actor_id,b.created_by) AS "authorId",u.name AS "authorName",s.created_at AS "createdAt"';

function authored(row:Authored) {return {id:row.id,author:{id:row.authorId,name:row.authorName},createdAt:new Date(row.createdAt).toISOString()};}
function storedSnapshot(state:unknown) {
  const doc=new Y.Doc();
  try {Y.applyUpdate(doc,binary(state));return {content:readContent(doc),pageLayout:readPageLayout(doc)};}
  finally {doc.destroy();}
}
function storedContent(state:unknown):DocumentContent {return storedSnapshot(state).content;}
function suggestion(row:Suggestion,detail=false) {return {...authored(row),title:row.title,status:row.status,baseRevision:row.baseRevision,...detail?{base:storedContent(row.base_state),proposed:row.proposed}:{}};}
function versionSnapshot(state:unknown){
  const doc=new Y.Doc();
  try{
    Y.applyUpdate(doc,binary(state));
    const content=readContent(doc),pageLayout=readPageLayout(doc);
    if(!captureExperimentalOrderLog(doc).size)return {content,pageLayout};
    try{return {content:experimentalExportSnapshot(doc,content)??content,pageLayout,experimentalOrder:'ready' as const};}
    catch{return {content,pageLayout,experimentalOrder:'blocked' as const};}
  }finally{doc.destroy();}
}
function version(row:Version,detail=false) {return {...authored(row),name:row.name??(row.revision===0?'Bản đầu tiên':`Phiên bản ${row.revision}`),revision:row.revision,kind:row.kind,...detail?versionSnapshot(row.state):{}};}
function content(value:unknown):DocumentContent {try{if(JSON.stringify(value).length>1_000_000)throw new Error('too large');return validateContent(value);}catch{throw new HttpError(400,'Nội dung đề xuất không hợp lệ hoặc quá lớn.');}}

async function branch(db:Queryable,id:string,branchId:string,userId:string,write=false,lock:boolean|'update'=false):Promise<Branch> {
  const role=await documentRole(db,id,userId);if(write)requireWrite(role);
  const row=(await db.query<Branch>(`SELECT id,state,revision,created_by,created_at FROM branches WHERE id=$1 AND document_id=$2${lock?(lock==='update'?' FOR UPDATE':' FOR SHARE'):''}`,[branchId,id])).rows[0];
  if(!row)throw new HttpError(404,'Không tìm thấy nhánh tài liệu.');return row;
}

/** Reconstruct an authenticated branch revision from persisted snapshots and
 * committed updates, never from a client-supplied Yjs state. Bounded replay. */
async function historicalSuggestionBase(tx:Queryable,branchId:string,revision:number,current:Branch){
  if(revision===current.revision)return current.state;
  if(revision>current.revision)throw new HttpError(409,'Phiên bản gốc không tồn tại.');
  const snapshot=(await tx.query<{state:Uint8Array;revision:number}>('SELECT state,revision FROM document_snapshots WHERE branch_id=$1 AND revision<=$2 ORDER BY revision DESC,created_at DESC LIMIT 1',[branchId,revision])).rows[0];
  if(!snapshot||revision-snapshot.revision>500)throw new HttpError(409,'Không còn đủ lịch sử để xác minh bản đề xuất ngoại tuyến.');
  const updates=(await tx.query<{update_data:Uint8Array;revision:number}>('SELECT update_data,revision FROM document_updates WHERE branch_id=$1 AND revision>$2 AND revision<=$3 ORDER BY revision,id LIMIT 1001',[branchId,snapshot.revision,revision])).rows;
  if(updates.length>1000||updates.reduce((size,row)=>size+binary(row.update_data).byteLength,0)>16_000_000)throw new HttpError(409,'Lịch sử quá lớn để xác minh bản gốc.');
  const doc=new Y.Doc();
  try{
    Y.applyUpdate(doc,binary(snapshot.state));
    let seen=snapshot.revision;
    for(const row of updates){
      if(row.revision>seen+1)throw new HttpError(409,'Lịch sử bản gốc không đầy đủ.');
      Y.applyUpdate(doc,binary(row.update_data));seen=Math.max(seen,row.revision);
    }
    if(seen!==revision||doc.store.pendingStructs||doc.store.pendingDs)throw new HttpError(409,'Lịch sử bản gốc không đầy đủ.');
    validateContent(readContent(doc));
    return Y.encodeStateAsUpdate(doc);
  }finally{doc.destroy();}
}

export class ReviewService {
  constructor(private db:Database,private collaboration:Collaboration){}

  register(app:FastifyInstance):void {
    app.get(`${route}/content`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);
      const row=await branch(this.db,p.id,p.branchId,user.id);return {content:storedContent(row.state),revision:row.revision};
    });
    app.get(`${route}/comments`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);
      await branch(this.db,p.id,p.branchId,user.id);
      const comments=(await this.db.query<Comment>(`SELECT ${commentFields} FROM review_comments c JOIN users u ON u.id=c.author_id WHERE c.branch_id=$1 AND c.deleted_at IS NULL ORDER BY c.created_at,c.id`,[p.branchId])).rows;
      const replies=(await this.db.query<Reply>('SELECT r.id,r.comment_id AS "commentId",r.body,r.author_id AS "authorId",u.name AS "authorName",r.created_at AS "createdAt",r.edited_at AS "editedAt" FROM review_comment_replies r JOIN review_comments c ON c.id=r.comment_id JOIN users u ON u.id=r.author_id WHERE c.branch_id=$1 AND c.deleted_at IS NULL AND r.deleted_at IS NULL ORDER BY r.created_at,r.id',[p.branchId])).rows;
      return {comments:comments.map(c=>({...authored(c),body:c.body,anchor:c.anchor,resolved:c.resolved,assignedTo:c.assignedTo,taskDone:c.taskDone,editedAt:c.editedAt?new Date(c.editedAt).toISOString():null,replies:replies.filter(r=>r.commentId===c.id).map(r=>({...authored(r),body:r.body,editedAt:r.editedAt?new Date(r.editedAt).toISOString():null}))}))};
    });
    app.post(`${route}/comments`,async(request,reply)=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params),body=z.object({body:text,anchor:anchorSchema.nullable().optional(),assignedTo:z.uuid().nullable().optional()}).parse(request.body);
      const id=randomUUID();
      const result=await this.db.transaction(async tx=>{
        const current=await branch(tx,p.id,p.branchId,user.id,false,true);
        if(body.anchor?.objectRef){
          const ydoc=new Y.Doc();try{const contentRoot=ydoc.getXmlFragment('content');Y.applyUpdate(ydoc,binary(current.state));const absolute=Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(JSON.parse(body.anchor.objectRef)),ydoc);
          if(!(absolute?.type instanceof Y.XmlElement)||absolute.type.nodeName!==body.anchor.objectType)throw new Error('Missing object');
          let parent:unknown=absolute.type;while(parent instanceof Y.XmlElement)parent=parent.parent;
          if(parent!==contentRoot)throw new Error('Outside content');
          }catch{throw new HttpError(409,'Đối tượng không còn tồn tại trong nhánh này. Hãy chọn lại.');}finally{ydoc.destroy();}
        }
        if(body.anchor?.suggestionId&&!(await tx.query('SELECT id FROM review_suggestions WHERE id=$1 AND branch_id=$2',[body.anchor.suggestionId,p.branchId])).rows.length)throw new HttpError(404,'Không tìm thấy đề xuất trong nhánh này.');
        if(body.assignedTo)await eligibleMember(tx,p.id,body.assignedTo);
        const created=(await tx.query<Comment>(`WITH inserted AS (INSERT INTO review_comments(id,branch_id,author_id,body,anchor,assigned_to) VALUES($1,$2,$3,$4,$5,$6) RETURNING *) SELECT ${commentFields} FROM inserted c JOIN users u ON u.id=c.author_id`,[id,p.branchId,user.id,body.body,body.anchor?JSON.stringify(body.anchor):null,body.assignedTo??null])).rows[0]!;
        await commentEvent(tx,id,user.id,'created',{body:body.body});
        await notifyMentions(tx,p.id,id,user.id,body.body);
        if(body.assignedTo){await commentEvent(tx,id,user.id,'assigned',{to:body.assignedTo});await notifyComment(tx,p.id,id,user.id,body.assignedTo,'assigned');}
        return created;
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return reply.code(201).send({comment:{...authored(result),body:result.body,anchor:result.anchor,resolved:false,assignedTo:result.assignedTo,taskDone:result.taskDone,editedAt:null,replies:[]}});
    });
    app.post(`${route}/comments/:commentId/replies`,async(request,reply)=>{
      const user=await currentUser(this.db,request),p=commentIds.parse(request.params),body=z.object({body:text}).parse(request.body);
      const result=await this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);
        const row=(await tx.query<{resolved:boolean;author_id:string}>('SELECT resolved,author_id FROM review_comments WHERE id=$1 AND branch_id=$2 AND deleted_at IS NULL FOR UPDATE',[p.commentId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy bình luận.');
        if(row.resolved)throw new HttpError(409,'Hãy mở lại bình luận trước khi trả lời.');
        const created=(await tx.query<Reply>('WITH inserted AS (INSERT INTO review_comment_replies(id,comment_id,author_id,body) VALUES($1,$2,$3,$4) RETURNING *) SELECT r.id,r.body,r.comment_id AS "commentId",r.author_id AS "authorId",u.name AS "authorName",r.created_at AS "createdAt",r.edited_at AS "editedAt" FROM inserted r JOIN users u ON u.id=r.author_id',[randomUUID(),p.commentId,user.id,body.body])).rows[0]!;
        await commentEvent(tx,p.commentId,user.id,'reply-created',{replyId:created.id,body:body.body});
        await notifyMentions(tx,p.id,p.commentId,user.id,body.body);await notifyComment(tx,p.id,p.commentId,user.id,row.author_id,'reply');return created;
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return reply.code(201).send({reply:{...authored(result),body:result.body,editedAt:null}});
    });
    app.patch(`${route}/comments/:commentId/replies/:replyId`,async request=>{
      const user=await currentUser(this.db,request),p=replyIds.parse(request.params);
      const body=z.object({body:text,expectedBody:text}).strict().parse(request.body);
      await this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);
        const parent=(await tx.query<{id:string}>('SELECT id FROM review_comments WHERE id=$1 AND branch_id=$2 AND deleted_at IS NULL FOR UPDATE',[p.commentId,p.branchId])).rows[0];
        if(!parent)throw new HttpError(404,'Không tìm thấy bình luận.');
        const row=(await tx.query<{author_id:string;body:string}>('SELECT author_id,body FROM review_comment_replies WHERE id=$1 AND comment_id=$2 AND deleted_at IS NULL FOR UPDATE',[p.replyId,p.commentId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy phản hồi.');
        if(row.author_id!==user.id)throw new HttpError(403,'Bạn chỉ có thể sửa phản hồi của mình.');
        if(row.body!==body.expectedBody)throw new HttpError(409,'Phản hồi đã thay đổi. Hãy tải lại trước khi sửa.');
        if(row.body!==body.body){await tx.query('UPDATE review_comment_replies SET body=$1,edited_at=now() WHERE id=$2',[body.body,p.replyId]);await commentEvent(tx,p.commentId,user.id,'reply-edited',{replyId:p.replyId,before:row.body,after:body.body});await notifyMentions(tx,p.id,p.commentId,user.id,body.body,row.body);}
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true};
    });
    app.delete(`${route}/comments/:commentId/replies/:replyId`,async request=>{
      const user=await currentUser(this.db,request),p=replyIds.parse(request.params);
      await this.db.transaction(async tx=>{
        const role=await documentRole(tx,p.id,user.id);await branch(tx,p.id,p.branchId,user.id);
        const parent=(await tx.query<{id:string}>('SELECT id FROM review_comments WHERE id=$1 AND branch_id=$2 AND deleted_at IS NULL FOR UPDATE',[p.commentId,p.branchId])).rows[0];
        if(!parent)throw new HttpError(404,'Không tìm thấy bình luận.');
        const row=(await tx.query<{author_id:string;deleted_at:Date|string|null}>('SELECT author_id,deleted_at FROM review_comment_replies WHERE id=$1 AND comment_id=$2 FOR UPDATE',[p.replyId,p.commentId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy phản hồi.');
        if(role!=='owner'&&row.author_id!==user.id)throw new HttpError(403,'Bạn chỉ có thể xóa phản hồi của mình.');
        if(!row.deleted_at){await tx.query('UPDATE review_comment_replies SET deleted_at=now() WHERE id=$1',[p.replyId]);await commentEvent(tx,p.commentId,user.id,'reply-deleted',{replyId:p.replyId});}
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true};
    });
    app.patch(`${route}/comments/:commentId`,async request=>{
      const user=await currentUser(this.db,request),p=commentIds.parse(request.params);
      const body=z.union([z.object({resolved:z.boolean()}).strict(),z.object({body:text,expectedBody:text}).strict()]).parse(request.body);
      await this.db.transaction(async tx=>{
        const role=await documentRole(tx,p.id,user.id);await branch(tx,p.id,p.branchId,user.id);
        const row=(await tx.query<{author_id:string;body:string;resolved:boolean}>('SELECT author_id,body,resolved FROM review_comments WHERE id=$1 AND branch_id=$2 AND deleted_at IS NULL FOR UPDATE',[p.commentId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy bình luận.');
        if ('resolved' in body) {
          if(role!=='owner'&&role!=='editor'&&row.author_id!==user.id)throw new HttpError(403,'Bạn chỉ có thể giải quyết bình luận của mình.');
          if(row.resolved!==body.resolved){await tx.query('UPDATE review_comments SET resolved=$1,resolved_at=CASE WHEN $1 THEN now() ELSE NULL END WHERE id=$2',[body.resolved,p.commentId]);await commentEvent(tx,p.commentId,user.id,body.resolved?'resolved':'reopened');await notifyComment(tx,p.id,p.commentId,user.id,row.author_id,body.resolved?'resolved':'reopened');}
        } else {
          if(row.author_id!==user.id)throw new HttpError(403,'Bạn chỉ có thể sửa bình luận của mình.');
          if(row.body!==body.expectedBody)throw new HttpError(409,'Bình luận đã thay đổi. Hãy tải lại trước khi sửa.');
          if(row.body!==body.body){await tx.query('UPDATE review_comments SET body=$1,edited_at=now() WHERE id=$2',[body.body,p.commentId]);await commentEvent(tx,p.commentId,user.id,'edited',{before:row.body,after:body.body});await notifyMentions(tx,p.id,p.commentId,user.id,body.body,row.body);}
        }
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true};
    });
    app.delete(`${route}/comments/:commentId`,async request=>{
      const user=await currentUser(this.db,request),p=commentIds.parse(request.params);
      await this.db.transaction(async tx=>{
        const role=await documentRole(tx,p.id,user.id);await branch(tx,p.id,p.branchId,user.id);
        const row=(await tx.query<{author_id:string;deleted_at:Date|string|null}>('SELECT author_id,deleted_at FROM review_comments WHERE id=$1 AND branch_id=$2 FOR UPDATE',[p.commentId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy bình luận.');
        if(role!=='owner'&&row.author_id!==user.id)throw new HttpError(403,'Bạn chỉ có thể xóa bình luận của mình.');
        if(!row.deleted_at){await tx.query('UPDATE review_comments SET deleted_at=now() WHERE id=$1',[p.commentId]);await commentEvent(tx,p.commentId,user.id,'deleted');}
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true};
    });

    app.get(`${route}/comments/:commentId/history`,async request=>{
      const user=await currentUser(this.db,request),p=commentIds.parse(request.params);
      await branch(this.db,p.id,p.branchId,user.id);
      const row=(await this.db.query<{author_id:string;deleted_at:Date|null}>('SELECT author_id,deleted_at FROM review_comments WHERE id=$1 AND branch_id=$2',[p.commentId,p.branchId])).rows[0];
      if(!row||row.deleted_at&&row.author_id!==user.id&&await documentRole(this.db,p.id,user.id)!=='owner')throw new HttpError(404,'Không tìm thấy bình luận.');
      const events=(await this.db.query('SELECT e.id,e.kind,e.detail,e.created_at AS "createdAt",u.id AS "actorId",u.name AS "actorName" FROM review_comment_events e JOIN users u ON u.id=e.actor_id WHERE e.comment_id=$1 ORDER BY e.sequence LIMIT 500',[p.commentId])).rows;
      return {events};
    });
    app.patch(`${route}/comments/:commentId/task`,async request=>{
      const user=await currentUser(this.db,request),p=commentIds.parse(request.params);
      const body=z.union([z.object({assignedTo:z.uuid().nullable()}).strict(),z.object({done:z.boolean()}).strict()]).parse(request.body);
      await this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);const role=await documentRole(tx,p.id,user.id);
        const row=(await tx.query<{author_id:string;assigned_to:string|null;task_done:boolean;resolved:boolean}>('SELECT author_id,assigned_to,task_done,resolved FROM review_comments WHERE id=$1 AND branch_id=$2 AND deleted_at IS NULL FOR UPDATE',[p.commentId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy bình luận.');
        if(row.resolved)throw new HttpError(409,'Hãy mở lại bình luận trước khi đổi nhiệm vụ.');
        const manage=role==='owner'||role==='editor'||row.author_id===user.id;
        if('assignedTo' in body){
          if(!manage)throw new HttpError(403,'Bạn không có quyền giao lại nhiệm vụ.');
          if(body.assignedTo)await eligibleMember(tx,p.id,body.assignedTo);
          if(row.assigned_to!==body.assignedTo){await tx.query('UPDATE review_comments SET assigned_to=$1,task_done=false WHERE id=$2',[body.assignedTo,p.commentId]);await commentEvent(tx,p.commentId,user.id,'assigned',{from:row.assigned_to,to:body.assignedTo});if(body.assignedTo)await notifyComment(tx,p.id,p.commentId,user.id,body.assignedTo,'assigned');}
        }else{
          if(!row.assigned_to)throw new HttpError(409,'Chưa có người nhận nhiệm vụ.');
          if(!manage&&row.assigned_to!==user.id)throw new HttpError(403,'Bạn không có quyền xử lý nhiệm vụ.');
          if(row.task_done!==body.done){await tx.query('UPDATE review_comments SET task_done=$1 WHERE id=$2',[body.done,p.commentId]);await commentEvent(tx,p.commentId,user.id,body.done?'task-done':'task-reopened');await notifyComment(tx,p.id,p.commentId,user.id,row.author_id,body.done?'task-done':'task-reopened');}
        }
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);return {ok:true};
    });
    app.get(`${route}/notifications`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);await branch(this.db,p.id,p.branchId,user.id);
      const notifications=(await this.db.query('SELECT n.id,n.kind,n.comment_id AS "commentId",n.created_at AS "createdAt",n.read_at AS "readAt",u.name AS "actorName" FROM review_notifications n JOIN review_comments c ON c.id=n.comment_id JOIN users u ON u.id=n.actor_id WHERE c.branch_id=$1 AND n.recipient_id=$2 AND c.deleted_at IS NULL ORDER BY n.created_at DESC,n.id DESC LIMIT 100',[p.branchId,user.id])).rows;
      return {notifications};
    });
    app.patch(`${route}/notifications/:notificationId`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.extend({notificationId:z.uuid()}).parse(request.params);await branch(this.db,p.id,p.branchId,user.id);
      const result=await this.db.query('UPDATE review_notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND recipient_id=$2 AND comment_id IN (SELECT id FROM review_comments WHERE branch_id=$3 AND deleted_at IS NULL) RETURNING id',[p.notificationId,user.id,p.branchId]);
      if(!result.rows.length)throw new HttpError(404,'Không tìm thấy thông báo.');return {ok:true};
    });

    app.get(`${route}/suggestions`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);await branch(this.db,p.id,p.branchId,user.id);
      const rows=(await this.db.query<Suggestion>(`SELECT ${suggestionFields} FROM review_suggestions s JOIN users u ON u.id=s.author_id WHERE s.branch_id=$1 ORDER BY s.created_at DESC,s.id DESC LIMIT 100`,[p.branchId])).rows;
      const open=(await this.db.query<{id:string}>("SELECT id FROM review_suggestions WHERE branch_id=$1 AND status='open' ORDER BY id LIMIT 101",[p.branchId])).rows;
      return {suggestions:rows.map(row=>suggestion(row)),openIds:open.map(row=>row.id),bulkLimit:100};
    });
    app.post(`${route}/suggestions`,async(request,reply)=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params),body=z.object({title:z.string().trim().min(1).max(180),baseRevision:revision,content:z.unknown(),clientRequestId:z.uuid().optional(),historicalBase:z.boolean().optional()}).parse(request.body),proposed=content(body.content);
      const result=await this.db.transaction(async tx=>{
        const role=await documentRole(tx,p.id,user.id);
        if(role==='viewer')throw new HttpError(403,'Bạn không có quyền tạo đề xuất.');
        const current=await branch(tx,p.id,p.branchId,user.id,false,'update');
        await assertDocumentAssets(tx,p.id,proposed);
        // The response may have been lost after this exact request committed.
        // Find its durable receipt before rejecting an otherwise stale draft.
        if(body.clientRequestId) {
          const previous=(await tx.query<Suggestion>(`SELECT ${suggestionFields} FROM review_suggestions s JOIN users u ON u.id=s.author_id WHERE s.branch_id=$1 AND s.author_id=$2 AND s.client_request_id=$3`,[p.branchId,user.id,body.clientRequestId])).rows[0];
          if(previous) {
            // ProseMirror attribute objects may use a null prototype; compare
            // their JSON representation with the persisted JSONB payload.
            const canonical=JSON.parse(JSON.stringify(proposed)) as DocumentContent;
            if(previous.title!==body.title || previous.baseRevision!==body.baseRevision || !isDeepStrictEqual(previous.proposed,canonical))throw new HttpError(409,'Mã gửi đề xuất đã được dùng cho nội dung khác.');
            return {row:previous,repeated:true};
          }
        }
        if(current.revision!==body.baseRevision&&!body.historicalBase)throw new HttpError(409,'Tài liệu vừa thay đổi. Hãy rà soát và tạo lại đề xuất từ bản hiện tại.');
        const baseState=await historicalSuggestionBase(tx,p.branchId,body.baseRevision,current);
        const row=(await tx.query<Suggestion>(`WITH inserted AS (INSERT INTO review_suggestions(id,branch_id,author_id,title,base_revision,base_state,proposed_content,client_request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *) SELECT ${suggestionFields} FROM inserted s JOIN users u ON u.id=s.author_id`,[randomUUID(),p.branchId,user.id,body.title,body.baseRevision,Buffer.from(binary(baseState)),JSON.stringify(proposed),body.clientRequestId??null])).rows[0]!;
        return {row,repeated:false};
      });
      if(!result.repeated)this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return reply.code(result.repeated?200:201).send({suggestion:suggestion(result.row,true)});
    });
    app.post(`${route}/suggestions/separate`,async(request,reply)=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);
      const body=z.object({title:z.string().trim().min(1).max(180),baseRevision:revision,content:z.unknown(),clientRequestId:z.uuid(),historicalBase:z.boolean().optional()}).strict().parse(request.body);
      const proposed=content(body.content);
      const result=await this.db.transaction(async tx=>{
        if(await documentRole(tx,p.id,user.id)==='viewer')throw new HttpError(403,'Bạn không có quyền tạo đề xuất.');
        const current=await branch(tx,p.id,p.branchId,user.id,false,'update');
        const baseState=await historicalSuggestionBase(tx,p.branchId,body.baseRevision,current);
        const units=splitSuggestionUnits(validateContent(storedContent(baseState)),proposed).map(content);
        if(!units.length||units.length>50||units.reduce((n,v)=>n+JSON.stringify(v).length,0)>8_000_000)throw new HttpError(400,'Không có thay đổi hoặc số vùng vượt giới hạn.');
        const receipt=(index:number)=>{
          if(!index)return body.clientRequestId;
          const hex=createHash('sha256').update('converge-suggestion-unit:'+body.clientRequestId+':'+index).digest('hex');
          return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-8'+hex.slice(17,20)+'-'+hex.slice(20,32);
        };
        const titles=units.map((_v,i)=>body.title.slice(0,155)+' ['+(i+1)+'/'+units.length+']');
        const previous=(await tx.query<Suggestion>(`SELECT ${suggestionFields} FROM review_suggestions s JOIN users u ON u.id=s.author_id WHERE s.branch_id=$1 AND s.author_id=$2 AND s.client_request_id=ANY($3::text[])`,[p.branchId,user.id,units.map((_v,i)=>receipt(i))])).rows;
        if(previous.length){
          const ordered:Suggestion[]=[];
          for(let i=0;i<units.length;i++){
            const row=previous.find(v=>v.title===titles[i]);
            if(!row||row.baseRevision!==body.baseRevision||!isDeepStrictEqual(row.proposed,JSON.parse(JSON.stringify(units[i]))))throw new HttpError(409,'Mã gửi đã được dùng cho nhóm đề xuất khác.');
            ordered.push(row);
          }
          if(previous.length!==units.length)throw new HttpError(409,'Nhóm đề xuất không khớp.');
          return {rows:ordered,repeated:true};
        }
        if(current.revision!==body.baseRevision&&!body.historicalBase)throw new HttpError(409,'Tài liệu vừa thay đổi. Hãy rà soát bản gốc.');
        await assertDocumentAssets(tx,p.id,proposed);
        const rows:Suggestion[]=[];
        for(let i=0;i<units.length;i++){
          const row=(await tx.query<Suggestion>(`WITH inserted AS (INSERT INTO review_suggestions(id,branch_id,author_id,title,base_revision,base_state,proposed_content,client_request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *) SELECT ${suggestionFields} FROM inserted s JOIN users u ON u.id=s.author_id`,[randomUUID(),p.branchId,user.id,titles[i],body.baseRevision,Buffer.from(binary(baseState)),JSON.stringify(units[i]),receipt(i)])).rows[0]!;
          rows.push(row);
        }
        return {rows,repeated:false};
      });
      if(!result.repeated)this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return reply.code(result.repeated?200:201).send({suggestions:result.rows.map(row=>suggestion(row,true))});
    });
    app.post(`${route}/suggestions/bulk`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);
      const body=z.object({ids:z.array(z.uuid()).min(1).max(100),decision:z.enum(['accept','reject']),expectedRevision:revision,all:z.boolean().optional()}).strict().parse(request.body);
      if(new Set(body.ids).size!==body.ids.length)throw new HttpError(400,'Đề xuất bị chọn trùng.');
      const load=async(tx:Queryable)=>{
        if(body.all){const open=(await tx.query<{id:string}>("SELECT id FROM review_suggestions WHERE branch_id=$1 AND status='open' ORDER BY id LIMIT 101",[p.branchId])).rows;if(open.length!==body.ids.length||open.some(r=>!body.ids.includes(r.id)))throw new HttpError(409,'Danh sách đề xuất đang mở đã thay đổi. Hãy xác nhận lại.');}
        const rows=(await tx.query<{id:string;status:string;base_state:Uint8Array;proposed_content:DocumentContent}>('SELECT id,status,base_state,proposed_content FROM review_suggestions WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE',[p.branchId,body.ids])).rows;
        if(rows.length!==body.ids.length||rows.some(row=>row.status!=='open'))throw new HttpError(409,'Danh sách đề xuất đã thay đổi. Hãy tải lại.');
        return rows;
      };
      if(body.decision==='reject'){
        await this.db.transaction(async tx=>{
          const current=await branch(tx,p.id,p.branchId,user.id,true,'update');
          if(current.revision!==body.expectedRevision)throw new HttpError(409,'Tài liệu vừa thay đổi. Hãy tải lại.');
          await load(tx);
          await tx.query("UPDATE review_suggestions SET status='rejected',reviewed_at=now(),reviewed_by=$1 WHERE branch_id=$2 AND id=ANY($3::text[])",[user.id,p.branchId,body.ids]);
        });
        this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
        return {ok:true,revision:body.expectedRevision};
      }
      const acceptedRevision=await this.collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'suggestion',async(tx,currentRevision,state)=>{
        const rows=await load(tx);
        const all:[number,DocumentContent][]=[],used=new Set<number>();
        const live=validateContent(storedContent(state)),nodes=[...(live.content??[])];
        for(const row of rows){
          const patch=suggestionPatch(row.base_state,row.proposed_content,state);
          if(!patch?.applicable||patch.structure)throw new HttpError(409,'Có đề xuất lỗi thời hoặc thay đổi cấu trúc cần duyệt riêng.');
          for(const [index,node] of patch.edits){
            if(used.has(index))throw new HttpError(409,'Các đề xuất chồng lấn. Hãy duyệt riêng từng đề xuất.');
            used.add(index);all.push([index,node]);nodes[index]=node;
          }
        }
        const content=validateContent({type:'doc',content:nodes});
        if(newBrokenReferences(live,live,content).length)throw new HttpError(409,'Đề xuất tạo tham chiếu mất đích.');
        await tx.query("UPDATE review_suggestions SET status='accepted',reviewed_at=now(),reviewed_by=$1,accepted_revision=$2 WHERE branch_id=$3 AND id=ANY($4::text[])",[user.id,currentRevision+1,p.branchId,body.ids]);
        return {content,patch:(doc:Y.Doc)=>patchMergeBlocks(doc,all)};
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true,revision:acceptedRevision};
    });
    app.get(`${route}/suggestions/:suggestionId`,async request=>{
      const user=await currentUser(this.db,request),p=suggestionIds.parse(request.params),current=await branch(this.db,p.id,p.branchId,user.id);
      const row=(await this.db.query<Suggestion>(`SELECT ${suggestionFields} FROM review_suggestions s JOIN users u ON u.id=s.author_id WHERE s.id=$1 AND s.branch_id=$2`,[p.suggestionId,p.branchId])).rows[0];
      if(!row)throw new HttpError(404,'Không tìm thấy đề xuất.');
      const patch=suggestionPatch(row.base_state,row.proposed,current.state);
      return {suggestion:{...suggestion(row,true),regions:patch?.regions??[],structuralReview:patch?.structuralReview,applicable:row.status==='open'&&Boolean(patch?.applicable)},currentRevision:current.revision};
    });
    app.post(`${route}/suggestions/:suggestionId/accept`,async request=>{
      const user=await currentUser(this.db,request),p=suggestionIds.parse(request.params),body=z.object({expectedRevision:revision}).parse(request.body);
      const acceptedRevision=await this.collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'suggestion',async(tx,currentRevision,state)=>{
        const row=(await tx.query<{status:string;base_revision:number;base_state:Uint8Array;proposed_content:DocumentContent}>('SELECT status,base_revision,base_state,proposed_content FROM review_suggestions WHERE id=$1 AND branch_id=$2 FOR UPDATE',[p.suggestionId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy đề xuất.');
        if(row.status!=='open')throw new HttpError(409,'Đề xuất đã được xử lý.');
        const patch=suggestionPatch(row.base_state,row.proposed_content,state);
        if(!patch?.applicable)throw new HttpError(409,'Vùng đề xuất đã thay đổi hoặc không còn mốc gốc. Không thể ghi đè các chỉnh sửa mới.');
        if(newBrokenReferences(row.proposed_content,storedContent(state),patch?.content??row.proposed_content).length)throw new HttpError(409,'Đề xuất tạo tham chiếu mất đích mới.');
        
        await tx.query("UPDATE review_suggestions SET status='accepted',reviewed_at=now(),reviewed_by=$1,accepted_revision=$2 WHERE id=$3",[user.id,currentRevision+1,p.suggestionId]);
        return {content:patch.content,patch:(doc:Y.Doc)=>patch.structure?patchMergeStructure(doc,patch.structure):patchMergeBlocks(doc,patch.edits)};
      });this.collaboration.broadcastCommentsChanged(p.id,p.branchId);return {ok:true,revision:acceptedRevision};
    });
    // An explicit reviewer may resolve a single surviving plain-text conflict.
    // Never replace the whole document, or silently fall back to a guessed anchor.
    app.post(`${route}/suggestions/:suggestionId/resolve`,async request=>{
      const user=await currentUser(this.db,request),p=suggestionIds.parse(request.params);
      const body=z.object({expectedRevision:revision,anchor:z.string().min(1).max(4096),resolvedText:z.string().max(100000)}).strict().parse(request.body);
      const acceptedRevision=await this.collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'suggestion',async(tx,currentRevision,state)=>{
        const row=(await tx.query<{status:string;base_state:Uint8Array;proposed_content:DocumentContent}>('SELECT status,base_state,proposed_content FROM review_suggestions WHERE id=$1 AND branch_id=$2 FOR UPDATE',[p.suggestionId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy đề xuất.');
        if(row.status!=='open')throw new HttpError(409,'Đề xuất đã được xử lý.');
        const patch=suggestionPatch(row.base_state,row.proposed_content,state);
        const region=patch?.regions.length===1?patch.regions[0]:undefined;
        if(!region?.stale||!region.resolvable||!region.current||region.anchor!==body.anchor||region.currentIndex===null)throw new HttpError(409,'Vùng xung đột đã đổi hoặc không thể xử lý theo văn bản thuần.');
        const node:DocumentContent={...region.current,content:body.resolvedText?[{type:'text',text:body.resolvedText}]:[]};
        const live=validateContent(storedContent(state)),nodes=[...(live.content??[])];
        nodes[region.currentIndex]=node;
        const result=content({type:'doc',content:nodes});
        if(newBrokenReferences(live,live,result).length)throw new HttpError(409,'Nội dung tạo tham chiếu mất đích.');
        await tx.query("UPDATE review_suggestions SET status='accepted',reviewed_at=now(),reviewed_by=$1,accepted_revision=$2 WHERE id=$3",[user.id,currentRevision+1,p.suggestionId]);
        return {content:result,patch:(doc:Y.Doc)=>patchMergeBlocks(doc,[[region.currentIndex!,node]])};
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true,revision:acceptedRevision};
    });
    app.post(`${route}/suggestions/:suggestionId/resolve-regions`,async request=>{
      const user=await currentUser(this.db,request),p=suggestionIds.parse(request.params);
      const choice=z.object({anchor:z.string().min(1).max(4096),action:z.enum(['current','proposed','text']),text:z.string().max(100000).optional()}).strict();
      const body=z.object({expectedRevision:revision,choices:z.array(choice).min(1).max(100)}).strict().parse(request.body);
      const acceptedRevision=await this.collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'suggestion',async(tx,currentRevision,state)=>{
        const row=(await tx.query<{status:string;base_state:Uint8Array;proposed_content:DocumentContent}>('SELECT status,base_state,proposed_content FROM review_suggestions WHERE id=$1 AND branch_id=$2 FOR UPDATE',[p.suggestionId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy đề xuất.');
        if(row.status!=='open')throw new HttpError(409,'Đề xuất đã được xử lý.');
        const patch=suggestionPatch(row.base_state,row.proposed_content,state);
        if(!patch||patch.structure||!patch.regions.length||!patch.regions.some(r=>r.stale))throw new HttpError(409,'Không còn nhóm xung đột có thể duyệt theo vùng.');
        const choices=new Map(body.choices.map(c=>[c.anchor,c]));
        if(choices.size!==body.choices.length||choices.size!==patch.regions.length||patch.regions.some(r=>!choices.has(r.anchor)))throw new HttpError(400,'Cần quyết định đúng một lần cho mỗi vùng.');
        const live=validateContent(storedContent(state)),nodes=[...(live.content??[])],edits:[number,DocumentContent][]=[];
        const used=new Set<number>();
        for(const region of patch.regions){
          const decision=choices.get(region.anchor)!;
          if(decision.action!=='text'&&decision.text!==undefined)throw new HttpError(400,'Nội dung tùy chỉnh không phù hợp lựa chọn.');
          if(region.currentIndex===null||!region.current){
            if(decision.action!=='current')throw new HttpError(409,'Vùng mất mốc chỉ có thể giữ hiện trạng. Không tự chèn vào vị trí suy đoán.');
            continue;
          }
          if(used.has(region.currentIndex)||!isDeepStrictEqual(nodes[region.currentIndex],region.current))throw new HttpError(409,'Mốc vùng không còn duy nhất.');
          used.add(region.currentIndex);
          if(decision.action==='current')continue;
          let node=region.after;
          if(decision.action==='text'){
            if(!region.resolvable||decision.text===undefined)throw new HttpError(400,'Chỉ vùng văn bản thuần có thể nhập kết quả bằng chữ.');
            node={...region.current,content:decision.text?[{type:'text',text:decision.text}]:[]};
          }
          if(node.type!==region.current.type)throw new HttpError(409,'Không thể thay loại vùng bằng thao tác này.');
          nodes[region.currentIndex]=node;edits.push([region.currentIndex,node]);
        }
        const result=content({type:'doc',content:nodes});
        await assertDocumentAssets(tx,p.id,result);
        if(newBrokenReferences(live,live,result).length)throw new HttpError(409,'Nội dung tạo tham chiếu mất đích.');
        await tx.query("UPDATE review_suggestions SET status='accepted',reviewed_at=now(),reviewed_by=$1,accepted_revision=$2 WHERE id=$3",[user.id,currentRevision+1,p.suggestionId]);
        await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),p.id,p.branchId,user.id,'review.suggestion.regions',JSON.stringify({suggestionId:p.suggestionId,previousRevision:currentRevision,choices:body.choices.map(c=>({anchor:c.anchor,action:c.action}))})]);
        return {content:result,patch:(doc:Y.Doc)=>patchMergeBlocks(doc,edits)};
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true,revision:acceptedRevision};
    });
    app.post(`${route}/suggestions/:suggestionId/resolve-structure`,async request=>{
      const user=await currentUser(this.db,request),p=suggestionIds.parse(request.params);
      const body=z.object({expectedRevision:revision,action:z.literal('proposed')}).strict().parse(request.body);
      const acceptedRevision=await this.collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'suggestion',async(tx,currentRevision,state)=>{
        const row=(await tx.query<{status:string;base_state:Uint8Array;proposed_content:DocumentContent}>('SELECT status,base_state,proposed_content FROM review_suggestions WHERE id=$1 AND branch_id=$2 FOR UPDATE',[p.suggestionId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy đề xuất.');
        if(row.status!=='open')throw new HttpError(409,'Đề xuất đã được xử lý.');
        const patch=suggestionPatch(row.base_state,row.proposed_content,state);
        if(!patch?.structuralReview?.safe||!patch.structure||patch.applicable)throw new HttpError(409,'Vùng cấu trúc không còn đủ mốc để thay thế an toàn.');
        const live=validateContent(storedContent(state)),result=content(patch.content);
        await assertDocumentAssets(tx,p.id,result);
        if(newBrokenReferences(live,live,result).length)throw new HttpError(409,'Nội dung tạo tham chiếu mất đích.');
        await tx.query("UPDATE review_suggestions SET status='accepted',reviewed_at=now(),reviewed_by=$1,accepted_revision=$2 WHERE id=$3",[user.id,currentRevision+1,p.suggestionId]);
        await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),p.id,p.branchId,user.id,'review.suggestion.structure',JSON.stringify({suggestionId:p.suggestionId,previousRevision:currentRevision,action:body.action})]);
        return {content:result,patch:(doc:Y.Doc)=>patchMergeStructure(doc,patch.structure!)};
      });
      this.collaboration.broadcastCommentsChanged(p.id,p.branchId);
      return {ok:true,revision:acceptedRevision};
    });
    app.post(`${route}/suggestions/:suggestionId/reject`,async request=>{
      const user=await currentUser(this.db,request),p=suggestionIds.parse(request.params);
      await this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id,true);
        const row=(await tx.query("UPDATE review_suggestions SET status='rejected',reviewed_at=now(),reviewed_by=$1 WHERE id=$2 AND branch_id=$3 AND status='open' RETURNING id",[user.id,p.suggestionId,p.branchId])).rows[0];
        if(!row)throw new HttpError(409,'Đề xuất không còn mở hoặc không thuộc nhánh này.');
      });this.collaboration.broadcastCommentsChanged(p.id,p.branchId);return {ok:true};
    });

    app.get(`${route}/versions`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);
      const q=z.object({limit:z.coerce.number().int().min(1).max(100).default(100),cursor:z.string().max(100).optional(),query:z.string().trim().max(100).default(''),kind:z.string().max(32).default('all'),author:z.string().max(100).default('all')}).strict().parse(request.query);
      return this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);
        if(q.cursor&&!(await tx.query('SELECT id FROM document_snapshots WHERE branch_id=$1 AND id=$2',[p.branchId,q.cursor])).rows.length)throw new HttpError(400,'Mốc phân trang không hợp lệ.');
        const rows=(await tx.query<Version>(`SELECT ${versionFields.replace(',s.state','')} FROM document_snapshots s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=COALESCE(s.actor_id,b.created_by) WHERE s.branch_id=$1 AND ($2='' OR strpos(lower(COALESCE(s.name,CASE WHEN s.revision=0 THEN 'Bản đầu tiên' ELSE 'Phiên bản '||s.revision::text END)||' '||u.name),lower($2))>0) AND ($3='all' OR s.kind=$3) AND ($4='all' OR COALESCE(s.actor_id,b.created_by)=$4) AND ($5::text IS NULL OR (s.created_at,s.id)<(SELECT created_at,id FROM document_snapshots WHERE branch_id=$1 AND id=$5)) ORDER BY s.created_at DESC,s.id DESC LIMIT $6`,[p.branchId,q.query,q.kind,q.author,q.cursor??null,q.limit+1])).rows;
        const authors=(await tx.query<{id:string;name:string}>(`SELECT DISTINCT u.id,u.name FROM document_snapshots s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=COALESCE(s.actor_id,b.created_by) WHERE s.branch_id=$1 ORDER BY u.name,u.id`,[p.branchId])).rows;
        return {versions:rows.slice(0,q.limit).map(row=>version(row)),nextCursor:rows.length>q.limit?rows[q.limit-1]!.id:null,authors};
      });
    });
    app.post(`${route}/versions`,async(request,reply)=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params),body=z.object({name:z.string().trim().min(1).max(100)}).parse(request.body);
      const row=await this.db.transaction(async tx=>{
        const current=await branch(tx,p.id,p.branchId,user.id,true,true);
        await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),p.id,p.branchId,user.id,'version.named',JSON.stringify({revision:current.revision})]);
        return (await tx.query<Version>(`WITH inserted AS (INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,'named') RETURNING *) SELECT ${versionFields} FROM inserted s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=COALESCE(s.actor_id,b.created_by)`,[randomUUID(),p.branchId,Buffer.from(binary(current.state)),current.revision,body.name,user.id])).rows[0]!;
      });return reply.code(201).send({version:version(row)});
    });
    app.get(`${route}/versions/:versionId/compare`,async request=>{
      const user=await currentUser(this.db,request),p=versionIds.parse(request.params),q=z.object({baseId:z.string().min(1).max(100)}).strict().parse(request.query);
      return this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);
        const rows=(await tx.query<Version>(`SELECT ${versionFields} FROM document_snapshots s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=COALESCE(s.actor_id,b.created_by) WHERE s.branch_id=$1 AND s.id IN ($2,$3)`,[p.branchId,p.versionId,q.baseId])).rows;
        const a=rows.find(r=>r.id===q.baseId),b=rows.find(r=>r.id===p.versionId);if(!a||!b)throw new HttpError(404,'Không tìm thấy phiên bản đối chiếu.');
        const start=Math.min(a.revision,b.revision),end=Math.max(a.revision,b.revision);
        const attribution=(await tx.query<{id:string;name:string;count:number}>(`SELECT u.id,u.name,count(*)::int AS count FROM document_updates d JOIN users u ON u.id=d.actor_id WHERE d.branch_id=$1 AND d.revision>$2 AND d.revision<=$3 AND d.update_data<>decode('0000','hex') GROUP BY u.id,u.name ORDER BY u.id`,[p.branchId,start,end])).rows;
        const before=versionSnapshot(a.state),after=versionSnapshot(b.state);
        const complete=attribution.reduce((n,r)=>n+Number(r.count),0)===end-start;
        // Reconstruct committed per-update deltas, not guessed character authors.
        // Bound both replay and response size, omit provenance if any gap exists.
        type HistoryDelta={revision:number;actor:{id:string;name:string};before:DocumentContent;after:DocumentContent;layoutChanged:boolean};
        let changes:HistoryDelta[]|null=null;
        if(!('experimentalOrder' in before)&&!('experimentalOrder' in after)&&complete&&end-start<=30&&a.revision<=b.revision){
          const updates=(await tx.query<{revision:number;actorId:string;actorName:string;update_data:Uint8Array}>(`SELECT d.revision,d.actor_id AS "actorId",u.name AS "actorName",d.update_data FROM document_updates d JOIN users u ON u.id=d.actor_id WHERE d.branch_id=$1 AND d.revision>$2 AND d.revision<=$3 AND d.update_data<>decode('0000','hex') ORDER BY d.revision,d.id LIMIT 31`,[p.branchId,start,end])).rows;
          if(updates.length===end-start&&updates.reduce((sum,u)=>sum+binary(u.update_data).byteLength,0)<=8_000_000){
            const y=new Y.Doc();try{
              Y.applyUpdate(y,binary(a.state));let previous=storedSnapshot(a.state),size=0;
              const deltas:HistoryDelta[]=[];
              for(const [index,u] of updates.entries()){
                if(u.revision!==start+index+1)throw Error('History gap');
                Y.applyUpdate(y,binary(u.update_data));if(y.store.pendingStructs||y.store.pendingDs)throw Error('History gap');
                const current={content:readContent(y),pageLayout:readPageLayout(y)},layoutChanged=!isDeepStrictEqual(previous.pageLayout,current.pageLayout);
                if(!isDeepStrictEqual(previous.content,current.content)||layoutChanged){
                  size+=JSON.stringify(previous.content).length+JSON.stringify(current.content).length;if(size>1_000_000)throw Error('History comparison too large');
                  deltas.push({revision:u.revision,actor:{id:u.actorId,name:u.actorName},before:previous.content,after:current.content,layoutChanged});
                }previous=current;
              }
              if(isDeepStrictEqual(previous,after))changes=deltas;
            }catch{/* Missing or too-large historical evidence: show snapshot comparison only. */}finally{y.destroy();}
          }
        }
        return {before:version(a,true),after:version(b,true),actors:attribution,complete,changes,layoutChanged:!isDeepStrictEqual(before.pageLayout,after.pageLayout)};
      });
    });
    app.get(`${route}/version-audit`,async request=>{
      const user=await currentUser(this.db,request),p=branchIds.parse(request.params);
      return this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);
        const rows=(await tx.query<{id:string;kind:string;actorName:string|null;createdAt:Date|string;revision:number|null}>(`SELECT a.id,a.event_type AS kind,u.name AS "actorName",a.created_at AS "createdAt",CASE WHEN jsonb_typeof(a.payload->'revision')='number' THEN (a.payload->>'revision')::int ELSE NULL END AS revision FROM sync_audit a LEFT JOIN users u ON u.id=a.actor_id WHERE a.document_id=$1 AND a.branch_id=$2 AND (a.event_type LIKE 'review.%' OR a.event_type LIKE 'version.%' OR a.event_type LIKE 'merge.%') ORDER BY a.created_at DESC,a.id DESC LIMIT 100`,[p.id,p.branchId])).rows;
        return {events:rows.map(r=>({...r,createdAt:new Date(r.createdAt).toISOString()}))};
      });
    });
    app.get(`${route}/versions/:versionId`,async request=>{
      const user=await currentUser(this.db,request),p=versionIds.parse(request.params),current=await branch(this.db,p.id,p.branchId,user.id);
      const row=(await this.db.query<Version>(`SELECT ${versionFields} FROM document_snapshots s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=COALESCE(s.actor_id,b.created_by) WHERE s.id=$1 AND s.branch_id=$2`,[p.versionId,p.branchId])).rows[0];
      if(!row)throw new HttpError(404,'Không tìm thấy phiên bản.');return {version:version(row,true),currentRevision:current.revision};
    });
    app.post(`${route}/versions/:versionId/restore`,async request=>{
      const user=await currentUser(this.db,request),p=versionIds.parse(request.params),body=z.object({expectedRevision:revision}).parse(request.body);
      const restoredRevision=await this.collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'restore',async (tx,_revision,currentState)=>{
        const row=(await tx.query<{state:Uint8Array}>('SELECT state FROM document_snapshots WHERE id=$1 AND branch_id=$2',[p.versionId,p.branchId])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy phiên bản.');
        const current=new Y.Doc(),saved=new Y.Doc();
        try{
          Y.applyUpdate(current,binary(currentState));Y.applyUpdate(saved,binary(row.state));
          if(captureExperimentalOrderLog(current).size||captureExperimentalOrderLog(saved).size){
            if(!this.collaboration.experimentalTableOrderEnabled)throw new HttpError(409,'Khôi phục thứ tự thử nghiệm chưa được bật.');
            // Validate before preparing the transactional patch. A failed
            // mixed restore is rejected rather than dropping the order log.
            try{restoreExperimentalOrder(current,saved,randomUUID);}
            catch(error){throw new HttpError(409,error instanceof Error?error.message:'Không thể khôi phục thứ tự.');}
            return {...storedSnapshot(row.state),patch:(doc:Y.Doc)=>{
              const snapshot=new Y.Doc();
              try{Y.applyUpdate(snapshot,binary(row.state));restoreExperimentalOrder(doc,snapshot,randomUUID);}
              finally{snapshot.destroy();}
            }};
          }
          return storedSnapshot(row.state);
        }finally{current.destroy();saved.destroy();}
      });return {ok:true,revision:restoredRevision};
    });
  }
}
