import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ChatMessage } from '@converge/shared';
import type { Collaboration } from './collaboration.js';
import type { Database, Queryable } from './database.js';
import { currentUser, documentRole, HttpError, type User } from './security.js';

interface ChatRow {
  id:string;documentId:string;body:string;createdAt:Date|string;
  userId:string;userName:string;recipientId:string|null;channel_key?:string;
  sequence:string|number;clientMessageId:string;replyId:string|null;
  replyBody:string|null;replyUserId:string|null;replyUserName:string|null;
}
interface ReadRow { user_id:string;channel_key:string;last_message_id:string|null;read_at:Date|string }
const fields=`m.id,m.document_id AS "documentId",m.body,m.created_at AS "createdAt",
  m.user_id AS "userId",u.name AS "userName",m.recipient_id AS "recipientId",
  m.channel_sequence AS sequence,m.client_message_id AS "clientMessageId",
  parent.id AS "replyId",left(parent.body,180) AS "replyBody",parent.user_id AS "replyUserId",
  parent_user.name AS "replyUserName"`;
const joins=`JOIN users u ON u.id=m.user_id
  LEFT JOIN chat_messages parent ON parent.id=m.reply_to_id AND parent.document_id=m.document_id
    AND parent.conversation_key=m.conversation_key
  LEFT JOIN users parent_user ON parent_user.id=parent.user_id`;
const scoped=`m.document_id=$1 AND m.conversation_key=chat_conversation_key($2::text,$3::text)`;
const ids=z.object({id:z.uuid()});
const visible=`SELECT m.*,CASE WHEN m.recipient_id IS NULL THEN 'group' ELSE 'dm:' || CASE WHEN m.user_id=$2 THEN m.recipient_id ELSE m.user_id END END AS channel_key FROM chat_messages m WHERE m.document_id=$1 AND (m.recipient_id IS NULL OR m.user_id=$2 OR m.recipient_id=$2)`;

function message(row:ChatRow):ChatMessage {
  const replyTo = row.replyId ? {
    id:row.replyId, body:row.replyBody!, user:{id:row.replyUserId!,name:row.replyUserName!},
  } : null;
  return {id:row.id,documentId:row.documentId,user:{id:row.userId,name:row.userName},
    recipientId:row.recipientId,body:row.body,createdAt:new Date(row.createdAt).toISOString(),
    sequence:Number(row.sequence),clientMessageId:row.clientMessageId,replyTo};
}
function channelKey(peerId:string|null):string {return peerId?`dm:${peerId}`:'group';}

async function authorizeChannel(db:Queryable,documentId:string,userId:string,peerId:string|null):Promise<void> {
  await documentRole(db,documentId,userId);
  if(peerId) {
    if(peerId===userId) throw new HttpError(400,'Hãy chọn một thành viên khác để nhắn riêng.');
    await documentRole(db,documentId,peerId);
  }
}

export class ChatService {
  constructor(private db:Database,private collaboration:Collaboration) {}

  async typing(documentId:string,user:User,recipientId:string|null,isTyping:boolean):Promise<void> {
    if(recipientId!==null && !z.uuid().safeParse(recipientId).success) throw new HttpError(400,'Người nhận không hợp lệ.');
    try {await authorizeChannel(this.db,documentId,user.id,recipientId);}
    catch(error) {
      if(error instanceof HttpError && error.statusCode===404) throw new HttpError(400,'Người nhận không còn trong tài liệu.');
      throw error;
    }
    await this.collaboration.broadcastDocument(documentId,{
      type:'chat-typing',userId:user.id,user:{id:user.id,name:user.name},recipientId,isTyping,expiresAt:Date.now()+5000,
    },recipientId?[user.id,recipientId]:undefined);
  }

  register(app:FastifyInstance):void {
    app.get('/api/documents/:id/messages',async request=>{
      const user=await currentUser(this.db,request),{id}=ids.parse(request.params);
      const query=z.object({
        peerId:z.uuid().optional(),before:z.uuid().optional(),after:z.union([z.uuid(),z.literal('0')]).optional(),
        around:z.uuid().optional(),q:z.string().trim().max(200).optional(),senderId:z.uuid().optional(),
        limit:z.coerce.number().int().min(1).max(100).default(50),
      }).parse(request.query);
      const peerId=query.peerId??null;
      await authorizeChannel(this.db,id,user.id,peerId);
      if ([query.before,query.after,query.around].filter(Boolean).length>1 ||
          (query.around && (query.q || query.senderId))) {
        throw new HttpError(400,'Hãy dùng một mốc phân trang trong cuộc trò chuyện.');
      }
      const scopeParams=[id,user.id,peerId];
      const cursorId=query.before??query.after??query.around;
      let sequence:string|number|null=null;
      if (cursorId && cursorId!=='0') {
        const cursor=await this.db.query<{sequence:string}>(`SELECT m.channel_sequence AS sequence FROM chat_messages m WHERE ${scoped} AND m.id=$4`,[...scopeParams,cursorId]);
        if (!cursor.rows.length) throw new HttpError(400,'Mốc lịch sử không thuộc cuộc trò chuyện này.');
        sequence=cursor.rows[0]!.sequence;
      }
      const select=`SELECT ${fields} FROM chat_messages m ${joins} WHERE ${scoped}`;
      if (query.around) {
        const olderLimit=Math.floor((query.limit-1)/2);
        const newerLimit=query.limit-olderLimit;
        const older=(await this.db.query<ChatRow>(
          `${select} AND m.channel_sequence<$4 ORDER BY m.channel_sequence DESC LIMIT $5`,
          [...scopeParams,sequence,olderLimit+1])).rows;
        const newer=(await this.db.query<ChatRow>(
          `${select} AND m.channel_sequence>=$4 ORDER BY m.channel_sequence LIMIT $5`,
          [...scopeParams,sequence,newerLimit+1])).rows;
        const page=[...older.slice(0,olderLimit).reverse(),...newer.slice(0,newerLimit)];
        return {messages:page.map(message),nextCursor:older.length>olderLimit?page[0]!.id:null,
          newerCursor:newer.length>newerLimit?page.at(-1)!.id:null};
      }
      const forward=query.after!==undefined;
      const rows=(await this.db.query<ChatRow>(`${select}
        AND ($4::bigint IS NULL OR m.channel_sequence ${forward?'>':'<'} $4)
        AND ($5::text IS NULL OR strpos(lower(m.body),lower($5))>0)
        AND ($6::text IS NULL OR m.user_id=$6)
        ORDER BY m.channel_sequence ${forward?'ASC':'DESC'} LIMIT $7`,
        [...scopeParams,sequence,query.q||null,query.senderId??null,query.limit+1])).rows;
      const page=rows.slice(0,query.limit);
      const nextCursor=rows.length>query.limit?page.at(-1)!.id:null;
      return {messages:(forward?page:page.reverse()).map(message),nextCursor};
    });

    app.post('/api/documents/:id/messages',{config:{rateLimit:{max:60,timeWindow:'1 minute'}}},async(request,reply)=>{
      const user=await currentUser(this.db,request),{id}=ids.parse(request.params);
      const body=z.object({body:z.string().trim().min(1).max(2000),clientMessageId:z.uuid(),recipientId:z.uuid().nullable().optional(),
        replyToId:z.uuid().nullish(),expectedSenderId:z.uuid().optional()}).parse(request.body);
      if (body.expectedSenderId && body.expectedSenderId!==user.id) throw new HttpError(403,'Tài khoản đăng nhập đã thay đổi.');
      const recipientId=body.recipientId??null;
      const result=await this.db.transaction(async tx=>{
        // Chat is available to every document member, including read-only document viewers.
        await authorizeChannel(tx,id,user.id,recipientId);
        if (body.replyToId) {
          const parent=await tx.query(`SELECT m.id FROM chat_messages m WHERE ${scoped} AND m.id=$4`,[id,user.id,recipientId,body.replyToId]);
          if (!parent.rows.length) throw new HttpError(400,'Tin được trả lời không thuộc cuộc trò chuyện này.');
        }
        const inserted=(await tx.query<{id:string}>(
          'INSERT INTO chat_messages(id,document_id,user_id,client_message_id,body,recipient_id,reply_to_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(document_id,user_id,client_message_id) DO NOTHING RETURNING id',
          [randomUUID(),id,user.id,body.clientMessageId,body.body,recipientId,body.replyToId??null],
        )).rows[0];
        const row=(await tx.query<ChatRow>(`SELECT ${fields} FROM chat_messages m ${joins} WHERE m.document_id=$1 AND m.user_id=$2 AND m.client_message_id=$3`,[id,user.id,body.clientMessageId])).rows[0]!;
        if(row.recipientId!==recipientId || row.body!==body.body || row.replyId!==(body.replyToId??null)) {
          throw new HttpError(409,'Mã gửi đã được dùng cho một tin nhắn khác.');
        }
        return {message:message(row),inserted:Boolean(inserted)};
      });
      if(result.inserted) {
        try {await this.collaboration.broadcastDocument(id,{type:'chat-message',message:result.message},recipientId?[user.id,recipientId]:undefined);}
        catch {request.log.warn('Chat committed; realtime delivery deferred to history reload');}
      }
      return reply.code(result.inserted?201:200).send({message:result.message});
    });

    app.post('/api/documents/:id/messages/read',async request=>{
      const user=await currentUser(this.db,request),{id}=ids.parse(request.params);
      const body=z.object({peerId:z.uuid().nullable().optional(),lastMessageId:z.uuid().optional()}).parse(request.body??{});
      const peerId=body.peerId??null,key=channelKey(peerId);
      const result=await this.db.transaction(async tx=>{
        await authorizeChannel(tx,id,user.id,peerId);
        const rows=(await tx.query<{id:string}>(`SELECT m.id FROM chat_messages m WHERE ${scoped}${body.lastMessageId?' AND m.id=$4':''} ORDER BY m.channel_sequence DESC LIMIT 1`,[id,user.id,peerId,...body.lastMessageId?[body.lastMessageId]:[]])).rows;
        if(body.lastMessageId && !rows[0]) throw new HttpError(400,'Tin nhắn không thuộc cuộc trò chuyện này.');
        const latestId=rows[0]?.id??null;
        // Create the per-reader/channel lock row first so two first-time reads cannot move the cursor backwards.
        await tx.query('INSERT INTO chat_reads(document_id,user_id,channel_key,last_message_id) VALUES($1,$2,$3,NULL) ON CONFLICT(document_id,user_id,channel_key) DO NOTHING',[id,user.id,key]);
        const old=(await tx.query<ReadRow>('SELECT user_id,channel_key,last_message_id,read_at FROM chat_reads WHERE document_id=$1 AND user_id=$2 AND channel_key=$3 FOR UPDATE',[id,user.id,key])).rows[0];
        if(old?.last_message_id) {
          if(!latestId || latestId===old.last_message_id) return {row:old,changed:false};
          const newest=(await tx.query<{id:string}>('SELECT id FROM chat_messages WHERE id=ANY($1::text[]) ORDER BY channel_sequence DESC LIMIT 1',[[latestId,old.last_message_id]])).rows[0];
          if(newest?.id!==latestId) return {row:old,changed:false};
        }
        const row=(await tx.query<ReadRow>('INSERT INTO chat_reads(document_id,user_id,channel_key,last_message_id) VALUES($1,$2,$3,$4) ON CONFLICT(document_id,user_id,channel_key) DO UPDATE SET last_message_id=EXCLUDED.last_message_id,read_at=now() RETURNING user_id,channel_key,last_message_id,read_at',[id,user.id,key,latestId])).rows[0]!;
        return {row,changed:true};
      });
      const receipt={userId:user.id,peerId,lastMessageId:result.row.last_message_id,readAt:new Date(result.row.read_at).toISOString()};
      if(result.changed) await this.collaboration.broadcastDocument(id,{type:'chat-read',...receipt},peerId?[user.id,peerId]:undefined);
      return {receipt};
    });

    app.get('/api/documents/:id/conversations',async request=>{
      const user=await currentUser(this.db,request),{id}=ids.parse(request.params);
      await documentRole(this.db,id,user.id);
      const peers=(await this.db.query<{id:string;name:string;email:string}>('SELECT u.id,u.name,u.email FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1 AND m.user_id<>$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) ORDER BY u.name',[id,user.id])).rows;
      const latest=(await this.db.query<ChatRow>(`WITH visible AS (${visible}) SELECT DISTINCT ON(m.channel_key) ${fields},m.channel_key FROM visible m ${joins} ORDER BY m.channel_key,m.channel_sequence DESC`,[id,user.id])).rows;
      const counts=(await this.db.query<{channel_key:string;unread_count:string|number}>(`WITH visible AS (${visible}) SELECT m.channel_key,count(*) AS unread_count FROM visible m LEFT JOIN chat_reads r ON r.document_id=m.document_id AND r.user_id=$2 AND r.channel_key=m.channel_key LEFT JOIN chat_messages cursor ON cursor.id=r.last_message_id WHERE m.user_id<>$2 AND (r.last_message_id IS NULL OR m.channel_sequence>cursor.channel_sequence) GROUP BY m.channel_key`,[id,user.id])).rows;
      const reads=(await this.db.query<ReadRow>("SELECT user_id,channel_key,last_message_id,read_at FROM chat_reads WHERE document_id=$1 AND (user_id=$2 OR channel_key='dm:' || $2)",[id,user.id])).rows;
      const lastByChannel=new Map(latest.map(row=>[row.channel_key!,message(row)]));
      const unreadByChannel=new Map(counts.map(row=>[row.channel_key,Number(row.unread_count)]));
      const readByChannel=new Map(reads.filter(row=>row.user_id===user.id).map(row=>[row.channel_key,row]));
      function summary(key:string) {
        const read=readByChannel.get(key);
        return {unreadCount:unreadByChannel.get(key)??0,lastMessage:lastByChannel.get(key)??null,lastReadMessageId:read?.last_message_id??null,lastReadAt:read?new Date(read.read_at).toISOString():null};
      }
      return {
        group:{kind:'group',...summary('group')},
        direct:peers.map(peer=>{
          const peerRead=reads.find(read=>read.user_id===peer.id && read.channel_key===`dm:${user.id}`);
          return {kind:'direct',peer,...summary(`dm:${peer.id}`),peerLastReadMessageId:peerRead?.last_message_id??null,peerLastReadAt:peerRead?new Date(peerRead.read_at).toISOString():null};
        }),
      };
    });
  }
}
