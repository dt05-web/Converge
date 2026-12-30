import {randomUUID} from 'node:crypto';
import type {Queryable} from './database.js';
import {HttpError} from './security.js';

export async function commentEvent(tx:Queryable,commentId:string,actorId:string,kind:string,detail:Record<string,unknown>={}){
  await tx.query('INSERT INTO review_comment_events(id,comment_id,actor_id,kind,detail) VALUES($1,$2,$3,$4,$5)',[randomUUID(),commentId,actorId,kind,JSON.stringify(detail)]);
}
export async function eligibleMember(tx:Queryable,documentId:string,userId:string){
  const member=(await tx.query<{user_id:string}>('SELECT user_id FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now())',[documentId,userId])).rows[0];
  if(!member)throw new HttpError(400,'Người nhận phải là thành viên còn quyền truy cập tài liệu.');
}
export async function notifyComment(tx:Queryable,documentId:string,commentId:string,actorId:string,recipientId:string,kind:string){
  if(actorId===recipientId)return;
  await tx.query(`INSERT INTO review_notifications(id,comment_id,recipient_id,actor_id,kind)
    SELECT $1,$2,m.user_id,$3,$4 FROM document_members m WHERE m.document_id=$5 AND m.user_id=$6 AND (m.access_expires_at IS NULL OR m.access_expires_at>now())`,[randomUUID(),commentId,actorId,kind,documentId,recipientId]);
}
/** Mentions are explicit @email tokens selected from authenticated members.
 * Do not resolve arbitrary display names or deliver to non-members. */
export async function notifyMentions(tx:Queryable,documentId:string,commentId:string,actorId:string,body:string,previous=''){
  const extract=(s:string)=>new Set(Array.from(s.matchAll(/(?:^|\s)@([a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi),m=>m[1]!.toLowerCase()));
  const before=extract(previous),emails=[...extract(body)].filter(e=>!before.has(e));
  if(emails.length>20)throw new HttpError(400,'Tối đa 20 người được nhắc trong một bình luận.');
  for(const email of emails){
    const member=(await tx.query<{user_id:string}>('SELECT m.user_id FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1 AND lower(u.email)=$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now())',[documentId,email])).rows[0];
    if(!member)throw new HttpError(400,'Chỉ có thể nhắc thành viên đang có quyền truy cập tài liệu.');
    await notifyComment(tx,documentId,commentId,actorId,member.user_id,'mention');
  }
}
