import { createHmac, randomUUID } from 'node:crypto';
import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import * as Y from 'yjs';
import {initProseMirrorDoc,absolutePositionToRelativePosition} from '@tiptap/y-tiptap';
import {editorSchema,isWordTextRange} from '@converge/shared';
import {commentEvent} from './review-activity.js';
import { accountEmailSchema, contentToText, listAssetReferences, createYDoc, experimentalExportSnapshot, isValidPageLayout, readContent, readPageLayout, writePageLayout, type DocumentContent, type PageLayout } from '@converge/shared';
import { loadConfig, type Config } from './config.js';
import { Database, binary, type Queryable } from './database.js';
import { Collaboration } from './collaboration.js';
import { ChatService } from './chat.js';
import { registerCalls } from './calls.js';
import { PresenceService } from './presence.js';
import { consumeVerification, requestVerification, requireMail, smtpSender, type SendVerification } from './email-verification.js';
import { ReviewService } from './review.js';
import { lockOwner, registerSharingRoutes } from './sharing.js';
import { registerApprovalRoutes } from './approval.js';
import {registerCitationLookup} from './citation-lookup.js';
import {registerSupportTools} from './support-tools.js';
import {registerDocumentEmail} from './document-email.js';
import { registerLanguageRoutes } from './language.js';
import { registerTranslationRoutes } from './language-translation.js';
import { loadLanguageRuntime,registerSpeechRoutes } from './language-runtime.js';
import {smtpInvitation,type SendInvitation} from './sharing-email.js';
import { RecoveryService } from './recovery.js';
import { registerMergeRoutes } from './merge/routes.js';
import { registerTrainingLab } from './lab/service.js';
import { registerSemanticV3 } from './lab/v3/merge-service.js';
import { registerV3Dashboard } from './lab/v3/dashboard-service.js';
import { registerAssistant } from './assistant/service.js';
import { registerWorkspaceAssistant } from './assistant/workspace.js';
import { registerAssistantLearning } from './assistant/learning.js';
import { loadAssistantProvider,createAssistantProvider,type AssistantProvider } from './assistant/provider.js';
import { registerAssistantEdits } from './assistant-edits.js';
import { registerOperationMerge } from './lab/deep/merge-service.js';
import { registerAIResearchOverview } from './ai-research-overview.js';
import { AssetStorage, registerAssetRoutes, copyDocumentAssets, importAssetEnvelope, prepareImportedAssets, persistImportedAssets } from './assets.js';
import {registerFolderRoutes,lockOrganization,legacyFolder,assignFolder,folderId} from './folders.js';
import { validationResponse } from './validation.js';
import {planPaneAction,applyPanePlan} from './document-panes.js';
import {checkedRichTemplate,readChip} from '@converge/shared';
import {fetchLinkPreview} from './link-preview.js';
import { checkOrigin, currentUser, documentGrant, documentPermissions, documentRole, hashPassword, hashToken, HttpError, rateLimitKey, requireOwner, requireWrite, sessionCookie, createSession, setSessionCookie, verifyPassword, type Role, type User } from './security.js';

export { hashPassword };
export { createAssistantProvider };
const email = accountEmailSchema.transform(value => value.toLowerCase());
const credentials = z.object({ email,password:z.string().min(10).max(128) });
const otp = z.string().regex(/^\d{6}$/);
const documentBody = z.object({ title:z.string().trim().min(1).max(180),content:z.record(z.string(),z.unknown()).optional(),pageLayout:z.custom<PageLayout>(isValidPageLayout).optional(),folderId:folderId.nullable().optional() });
const ids = z.object({ id:z.uuid() });
const branchFields = 'id,name,is_main AS "isMain",parent_branch_id AS "parentBranchId",revision,created_at AS "createdAt"';

function docContent(value: unknown): DocumentContent {
  if (!value || typeof value!=='object' || (value as {type?:string}).type!=='doc') throw new HttpError(400,'Nội dung tài liệu không hợp lệ.');
  if (JSON.stringify(value).length>1_000_000) throw new HttpError(413,'Nội dung tài liệu quá lớn.');
  let doc: Y.Doc | undefined;
  try { doc=createYDoc(value as DocumentContent); return readContent(doc); }
  catch { throw new HttpError(400,'Định dạng tài liệu không được hỗ trợ.'); }
  finally { doc?.destroy(); }
}

export async function buildApp(options: { config?:Config; database?:Database; httpRateLimitMax?:number; sendVerification?:SendVerification; sendInvitation?:SendInvitation; testOnlySkipEmailVerification?:true;testOnlyExperimentalTableOrder?:true;assistantProvider?:AssistantProvider } = {}) {
  const config=options.config??loadConfig();
  if(options.testOnlyExperimentalTableOrder&&(config.production||config.databaseUrl||!['localhost','127.0.0.1'].includes(new URL(config.publicOrigin).hostname)))throw Error('Experimental table ordering requires an isolated local test');
  const db=options.database??new Database(config);
  const sendVerification=options.sendVerification??(config.smtp && smtpSender(config.smtp));
  const sendInvitation=options.sendInvitation??(config.smtp?smtpInvitation(config.smtp,config.publicOrigin):undefined);
  const skipVerification = options.testOnlySkipEmailVerification === true && !config.production && !sendVerification;
  // Reserve the single-writer store before opening the embedded database.
  const assets=await AssetStorage.create(config);
  try { await db.open(); } catch (error) {
    try { await db.close(); } finally { await assets.close(); }
    throw error;
  }
  const app=Fastify({
    logger: config.logger && { serializers: {
      req: (request: FastifyRequest) => ({ method: request.method, path: request.url.split('?')[0], remoteAddress: request.ip }),
    } },
    bodyLimit: 1_500_000,
    trustProxy: config.trustProxy ? (_address: string, hop: number) => hop === 0 : false, // Single Caddy hop.
  });
  await app.register(cookie);
  await app.register(rateLimit,{max:options.httpRateLimitMax??180,timeWindow:'1 minute',keyGenerator:request=>rateLimitKey(db,request)});
  // A reconnect frame contains two bounded review snapshots in addition to
  // the <=1 MB CRDT delta. Ordinary update limits remain unchanged.
  await app.register(websocket,{options:{maxPayload:6_000_000}});
  let collaboration!:Collaboration;
  const presence=new PresenceService(db,config,async documentIds=>{
    for(const documentId of documentIds) await collaboration.refreshPresence(documentId);
  });
  collaboration=new Collaboration(db,config,presence,options.testOnlyExperimentalTableOrder===true);
  const chat=new ChatService(db,collaboration);
  const calls=registerCalls(app,db,config);
  collaboration.onAccessChange=calls.revoke;
  collaboration.setTypingHandler((documentId,user,recipientId,isTyping)=>chat.typing(documentId,user,recipientId,isTyping));

  app.addHook('onRequest',async(request,reply)=>{
    reply.header('X-Content-Type-Options','nosniff');
    reply.header('Referrer-Policy','same-origin');
    reply.header('Cache-Control','no-store');
    if (['POST','PATCH','PUT','DELETE'].includes(request.method)) checkOrigin(request,config);
  });
  app.setErrorHandler((error,request,reply)=>{
    if (error instanceof z.ZodError) return reply.code(400).send(validationResponse(error));
    if (error instanceof HttpError) return reply.code(error.statusCode).send({error:error.message});
    if ((error as {code?:string}).code==='23505') return reply.code(409).send({error:'Thông tin này đã tồn tại.'});
    const status=(error as {statusCode?:number}).statusCode;
    if (status && status>=400 && status<500) return reply.code(status).send({error:status===429?'Bạn thao tác quá nhanh. Hãy thử lại sau.':'Yêu cầu không hợp lệ.'});
    // PostgreSQL error details can contain an entire row, including private document content.
    request.log.error({route:request.routeOptions.url,code:(error as {code?:string}).code},'Request failed');
    return reply.code(500).send({error:'Đã xảy ra lỗi máy chủ. Vui lòng thử lại.'});
  });

  app.get('/api/health',async()=>({status:'ok',service:'converge-api'}));
  app.get('/api/ready',async()=>{await db.query('SELECT 1');return {status:'ready',storage:config.databaseUrl?'postgresql':'embedded-development'};});

  const accepted = {verificationRequired:true};
  const invalidOtp = () => new HttpError(400,'Mã xác nhận không đúng, đã hết hạn hoặc đã hết lượt thử. Hãy yêu cầu mã mới.');
  const otpKey = config.otpHmacSecret;
  app.post('/api/auth/register/request',{config:{rateLimit:{max:config.authRegisterLimit,timeWindow:'1 minute'}}},async(request,reply)=>{
    const body = z.object({email}).parse(request.body);
    const exists = await db.query('SELECT 1 FROM users WHERE email=$1',[body.email]);
    // Registration explicitly reports duplicates; keep the IP rate limit.
    if (exists.rows.length) return reply.code(409).send({error:'Email này đã được đăng ký. Vui lòng đăng nhập hoặc đặt lại mật khẩu.',fieldErrors:{email:'Email này đã được đăng ký.'}});
    const sent = await requestVerification(db,requireMail(sendVerification),otpKey,body.email,'register');
    return reply.code(202).send({...accepted,delivery:sent?'sent':'cooldown'});
  });
  app.post('/api/auth/register',{config:{rateLimit:{max:config.authRegisterLimit,timeWindow:'1 minute'}}},async(request,reply)=>{
    const body=credentials.extend({name:z.string().trim().min(2).max(80),otp:skipVerification?otp.optional():otp}).parse(request.body);
    const user:User={id:randomUUID(),email:body.email,name:body.name};
    const session=await db.transaction(async tx=>{
      if (!skipVerification && !await consumeVerification(tx,otpKey,body.email,'register',body.otp!)) return null;
      const exists = await tx.query('SELECT 1 FROM users WHERE email=$1',[body.email]);
      if (exists.rows.length) return { conflict: true as const };
      const inserted = await tx.query('INSERT INTO users(id,email,name,password_hash,email_verified_at) VALUES($1,$2,$3,$4,now()) ON CONFLICT(email) DO NOTHING RETURNING id',[user.id,user.email,user.name,await hashPassword(body.password)]);
      if (!inserted.rows.length) return { conflict: true as const };
      return { conflict: false as const, session: await createSession(tx,user.id,config) };
    });
    if (!session) throw invalidOtp();
    if (session.conflict) return reply.code(409).send({error:'Email này đã được đăng ký. Vui lòng đăng nhập hoặc đặt lại mật khẩu.',fieldErrors:{email:'Email này đã được đăng ký.'}});
    setSessionCookie(reply,session.session,config);
    return reply.code(201).send({user});
  });
  app.post('/api/auth/login',{config:{rateLimit:{max:12,timeWindow:'1 minute'}}},async(request,reply)=>{
    const body=credentials.extend({otp:otp.optional()}).parse(request.body);
    const row=(await db.query<User & {password_hash:string;email_verified_at:Date|null}>('SELECT id,email,name,password_hash,email_verified_at FROM users WHERE email=$1',[body.email])).rows[0];
    const {valid,needsUpgrade}=await verifyPassword(body.password,row?.password_hash);
    if (!row || !valid) throw new HttpError(401,'Email hoặc mật khẩu không đúng.');
    if (!skipVerification && !row.email_verified_at && !body.otp) {
      const sent = await requestVerification(db,requireMail(sendVerification),otpKey,body.email,'login');
      return reply.code(202).send({...accepted,delivery:sent?'sent':'cooldown'});
    }
    const session=await db.transaction(async tx=>{
      const current=(await tx.query<{password_hash:string;email_verified_at:Date|null}>(
        'SELECT password_hash,email_verified_at FROM users WHERE id=$1 FOR UPDATE',[row.id],
      )).rows[0];
      if (!current || current.password_hash!==row.password_hash) throw new HttpError(401,'Email hoặc mật khẩu không đúng.');
      if (!skipVerification && !current.email_verified_at) {
        if (!body.otp || !await consumeVerification(tx,otpKey,body.email,'login',body.otp)) return null;
        await tx.query('UPDATE users SET email_verified_at=now() WHERE id=$1',[row.id]);
      }
      if (needsUpgrade) await tx.query('UPDATE users SET password_hash=$1 WHERE id=$2',[await hashPassword(body.password),row.id]);
      return createSession(tx,row.id,config);
    });
    if (!session) throw invalidOtp();
    setSessionCookie(reply,session,config);
    return {user:{id:row.id,email:row.email,name:row.name}};
  });
  app.post('/api/auth/forgot-password',{config:{rateLimit:{max:8,timeWindow:'1 minute'}}},async(request,reply)=>{
    const body=z.object({email}).parse(request.body);
    // Match registration's explicit account-status UX; retain per-IP rate limits.
    const exists = await db.query('SELECT 1 FROM users WHERE email=$1',[body.email]);
    if (!exists.rows.length) return reply.code(404).send({error:'Email này chưa được đăng ký tài khoản Converge.',fieldErrors:{email:'Email này chưa được đăng ký tài khoản Converge.'}});
    const sent = await requestVerification(db,requireMail(sendVerification),otpKey,body.email,'reset');
    return reply.code(202).send({...accepted,delivery:sent?'sent':'cooldown'});
  });
  app.post('/api/auth/reset-password',{config:{rateLimit:{max:12,timeWindow:'1 minute'}}},async(request,reply)=>{
    const body=credentials.extend({otp}).parse(request.body);
    const sessions=await db.transaction(async tx=>{
      const account=(await tx.query<{id:string}>('SELECT id FROM users WHERE email=$1 FOR UPDATE',[body.email])).rows[0];
      if (!account || !await consumeVerification(tx,otpKey,body.email,'reset',body.otp)) return null;
      await tx.query('UPDATE users SET password_hash=$1,email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$2',[await hashPassword(body.password),account.id]);
      await tx.query("DELETE FROM email_otps WHERE email=$1 AND purpose='login'",[body.email]);
      return (await tx.query<{token_hash:string}>('DELETE FROM sessions WHERE user_id=$1 RETURNING token_hash',[account.id])).rows;
    });
    if (!sessions) throw invalidOtp();
    for (const {token_hash} of sessions) {
      collaboration.revokeSession(token_hash);
      await presence.revokeSession(token_hash).catch(() => request.log.warn('Presence refresh failed after session revocation'));
    }
    // A user resetting a different account keeps their own unrelated session.
    const cookie = request.cookies[sessionCookie];
    if (cookie && sessions.some(session => session.token_hash===hashToken(cookie))) reply.clearCookie(sessionCookie,{path:'/'});
    return {ok:true};
  });
  app.post('/api/auth/logout',async(request,reply)=>{
    const token=request.cookies[sessionCookie];
    if (token) {
      const sessionHash=hashToken(token);
      await db.query('DELETE FROM sessions WHERE token_hash=$1',[sessionHash]);
      collaboration.revokeSession(sessionHash);
      await presence.revokeSession(sessionHash);
    }
    reply.clearCookie(sessionCookie,{path:'/'});
    return {ok:true};
  });
  app.get('/api/auth/me',async request=>({user:await currentUser(db,request)}));
  app.patch('/api/auth/profile',{config:{rateLimit:{max:15,timeWindow:'1 minute'}}},async request=>{
    const user=await currentUser(db,request);
    const body=z.object({name:z.string().trim().min(2).max(80)}).strict().parse(request.body);
    const updated=(await db.query<User>('UPDATE users SET name=$1 WHERE id=$2 RETURNING id,email,name',[body.name,user.id])).rows[0];
    if(!updated)throw new HttpError(401,'Phiên đăng nhập đã hết hạn.');
    return {user:updated};
  });
  app.post('/api/auth/change-password',{config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async(request,reply)=>{
    const user=await currentUser(db,request);
    const body=z.object({currentPassword:z.string().min(1).max(128),newPassword:z.string().min(10).max(128)}).strict().parse(request.body);
    if(body.currentPassword===body.newPassword)throw new HttpError(400,'Mật khẩu mới phải khác mật khẩu hiện tại.');
    const old=(await db.query<{password_hash:string}>('SELECT password_hash FROM users WHERE id=$1',[user.id])).rows[0];
    if(!old||!(await verifyPassword(body.currentPassword,old.password_hash)).valid)throw new HttpError(400,'Mật khẩu hiện tại không đúng.');
    const passwordHash=await hashPassword(body.newPassword);
    const tokenHash=hashToken(request.cookies[sessionCookie]!);
    const revoked=await db.transaction(async tx=>{
      const locked=(await tx.query<{password_hash:string}>('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
      if(!locked||locked.password_hash!==old.password_hash)throw new HttpError(409,'Mật khẩu đã thay đổi. Vui lòng đăng nhập lại.');
      if(!(await tx.query('SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() FOR UPDATE',[tokenHash,user.id])).rows.length)throw new HttpError(401,'Phiên đăng nhập đã hết hạn.');
      await tx.query('UPDATE users SET password_hash=$1 WHERE id=$2',[passwordHash,user.id]);
      await tx.query("DELETE FROM email_otps WHERE email=$1 AND purpose IN ('login','reset')",[user.email]);
      return (await tx.query<{token_hash:string}>('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2 RETURNING token_hash',[user.id,tokenHash])).rows;
    });
    for(const {token_hash} of revoked){
      collaboration.revokeSession(token_hash);
      await presence.revokeSession(token_hash).catch(()=>request.log.warn('Presence refresh failed after password change'));
    }
    return {ok:true};
  });

  app.get('/api/rtc-config',async request=>{
    const user=await currentUser(db,request);
    const iceServers=[...config.iceServers];
    if (config.turnUrls.length && config.turnSecret) {
      const username=`${Math.floor(Date.now()/1000)+config.turnTtl}:${user.id}`;
      const credential=createHmac('sha1',config.turnSecret).update(username).digest('base64');
      iceServers.push({urls:config.turnUrls,username,credential});
    }
    return {iceServers};
  });

  async function documentView(documentId:string,userId:string) {
    const result=await db.query('SELECT d.id,d.title,d.owner_id AS "ownerId",(SELECT u.name FROM users u WHERE u.id=d.owner_id) AS "ownerName",d.created_at AS "createdAt",d.updated_at AS "updatedAt",d.shared_trashed_at AS "sharedTrashedAt",d.trash_revision AS "trashRevision",m.role,m.favorite,COALESCE((SELECT f.name FROM personal_folders f WHERE f.id=m.folder_id AND f.user_id=m.user_id),m.folder_name) AS "folderName",m.folder_id AS "folderId",m.organization_revision AS "organizationRevision",m.trashed_at AS "trashedAt",(SELECT b.id FROM branches b WHERE b.document_id=d.id AND b.is_main=true LIMIT 1) AS "mainBranchId" FROM documents d JOIN document_members m ON m.document_id=d.id WHERE d.id=$1 AND m.user_id=$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now())',[documentId,userId]);
    if (!result.rows[0]) throw new HttpError(404,'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.');
    return result.rows[0];
  }

  async function insertDocument(tx: Queryable, userId: string, title: string, state: Buffer, precreatedId?:string) {
    const documentId = precreatedId??randomUUID(), branchId = randomUUID();
    if(!precreatedId){
      await tx.query('INSERT INTO documents(id,owner_id,title) VALUES($1,$2,$3)', [documentId,userId,title]);
      await tx.query("INSERT INTO document_members(document_id,user_id,role) VALUES($1,$2,'owner')", [documentId,userId]);
    }
    await tx.query('INSERT INTO branches(id,document_id,name,is_main,state,base_state,created_by) VALUES($1,$2,$3,true,$4,$4,$5)', [branchId,documentId,'main',state,userId]);
    await tx.query("INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,0,'Bản đầu tiên',$4,'initial')", [randomUUID(),branchId,state,userId]);
    return documentId;
  }

  app.get('/api/documents',async request=>{
    const user=await currentUser(db,request);
    const result=await db.query('SELECT d.id,d.title,d.owner_id AS "ownerId",(SELECT u.name FROM users u WHERE u.id=d.owner_id) AS "ownerName",d.created_at AS "createdAt",d.updated_at AS "updatedAt",d.shared_trashed_at AS "sharedTrashedAt",d.trash_revision AS "trashRevision",m.role,m.favorite,COALESCE((SELECT f.name FROM personal_folders f WHERE f.id=m.folder_id AND f.user_id=m.user_id),m.folder_name) AS "folderName",m.folder_id AS "folderId",m.organization_revision AS "organizationRevision",m.trashed_at AS "trashedAt",(SELECT b.id FROM branches b WHERE b.document_id=d.id AND b.is_main=true LIMIT 1) AS "mainBranchId" FROM documents d JOIN document_members m ON m.document_id=d.id WHERE m.user_id=$1 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) ORDER BY d.updated_at DESC',[user.id]);
    return {documents:result.rows};
  });
  // Search and preview committed main-branch content only, after membership check.
  app.post('/api/documents/content-search',async request=>{
    const user=await currentUser(db,request);
    const body=z.object({query:z.string().trim().min(1).max(180),ids:z.array(z.uuid()).min(1).max(100)}).strict().parse(request.body);
    const rows=(await db.query<{id:string;state:Uint8Array}>(`SELECT d.id,b.state FROM documents d JOIN document_members m ON m.document_id=d.id JOIN branches b ON b.document_id=d.id AND b.is_main=true WHERE m.user_id=$1 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) AND d.id=ANY($2::text[])`,[user.id,[...new Set(body.ids)]])).rows;
    const query=body.query.normalize('NFC').toLocaleLowerCase('vi'),matches:string[]=[];
    for(const row of rows){const doc=new Y.Doc();try{Y.applyUpdate(doc,binary(row.state));if(contentToText(readContent(doc)).normalize('NFC').toLocaleLowerCase('vi').includes(query))matches.push(row.id);}finally{doc.destroy();}}
    return {matches};
  });
  app.post('/api/documents/previews',async request=>{
    const user=await currentUser(db,request),body=z.object({ids:z.array(z.uuid()).min(1).max(30)}).strict().parse(request.body);
    const rows=(await db.query<{id:string;state:Uint8Array}>(`SELECT d.id,b.state FROM documents d JOIN document_members m ON m.document_id=d.id JOIN branches b ON b.document_id=d.id AND b.is_main=true WHERE m.user_id=$1 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) AND d.id=ANY($2::text[])`,[user.id,[...new Set(body.ids)]])).rows;
    const previews:Record<string,string>={};
    for(const row of rows){const doc=new Y.Doc();try{Y.applyUpdate(doc,binary(row.state));previews[row.id]=contentToText(readContent(doc)).slice(0,1000);}finally{doc.destroy();}}
    return {previews};
  });
  app.post('/api/documents',{bodyLimit:16_000_000},async(request,reply)=>{
    const user=await currentUser(db,request);
    const body=documentBody.extend({importAssets:importAssetEnvelope.optional()}).parse(request.body);
    const content=body.content?docContent(body.content):undefined;
    const prepared=await prepareImportedAssets(body.importAssets,content?[content]:[]);
    const documentId=await db.transaction(async tx=>{
      if(body.folderId)await lockOrganization(tx,user.id);
      let newId:string|undefined,final=content;
      if(prepared){
        await currentUser(tx,request);
        newId=randomUUID();
        await tx.query('INSERT INTO documents(id,owner_id,title) VALUES($1,$2,$3)',[newId,user.id,body.title]);
        await tx.query("INSERT INTO document_members(document_id,user_id,role) VALUES($1,$2,'owner')",[newId,user.id]);
        [final]=await persistImportedAssets(tx,assets,newId,user.id,prepared,[content!]);
      }
      const doc=final?createYDoc(final):createYDoc();
      try{
        if(body.pageLayout)writePageLayout(doc,body.pageLayout);
        const id=await insertDocument(tx,user.id,body.title,Buffer.from(Y.encodeStateAsUpdate(doc)),newId);
        if(body.folderId)await assignFolder(tx,user.id,id,body.folderId);
        return id;
      }finally{doc.destroy();}
    });
    return reply.code(201).send({document:await documentView(documentId,user.id)});
  });
  // Import into a NEW private document atomically; never impersonate a
  // Word author as an authenticated Converge account or auto-accept revisions.
  app.post('/api/documents/import-word-review',{bodyLimit:17_000_000},async(request,reply)=>{
    const user=await currentUser(db,request);
    const source=z.object({body:z.string().min(1).max(3500),author:z.string().trim().min(1).max(300),date:z.string().max(64)}).strict();
    const comment=source.extend({from:z.number().int().min(1).max(2_000_000),to:z.number().int().min(1).max(2_000_000),quote:z.string().min(1).max(2000),resolved:z.boolean(),replies:z.array(source).max(100)}).strict();
    const body=documentBody.pick({title:true,pageLayout:true}).extend({content:z.record(z.string(),z.unknown()),comments:z.array(comment).min(1).max(200).optional(),proposed:z.record(z.string(),z.unknown()).optional(),provenance:z.string().max(150).optional(),importAssets:importAssetEnvelope.optional()}).strict().parse(request.body);
    if(!body.comments&&!body.proposed||!body.proposed&&body.provenance!==undefined||body.proposed&&!body.provenance?.trim())throw new HttpError(400,'Chọn nội dung rà soát Word hợp lệ.');
    if((body.comments??[]).reduce((n,c)=>n+1+c.replies.length,0)>500)throw new HttpError(400,'Tối đa 500 bình luận và phản hồi.');
    let content=docContent(body.content),proposed=body.proposed?docContent(body.proposed):undefined;
    const prepared=await prepareImportedAssets(body.importAssets,[content,...proposed?[proposed]:[]]);
    if(proposed&&editorSchema.nodeFromJSON(content).eq(editorSchema.nodeFromJSON(proposed)))throw new HttpError(400,'Không có thay đổi để duyệt.');
    // Validate Word anchors and metadata before writing any asset files.
    const sourceModel=editorSchema.nodeFromJSON(content);
    const importedText=(item:z.infer<typeof source>)=>{
      if(/[\u0000-\u001f\u007f]/u.test(item.author+item.date)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(item.body))throw new HttpError(400,'Metadata Word không hợp lệ.');
      return '[Nguồn Word: '+item.author+(item.date?' · '+item.date:'')+']\n'+item.body;
    };
    for(const c of body.comments??[]){
      if(!isWordTextRange(sourceModel,c.from,c.to)||sourceModel.textBetween(c.from,c.to,'\n')!==c.quote)throw new HttpError(400,'Neo Word không khớp nội dung nhập hoặc chứa đối tượng chưa hỗ trợ.');
      importedText(c);c.replies.forEach(importedText);
    }
    if(body.provenance&&/[\u0000-\u001f\u007f]/u.test(body.provenance))throw new HttpError(400,'Metadata đề xuất không hợp lệ.');
    const documentId=await db.transaction(async tx=>{
      let newId:string|undefined;
      if(prepared){
        await currentUser(tx,request);
        newId=randomUUID();
        await tx.query('INSERT INTO documents(id,owner_id,title) VALUES($1,$2,$3)',[newId,user.id,body.title]);
        await tx.query("INSERT INTO document_members(document_id,user_id,role) VALUES($1,$2,'owner')",[newId,user.id]);
        const remapped=await persistImportedAssets(tx,assets,newId,user.id,prepared,[content,...proposed?[proposed]:[]]);
        content=remapped[0]!;proposed=remapped[1];
      }
      const ydoc=createYDoc(content);
      try{
      if(body.pageLayout)writePageLayout(ydoc,body.pageLayout);
      const fragment=ydoc.getXmlFragment('content'),{doc:model,mapping}=initProseMirrorDoc(fragment,editorSchema);
      const threads=(body.comments??[]).map(c=>{
        if(!isWordTextRange(model,c.from,c.to)||model.textBetween(c.from,c.to,'\n')!==c.quote)throw new HttpError(400,'Neo Word không khớp nội dung nhập hoặc chứa đối tượng chưa hỗ trợ.');
        const anchor={quote:c.quote,from:c.from,to:c.to,relativeFrom:JSON.stringify(Y.relativePositionToJSON(absolutePositionToRelativePosition(c.from,fragment,mapping))),relativeTo:JSON.stringify(Y.relativePositionToJSON(absolutePositionToRelativePosition(c.to,fragment,mapping)))};
        return {anchor,body:importedText(c),resolved:c.resolved,original:{author:c.author,date:c.date},replies:c.replies.map(r=>({body:importedText(r),original:{author:r.author,date:r.date}}))};
      });
      const state=Buffer.from(Y.encodeStateAsUpdate(ydoc));
        const id=await insertDocument(tx,user.id,body.title,state,newId);
        const branchId=(await tx.query<{id:string}>('SELECT id FROM branches WHERE document_id=$1 AND is_main=true',[id])).rows[0]!.id;
        for(const thread of threads){
          const cid=randomUUID();
          await tx.query('INSERT INTO review_comments(id,branch_id,author_id,body,anchor,resolved,resolved_at) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $6::boolean THEN now() ELSE NULL END)',[cid,branchId,user.id,thread.body,JSON.stringify(thread.anchor),thread.resolved]);
          await commentEvent(tx,cid,user.id,'created',{source:'word-import',original:thread.original});
          for(const r of thread.replies){
            const rid=randomUUID();
            await tx.query('INSERT INTO review_comment_replies(id,comment_id,author_id,body,created_at) VALUES($1,$2,$3,$4,clock_timestamp())',[rid,cid,user.id,r.body]);
            await commentEvent(tx,cid,user.id,'reply-created',{replyId:rid,source:'word-import',original:r.original});
          }
          if(thread.resolved)await commentEvent(tx,cid,user.id,'resolved',{source:'word-import'});
        }
        if(proposed)await tx.query('INSERT INTO review_suggestions(id,branch_id,author_id,title,base_revision,base_state,proposed_content) VALUES($1,$2,$3,$4,0,$5,$6)',[randomUUID(),branchId,user.id,'Word: '+body.provenance,state,JSON.stringify(proposed)]);
        return id;
      }finally{ydoc.destroy();}
    });
    return reply.code(201).send({document:await documentView(documentId,user.id)});
  });
  // Compare authenticated persisted snapshots. Creation is atomic and uses
  // checked revisions rather than arbitrary client-supplied proposed content.
  app.post('/api/documents/:id/compare',async(request,reply)=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({branchId:z.uuid(),otherId:z.uuid(),otherBranchId:z.uuid(),create:z.boolean().default(false),expectedRevision:z.number().int().nonnegative().optional(),expectedOtherRevision:z.number().int().nonnegative().optional(),title:z.string().trim().min(1).max(180).optional()}).strict().parse(request.body);
    if(id===body.otherId&&body.branchId===body.otherBranchId)throw new HttpError(400,'Chọn hai tài liệu hoặc nhánh khác nhau.');
    const result=await db.transaction(async tx=>{
      const ids=[...new Set([id,body.otherId])].sort();
      for(const key of ids){
        await tx.query('SELECT id FROM documents WHERE id=$1 FOR SHARE',[key]);
        if(!(await documentPermissions(tx,key,user.id)).copy)throw new HttpError(403,'Không có quyền sao chép để so sánh tài liệu.');
      }
      const keys=[{id,branchId:body.branchId},{id:body.otherId,branchId:body.otherBranchId}].sort((a,b)=>a.branchId.localeCompare(b.branchId));
      const snapshots=new Map<string,{content:DocumentContent;layout:PageLayout;revision:number}>();
      for(const key of keys){
        const row=(await tx.query<{state:Uint8Array;revision:number}>(`SELECT b.state,b.revision FROM branches b JOIN document_members m ON m.document_id=b.document_id AND m.user_id=$3 WHERE b.document_id=$1 AND b.id=$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) FOR SHARE OF b,m`,[key.id,key.branchId,user.id])).rows[0];
        if(!row)throw new HttpError(404,'Không tìm thấy nhánh hoặc không có quyền truy cập.');
        const doc=new Y.Doc();try{Y.applyUpdate(doc,binary(row.state));snapshots.set(key.branchId,{content:docContent(readContent(doc)),layout:readPageLayout(doc),revision:row.revision});}finally{doc.destroy();}
      }
      const base=snapshots.get(body.branchId)!,other=snapshots.get(body.otherBranchId)!;
      // Deliberately scoped to self-contained text and rich structure. Never
      // silently flatten assets, document links, notes, or external references.
      const allowed=new Set(['doc','paragraph','heading','text','hardBreak','bulletList','orderedList','listItem','taskList','taskItem','blockquote','codeBlock','horizontalRule','table','tableRow','tableCell','tableHeader']);
      function supported(node:DocumentContent):boolean{return typeof node.type==='string'&&allowed.has(node.type)&&!(node.marks??[]).some(m=>m.type==='link'||m.type==='bookmark')&&Object.entries(node.attrs??{}).every(([key,value])=>value==null||!(/bookmark|reference|asset/i.test(key)))&&(node.content??[]).every(supported);}
      if(!supported(base.content)||!supported(other.content)||listAssetReferences(base.content).length||listAssetReferences(other.content).length)throw new HttpError(422,'So sánh hiện chỉ hỗ trợ văn bản, định dạng, danh sách và bảng độc lập; tài liệu có đối tượng/tham chiếu chưa hỗ trợ.');
      const identical=editorSchema.nodeFromJSON(base.content).eq(editorSchema.nodeFromJSON(other.content));
      if(!body.create)return {base:base.content,other:other.content,revision:base.revision,otherRevision:other.revision,identical};
      if(body.expectedRevision!==base.revision||body.expectedOtherRevision!==other.revision)throw new HttpError(409,'Một tài liệu đã thay đổi. Hãy so sánh lại trước khi tạo bản rà soát.');
      if(identical||!body.title)throw new HttpError(400,'Cần tên và nội dung khác biệt để tạo bản rà soát.');
      // Running-region designs may reference document-scoped assets. Do not
      // copy those references into a new document without asset remapping.
      if(Object.entries(base.layout).some(([key,value])=>/design/i.test(key)&&typeof value==='string'&&value.trim()))throw new HttpError(422,'Bản gốc có thiết kế đầu/chân trang nâng cao chưa hỗ trợ sao chép khi so sánh.');
      const doc=createYDoc(base.content);
      try{
        writePageLayout(doc,base.layout);
        const state=Buffer.from(Y.encodeStateAsUpdate(doc)),newId=await insertDocument(tx,user.id,body.title,state);
        const branchId=(await tx.query<{id:string}>('SELECT id FROM branches WHERE document_id=$1 AND is_main=true',[newId])).rows[0]!.id;
        await tx.query('INSERT INTO review_suggestions(id,branch_id,author_id,title,base_revision,base_state,proposed_content) VALUES($1,$2,$3,$4,0,$5,$6)',[randomUUID(),branchId,user.id,'So sánh tài liệu',state,JSON.stringify(other.content)]);
        return {newId};
      }finally{doc.destroy();}
    });
    if('newId' in result&&result.newId)return reply.code(201).send({document:await documentView(result.newId,user.id)});
    return result;
  });
  app.post('/api/documents/:id/copy', async (request, reply) => {
    const user = await currentUser(db, request), { id } = ids.parse(request.params);
    const body = documentBody.pick({ title: true }).extend({ branchId: z.uuid(), expectedRevision: z.number().int().nonnegative(),versionId:z.string().min(1).max(100).optional(),folderId:folderId.nullable().optional() }).strict().parse(request.body);
    const documentId = await db.transaction(async tx => {
      if(body.folderId)await lockOrganization(tx,user.id);
      await tx.query('SELECT id FROM documents WHERE id=$1 FOR SHARE',[id]);
      if(!(await documentPermissions(tx,id,user.id)).copy)throw new HttpError(403,'Chủ tài liệu không cho phép sao chép.');
      const source = (await tx.query<{ state: Uint8Array; revision: number }>(`SELECT b.state,b.revision FROM branches b
        JOIN document_members m ON m.document_id=b.document_id AND m.user_id=$3
        WHERE b.document_id=$1 AND b.id=$2 AND (m.access_expires_at IS NULL OR m.access_expires_at>now()) FOR SHARE OF b,m`, [id,body.branchId,user.id])).rows[0];
      if (!source) throw new HttpError(404,'Không tìm thấy nhánh tài liệu hoặc bạn không có quyền truy cập.');
      if (source.revision !== body.expectedRevision) throw new HttpError(409,'Nhánh vừa thay đổi. Hãy mở lại hộp thoại để xem phiên bản mới.');
      const snapshot=body.versionId?(await tx.query<{state:Uint8Array}>('SELECT state FROM document_snapshots WHERE branch_id=$1 AND id=$2',[body.branchId,body.versionId])).rows[0]:source;
      if(!snapshot)throw new HttpError(404,'Không tìm thấy phiên bản trong nhánh.');
      const original = new Y.Doc();
      try {
        Y.applyUpdate(original, binary(snapshot.state));
        let content=readContent(original);
        try{content=experimentalExportSnapshot(original,content)??content;}catch{throw new HttpError(409,'Cần rà soát thứ tự bảng trước khi sao chép phiên bản.');}
        let newId:string|undefined;
        if(listAssetReferences(content).length){
          newId=randomUUID();
          await tx.query('INSERT INTO documents(id,owner_id,title) VALUES($1,$2,$3)',[newId,user.id,body.title]);
          await tx.query("INSERT INTO document_members(document_id,user_id,role) VALUES($1,$2,'owner')",[newId,user.id]);
          content=await copyDocumentAssets(tx,assets,id,newId,user.id,content);
        }
        const copy = createYDoc(content);
        try {
          writePageLayout(copy, readPageLayout(original));
          const copied=await insertDocument(tx,user.id,body.title,Buffer.from(Y.encodeStateAsUpdate(copy)),newId);
          if(body.folderId)await assignFolder(tx,user.id,copied,body.folderId);
          if(body.versionId)await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),id,body.branchId,user.id,'version.copy',JSON.stringify({revision:source.revision})]);
          return copied;
        } finally { copy.destroy(); }
      } finally { original.destroy(); }
    });
    return reply.code(201).send({document:await documentView(documentId,user.id)});
  });
  app.post('/api/link-preview',{config:{rateLimit:{max:12,timeWindow:'1 minute'}}},async request=>{
    await currentUser(db,request);
    const body=z.object({url:z.string().min(1).max(500)}).strict().parse(request.body);
    try{return await fetchLinkPreview(body.url);}catch{throw new HttpError(422,'Không thể xem trước liên kết này an toàn. Bạn vẫn có thể mở liên kết trực tiếp.');}
  });
  app.get('/api/documents/:id/branches/:branchId/my-chip-tasks',async request=>{
    const user=await currentUser(db,request),{id,branchId}=z.object({id:z.uuid(),branchId:z.uuid()}).parse(request.params);
    await documentRole(db,id,user.id);
    const row=(await db.query<{state:Uint8Array}>('SELECT state FROM branches WHERE id=$1 AND document_id=$2',[branchId,id])).rows[0];
    if(!row)throw new HttpError(404,'Không tìm thấy nhánh.');
    const doc=new Y.Doc();const tasks:{label:string;due:string;status:string;tabId:string|null}[]=[];
    try{Y.applyUpdate(doc,binary(row.state));const walk=(n:DocumentContent,tabId:string|null=null)=>{if(tasks.length>=100)return;const tab=n.type==='documentPane'?String(n.attrs?.id??''):tabId;const chip=n.type==='smartChip'?readChip(n.attrs):null;if(chip?.kind==='task'&&chip.assignee===user.id)tasks.push({label:chip.label,due:chip.due,status:chip.options,tabId:tab});for(const child of n.content??[])walk(child,tab);};walk(readContent(doc));return {tasks};}finally{doc.destroy();}
  });
  app.get('/api/personal-rich-templates',async request=>{
    const user=await currentUser(db,request);
    const {rows}=await db.query('SELECT title,content FROM personal_rich_templates WHERE user_id=$1 ORDER BY updated_at DESC,title LIMIT 20',[user.id]);
    return {templates:rows};
  });
  app.put('/api/personal-rich-templates',async request=>{
    const user=await currentUser(db,request);
    let template:ReturnType<typeof checkedRichTemplate>;
    try{template=checkedRichTemplate(request.body);}catch{throw new HttpError(400,'Mẫu rich-text không hợp lệ hoặc quá lớn.');}
    await db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
      const result=await tx.query<{count:number}>('SELECT count(*)::int AS count FROM personal_rich_templates WHERE user_id=$1 AND title<>$2',[user.id,template.title]);
      if(Number(result.rows[0]?.count??0)>=20)throw new HttpError(409,'Tối đa 20 mẫu cá nhân.');
      await tx.query('INSERT INTO personal_rich_templates(user_id,title,content) VALUES($1,$2,$3::jsonb) ON CONFLICT(user_id,title) DO UPDATE SET content=excluded.content,updated_at=now()',[user.id,template.title,JSON.stringify(template.content)]);
    });
    return {template};
  });
  app.delete('/api/personal-rich-templates',async request=>{
    const user=await currentUser(db,request),{title}=z.object({title:z.string().trim().min(1).max(160)}).strict().parse(request.body);
    await db.query('DELETE FROM personal_rich_templates WHERE user_id=$1 AND title=$2',[user.id,title]);
    return {ok:true};
  });
  app.post('/api/documents/:id/branches/:branchId/tabs',async request=>{
    const user=await currentUser(db,request),{id,branchId}=z.object({id:z.uuid(),branchId:z.uuid()}).parse(request.params);
    const tabId=z.string().regex(/^tab_[a-f0-9]{32}$/);
    const body=z.object({expectedRevision:z.number().int().nonnegative(),action:z.enum(['enable','create','rename','copy','delete','move']),id:tabId.optional(),title:z.string().trim().min(1).max(100).optional(),parentId:tabId.nullable().optional(),direction:z.enum(['up','down']).optional(),beforeId:tabId.optional()}).strict().parse(request.body);
    let selectedId='';
    const revision=await collaboration.reviewedEdit(id,branchId,user.id,body.expectedRevision,'tabs',async(tx,_revision,state)=>{
      if(body.action==='enable'||body.action==='delete'){
        await lockOwner(tx,id,user.id);
        const others=(await tx.query("SELECT user_id FROM document_members WHERE document_id=$1 AND user_id<>$2 AND role IN ('owner','editor') LIMIT 1",[id,user.id])).rows;
        if(others.length)throw new HttpError(409,'Chỉ đổi cấu trúc phá hủy khi không còn thành viên khác có quyền sửa.');
        if(body.action==='enable'){
          const anchored=(await tx.query("SELECT id FROM review_comments WHERE branch_id=$1 AND anchor IS NOT NULL AND NOT resolved LIMIT 1",[branchId])).rows;
          const pending=(await tx.query("SELECT id FROM review_suggestions WHERE branch_id=$1 AND status='open' LIMIT 1",[branchId])).rows;
          if(anchored.length||pending.length)throw new HttpError(409,'Hãy rà soát bình luận theo vùng và đề xuất đang mở trước khi chuyển tài liệu sang tab.');
        }
      }
      const current=new Y.Doc();
      try{
        Y.applyUpdate(current,binary(state));
        const plan=planPaneAction(readContent(current),body);selectedId=plan.selectedId;
        return {content:plan.content,patch:(doc:Y.Doc)=>applyPanePlan(doc,plan.content)};
      }catch{throw new HttpError(400,'Thao tác tab không hợp lệ: kiểm tra tên, vị trí và cấp lồng.');}
      finally{current.destroy();}
    },body.action==='enable'||body.action==='delete');
    return {revision,selectedId};
  });
  app.get('/api/documents/:id',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const document=await documentView(id,user.id);
    const branches=(await db.query(`SELECT ${branchFields} FROM branches WHERE document_id=$1 ORDER BY is_main DESC,created_at`,[id])).rows;
    const members=(await db.query('SELECT u.id,u.id AS "userId",u.email,u.name,m.role,m.access_expires_at AS "expiresAt" FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1 ORDER BY m.role,u.name',[id])).rows;
    return {document,branches,members,permissions:await documentPermissions(db,id,user.id)};
  });
  app.patch('/api/documents/:id',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    requireWrite(await documentRole(db,id,user.id));
    const body=documentBody.pick({title:true}).parse(request.body);
    await db.query('UPDATE documents SET title=$1,updated_at=now() WHERE id=$2',[body.title,id]);
    return {document:await documentView(id,user.id)};
  });
  // Organization belongs to the authenticated member, not the shared file.
  // Moving to personal trash is reversible and never revokes other members.
  app.patch('/api/documents/:id/organization',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({favorite:z.boolean().optional(),folderName:z.string().trim().max(80).optional(),trashed:z.boolean().optional()}).strict().refine(v=>Object.keys(v).length>0).parse(request.body);
    const result=await db.transaction(async tx=>{
      await lockOrganization(tx,user.id);
      const member=await tx.query('SELECT document_id FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now()) FOR UPDATE',[id,user.id]);
      if(!member.rows.length)throw new HttpError(404,'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.');
      const target=body.folderName===undefined?null:await legacyFolder(tx,user.id,body.folderName);
      return tx.query(`UPDATE document_members SET favorite=COALESCE($3,favorite),folder_name=COALESCE($4,folder_name),folder_id=CASE WHEN $4::text IS NULL THEN folder_id ELSE $6::text END,organization_revision=organization_revision+1,
      trashed_at=CASE WHEN $5::boolean IS TRUE THEN COALESCE(trashed_at,now()) WHEN $5::boolean IS FALSE THEN NULL ELSE trashed_at END
      WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now()) RETURNING document_id`,[id,user.id,body.favorite??null,body.folderName??null,body.trashed??null,target]);
    });
    if(!result.rows.length)throw new HttpError(404,'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.');
    return {document:await documentView(id,user.id)};
  });
  app.patch('/api/documents/:id/shared-trash',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({trashed:z.boolean(),expectedRevision:z.number().int().nonnegative()}).strict().parse(request.body);
    await db.transaction(async tx=>{
      await lockOwner(tx,id,user.id);
      const row=(await tx.query<{trash_revision:number}>('SELECT trash_revision FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(row?.trash_revision!==body.expectedRevision)throw new HttpError(409,'Trạng thái thùng rác đã thay đổi.');
      await tx.query('UPDATE documents SET shared_trashed_at=CASE WHEN $2::boolean THEN COALESCE(shared_trashed_at,now()) ELSE NULL END,trash_revision=trash_revision+1 WHERE id=$1',[id,body.trashed]);
    });
    return {document:await documentView(id,user.id)};
  });
  app.delete('/api/documents/:id',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    await db.transaction(async tx=>{
      await lockOwner(tx,id,user.id);
      const body=z.object({confirmation:z.literal('DELETE'),expectedRevision:z.number().int().nonnegative()}).strict().parse(request.body);
      const row=(await tx.query<{shared_trashed_at:string|null;trash_revision:number}>('SELECT shared_trashed_at,trash_revision FROM documents WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!row?.shared_trashed_at||row.trash_revision!==body.expectedRevision)throw new HttpError(409,'Chỉ xóa vĩnh viễn tài liệu trong thùng rác chung với phiên bản hiện tại.');
      await tx.query('DELETE FROM documents WHERE id=$1',[id]);
    });
    collaboration.revoke(id);
    return {ok:true};
  });
  app.get('/api/documents/:id/members',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    await documentRole(db,id,user.id);
    return {members:(await db.query('SELECT u.id,u.id AS "userId",u.email,u.name,m.role,m.access_expires_at AS "expiresAt" FROM document_members m JOIN users u ON u.id=m.user_id WHERE m.document_id=$1',[id])).rows};
  });
  app.get('/api/documents/:id/presence',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    await documentRole(db,id,user.id);
    return {members:await presence.members(id)};
  });
  app.post('/api/documents/:id/members',async request=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    const body=z.object({email,role:z.enum(['editor','commenter','viewer']),expiresAt:z.iso.datetime().nullable().optional(),notifyByEmail:z.boolean().default(false)}).parse(request.body);
    if(body.expiresAt&&Date.parse(body.expiresAt)<=Date.now())throw new HttpError(400,'Thời hạn phải ở tương lai.');
    if(!(await documentPermissions(db,id,user.id)).share)throw new HttpError(403,'Bạn không có quyền chia sẻ.');
    const member=(await db.query<User>('SELECT id,email,name FROM users WHERE email=$1 AND (NOT $2::boolean OR email_verified_at IS NOT NULL)',[body.email,!skipVerification])).rows[0];
    if (!member) throw new HttpError(404,!skipVerification?'Người nhận cần đăng ký và xác minh email trước khi được chia sẻ.':'Người dùng cần đăng ký tài khoản trước khi được chia sẻ.');
    if (member.id===user.id) throw new HttpError(400,'Bạn đã là chủ tài liệu.');
    await db.transaction(async tx=>{
      await tx.query('SELECT id FROM documents WHERE id=$1 FOR UPDATE',[id]);
      const actor=await documentGrant(tx,id,user.id);
      if(!(await documentPermissions(tx,id,user.id)).share)throw new HttpError(403,'Bạn không có quyền chia sẻ.');
      const existing=(await tx.query<{role:Role}>('SELECT role FROM document_members WHERE document_id=$1 AND user_id=$2 FOR UPDATE',[id,member.id])).rows[0];
      if(existing?.role==='owner'||actor.role!=='owner'&&existing)throw new HttpError(403,'Chỉ chủ tài liệu được thay đổi quyền hiện có.');
      const requested=body.expiresAt?Date.parse(body.expiresAt):Number.POSITIVE_INFINITY;
      const until=Math.min(actor.expiresAt,requested);
      if(until<=Date.now())throw new HttpError(403,'Quyền chia sẻ đã hết hạn.');
      await tx.query("INSERT INTO document_members(document_id,user_id,role,grant_source,access_expires_at) VALUES($1,$2,$3,'direct',$4) ON CONFLICT(document_id,user_id) DO UPDATE SET role=EXCLUDED.role,grant_source='direct',access_expires_at=EXCLUDED.access_expires_at",[id,member.id,body.role,Number.isFinite(until)?new Date(until).toISOString():null]);await tx.query('DELETE FROM document_link_blocks WHERE document_id=$1 AND user_id=$2',[id,member.id]);await tx.query("UPDATE documents SET transfer_to=NULL WHERE id=$1 AND transfer_to=$2 AND $3<>'editor'",[id,member.id,body.role]);});
    collaboration.revoke(id,member.id,true);
    await collaboration.refreshPresence(id);
    let invitationEmail:'not_requested'|'sent'|'not_configured'|'failed'='not_requested';
    if(body.notifyByEmail){if(!sendInvitation)invitationEmail='not_configured';else try{await sendInvitation({email:member.email,documentId:id,senderName:user.name,role:body.role});invitationEmail='sent';}catch{invitationEmail='failed';}}
    return {member:{...member,userId:member.id,role:body.role},invitationEmail};
  });
  app.patch('/api/documents/:id/members/:userId',async request=>{
    const user=await currentUser(db,request),params=z.object({id:z.uuid(),userId:z.uuid()}).parse(request.params);
    requireOwner(await documentRole(db,params.id,user.id));
    if (params.userId===user.id) throw new HttpError(400,'Không thể thay đổi quyền chủ tài liệu.');
    const body=z.object({role:z.enum(['editor','commenter','viewer']),expiresAt:z.iso.datetime().nullable().optional()}).parse(request.body);
    if(body.expiresAt&&Date.parse(body.expiresAt)<=Date.now())throw new HttpError(400,'Thời hạn phải ở tương lai.');
    await db.transaction(async tx=>{await lockOwner(tx,params.id,user.id);const result=await tx.query("UPDATE document_members SET role=$1,grant_source='direct',access_expires_at=CASE WHEN $4::boolean THEN $5::timestamptz ELSE access_expires_at END WHERE document_id=$2 AND user_id=$3 AND role<>'owner' RETURNING user_id",[body.role,params.id,params.userId,body.expiresAt!==undefined,body.expiresAt??null]);if(!result.rows.length)throw new HttpError(404,'Không tìm thấy thành viên.');await tx.query("UPDATE documents SET transfer_to=NULL WHERE id=$1 AND transfer_to=$2 AND $3<>'editor'",[params.id,params.userId,body.role]);});
    collaboration.revoke(params.id,params.userId,true);
    await collaboration.refreshPresence(params.id);
    return {ok:true};
  });
  app.delete('/api/documents/:id/members/:userId',async request=>{
    const user=await currentUser(db,request),params=z.object({id:z.uuid(),userId:z.uuid()}).parse(request.params);
    requireOwner(await documentRole(db,params.id,user.id));
    if (params.userId===user.id) throw new HttpError(400,'Không thể xóa chủ tài liệu.');
    await db.transaction(async tx=>{await lockOwner(tx,params.id,user.id);await tx.query("DELETE FROM document_members WHERE document_id=$1 AND user_id=$2 AND role<>'owner'",[params.id,params.userId]);await tx.query('INSERT INTO document_link_blocks(document_id,user_id) SELECT $1,id FROM users WHERE id=$2 ON CONFLICT DO NOTHING',[params.id,params.userId]);await tx.query('UPDATE documents SET transfer_to=NULL WHERE id=$1 AND transfer_to=$2',[params.id,params.userId]);});
    collaboration.revoke(params.id,params.userId);
    await collaboration.refreshPresence(params.id);
    return {ok:true};
  });

  app.post('/api/documents/:id/branches',async(request,reply)=>{
    const user=await currentUser(db,request),{id}=ids.parse(request.params);
    requireWrite(await documentRole(db,id,user.id));
    const body=z.object({name:z.string().trim().min(1).max(80),sourceBranchId:z.uuid()}).parse(request.body);
    const branchId=randomUUID();
    const branch=await db.transaction(async tx=>{
      const source=(await tx.query<{state:Uint8Array}>('SELECT state FROM branches WHERE id=$1 AND document_id=$2 FOR SHARE',[body.sourceBranchId,id])).rows[0];
      if (!source) throw new HttpError(404,'Không tìm thấy nhánh gốc.');
      const state=Buffer.from(binary(source.state));
      const created=(await tx.query(`INSERT INTO branches(id,document_id,name,parent_branch_id,state,base_state,created_by) VALUES($1,$2,$3,$4,$5,$5,$6) RETURNING ${branchFields}`,[branchId,id,body.name,body.sourceBranchId,state,user.id])).rows[0];
      await tx.query("INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,0,'Bản đầu tiên',$4,'initial')",[randomUUID(),branchId,state,user.id]);
      return created;
    });
    return reply.code(201).send({branch});
  });
  app.get('/api/documents/:id/branches/:branchId/state',async request=>{
    const user=await currentUser(db,request),params=z.object({id:z.uuid(),branchId:z.uuid()}).parse(request.params);
    const role=await documentRole(db,params.id,user.id);
    return {...await collaboration.state(params.id,params.branchId),role};
  });
  registerAssetRoutes(app,db,assets);
  registerSupportTools(app,db);
  registerDocumentEmail(app,db,config);
  const providerConfig=loadAssistantProvider(process.env,config.mergeAI);
  const providerAdapter=options.assistantProvider??(providerConfig?createAssistantProvider(providerConfig):undefined);
  registerMergeRoutes(app, db, collaboration, docContent, config.mergeAI, config.semanticShadow,config.semanticV3?.enabled,providerAdapter);
  await registerTrainingLab(app, db);
  const semanticRuntime=registerSemanticV3(app,db,config);
  registerV3Dashboard(app,db);
  registerOperationMerge(app,db,semanticRuntime,Boolean(config.semanticV3?.enabled),providerAdapter);
  registerWorkspaceAssistant(app,db,providerAdapter);
  registerAssistantLearning(app,db,providerAdapter);
  const assistant=await registerAssistant(app,db,{providerAdapter,semanticRuntime});
  registerAssistantEdits(app,db,collaboration,assistant);
  registerAIResearchOverview(app,db);

  chat.register(app);
  registerSharingRoutes(app,db,collaboration);
  registerFolderRoutes(app,db);
  registerCitationLookup(app,db);
  registerApprovalRoutes(app,db,collaboration);
  registerLanguageRoutes(app,db);
  const languageRuntime=loadLanguageRuntime();
  registerSpeechRoutes(app,db,languageRuntime);
  registerTranslationRoutes(app,db,providerAdapter,insertDocument,languageRuntime);
  new ReviewService(db,collaboration).register(app);
  new RecoveryService(db,collaboration).register(app);
  presence.register(app);
  collaboration.register(app);
  app.addHook('onClose',async()=>{await calls.close();collaboration.close();await presence.close();try {await db.close();} finally {await assets.close();}});
  return {app,db,collaboration,presence,config};
}
