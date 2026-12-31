import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import { captureExperimentalOrderLog,captureExperimentalProtectedTopology,findRemovedExperimentalTableAnchors,validateExperimentalProtectedTopology,validateExperimentalOrderTransition,applyExperimentalOrderMerge,type ExperimentalOrderMergeChoice,readContent, validateContent, writeContent, encodeBase64, decodeBase64, detectRecoveryOverlap, detectRecoveryLayout, retainTableRecoveryEvidence, isValidPageLayout, normalizePage, contentToText, type DocumentContent, type MergeChoice, type MergeReceipt, type RecoveryReviewItem } from '@converge/shared';
import { mergePageLayout, readPageLayout, validatePageLayout, writePageLayout, type PageLayout } from '@converge/shared';
import type { Config } from './config.js';
import { binary, type Database, type Queryable } from './database.js';
import { checkOrigin, currentUser, documentGrant, documentRole, hashToken, HttpError, requireWrite, sessionCookie, type Role, type User } from './security.js';
import type { PresenceService } from './presence.js';
import { listenForMessages, send } from './socket-messages.js';
import { applyMergeChoices, snapshotMergeState, planMerge } from './merge/section-plan.js';
import { inspectMergePreservation, inspectMergeTargetPreservation, manualMergeConflicts, newBrokenReferences } from '@converge/shared';
import { patchManualContent, AmbiguousManualPatch } from '@converge/shared';
import { assertDocumentAssets } from './assets.js';
import { duplicateReplacements } from '@converge/shared';
import { assertApprovalUnlocked, branchGrantRole } from './approval.js';

interface BranchRow { id: string; document_id: string; state: Uint8Array; revision: number }

// The staging replica is never broadcast. Consume duplicate insert IDs in the
// same transaction so subsequent edits from that client keep their Yjs clocks.
function guardReplacements(doc: Y.Doc, update: Uint8Array, vector: Uint8Array, items: RecoveryReviewItem[], server?: DocumentContent) {
  const duplicates = duplicateReplacements(doc, update, vector);
  if (!duplicates.length) return update;
  const inserted = duplicates.map(item => item.content instanceof Y.ContentString ? item.content.str : '').join('');
  doc.transact(tx => {
    for (const duplicate of duplicates) duplicate.delete(tx);
  });
  const accepted = validateContent(readContent(doc));
  for (const item of items) {
    if (item.kind !== 'text' || item.local !== item.server || item.merged === item.local) continue;
    item.duplicatePrevented = true;
    item.merged = item.blockIndex == null ? contentToText(accepted) : contentToText({type:'doc',content:[accepted.content![item.blockIndex]!]});
  }
  if (!items.some(item => item.duplicatePrevented)) {
    // Legacy clients may lack the original revision. Never fabricate a base
    // or omit the warning when the CRDT anchors confirm a duplicate.
    items.push({
      blockIndex: null, kind: 'text', duplicatePrevented: true,
      base: 'Không có bản gốc để đối chiếu',
      local: inserted,
      server: server ? contentToText(server) : 'Xem bản hiện tại',
      merged: contentToText(accepted),
    });
  }
  return Y.encodeStateAsUpdate(doc, vector);
}

async function recordReview(tx: Queryable, documentId: string, branchId: string, userId: string, id: string, revision: number, items: RecoveryReviewItem[]) {
  await tx.query('INSERT INTO recovery_reviews(id,branch_id,actor_id,revision,items) VALUES($1,$2,$3,$4,$5)', [id, branchId, userId, revision, JSON.stringify(items)]);
  if (!items.length) return;
  // Commit every recipient's notification before the review can be resolved.
  await tx.query(`INSERT INTO recovery_notifications(recovery_id,recipient_id)
    SELECT $1,user_id FROM document_members WHERE document_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now())`, [id, documentId]);
}

// Reconstruct the sender's last confirmed revision only for concurrent updates.
// The comparison document is disposable. Only the normal CRDT update is committed.
async function concurrentReview(tx: Queryable, branch: BranchRow, baseRevision: number, update: Uint8Array, server: DocumentContent, merged: DocumentContent) {
  const snapshot = (await tx.query<{ state: Uint8Array; revision: number }>(
    'SELECT state,revision FROM document_snapshots WHERE branch_id=$1 AND revision<=$2 ORDER BY revision DESC LIMIT 1',
    [branch.id, baseRevision])).rows[0];
  if (!snapshot) return [];
  const history = await tx.query<{ update_data: Uint8Array; revision: number }>(
    'SELECT update_data,revision FROM document_updates WHERE branch_id=$1 AND revision>$2 AND revision<=$3 AND octet_length(update_data)>2 ORDER BY revision',
    [branch.id, snapshot.revision, baseRevision]);
  if (history.rows.length !== baseRevision - snapshot.revision || history.rows.some((row,index) => row.revision !== snapshot.revision + index + 1)) return [];
  const copy = new Y.Doc();
  try {
    Y.applyUpdate(copy, binary(snapshot.state));
    for (const row of history.rows) Y.applyUpdate(copy, binary(row.update_data));
    const base = readContent(copy);
    Y.applyUpdate(copy, update);
    const local = readContent(copy);
    return detectRecoveryOverlap(base, local, server, merged).filter(item => item.local === item.server && item.merged !== item.local);
  } finally { copy.destroy(); }
}
interface Client {
  peerId: string; socket: WebSocket; user: User; role: Role; documentId: string;
  branchId: string; expiresAt: number; sessionHash: string; sessionExpiresAt: number; grantExpiresAt:number; typingAt:Map<string,number>;
}
interface Peer { peerId: string; user: { id: string; name: string }; role: Role; expiresAt: number }
interface Room { documentId: string; branchId: string; revision: number; clients: Map<string, Client> }
type UpdateCommitted = (revision: number, changed: boolean, guarded?: boolean) => void;

function peer(client: Client): Peer {
  return { peerId: client.peerId, user: { id: client.user.id, name: client.user.name }, role: client.role, expiresAt: client.expiresAt };
}

export class Collaboration {
  onAccessChange?: (documentId?: string, userId?: string, sessionHash?: string) => void;
  get experimentalTableOrderEnabled(){return this.allowExperimentalTableOrder;}
  private rooms = new Map<string, Room>();
  private locks = new Map<string, Promise<void>>();
  private sweep: ReturnType<typeof setInterval>;
  private typingHandler?: (documentId:string,user:User,recipientId:string|null,isTyping:boolean)=>Promise<void>;

  constructor(private db: Database, private config: Config,private presence?:PresenceService,private allowExperimentalTableOrder=false) {
    this.sweep=setInterval(()=>{
      for(const room of this.rooms.values()) for(const client of room.clients.values()) {
        if (client.expiresAt<=Date.now()) this.disconnectClient(room,client,'Phiên cộng tác đã hết hạn.',Math.min(client.sessionExpiresAt,client.grantExpiresAt)<=Date.now()?1008:1012);
      }
    },1000);
    this.sweep.unref();
  }

  private disconnectClient(room:Room,client:Client,message:string,closeCode=1008):void {
    room.clients.delete(client.peerId);
    send(client.socket,{type:'error',code:closeCode===1008?'ACCESS_REVOKED':closeCode===4002?'GRANT_CHANGED':'LEASE_EXPIRED',message});
    client.socket.close(closeCode,'Access expired or revoked');
    for(const other of room.clients.values()) send(other.socket,{type:'access-revoked',peerId:client.peerId});
  }

  private async serial<T>(branchId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(branchId) ?? Promise.resolve();
    let release!: () => void;
    const tail = new Promise<void>(resolve => { release = resolve; });
    this.locks.set(branchId, tail);
    await previous;
    try { return await fn(); } finally {
      release();
      if (this.locks.get(branchId) === tail) this.locks.delete(branchId);
    }
  }

  private broadcast(room: Room | undefined, message: unknown, exclude?: string): void {
    for (const client of room?.clients.values() ?? []) {
      if (client.expiresAt<=Date.now()) {if(room)this.disconnectClient(room,client,'Phiên cộng tác đã hết hạn.',Math.min(client.sessionExpiresAt,client.grantExpiresAt)<=Date.now()?1008:1012);continue;}
      if (client.peerId !== exclude) send(client.socket, message);
    }
  }

  private broadcastUpdate(branchId: string, update: Uint8Array, revision: number, exclude?: string): void {
    const room = this.rooms.get(branchId);
    if (!room) return;
    room.revision = revision;
    this.broadcast(room, { type: 'update', data: encodeBase64(update), revision }, exclude);
  }

  async broadcastDocument(documentId:string,message:unknown,audienceUserIds?:string[]):Promise<void> {
    const rooms=[...this.rooms.values()].filter(room=>room.documentId===documentId);
    const clients=rooms.flatMap(room=>[...room.clients.values()]);
    if(!clients.length) return;
    // Chat spans branches, but a room descriptor or old lease alone is not authorization to receive it.
    const authorized=(await this.db.query<{token_hash:string;user_id:string}>(
      'SELECT s.token_hash,s.user_id FROM sessions s JOIN document_members m ON m.user_id=s.user_id WHERE m.document_id=$1 AND s.token_hash=ANY($2::text[]) AND s.expires_at>now() AND (m.access_expires_at IS NULL OR m.access_expires_at>now())',
      [documentId,clients.map(client=>client.sessionHash)],
    )).rows;
    const permitted=new Set(authorized.map(row=>`${row.token_hash}:${row.user_id}`));
    for(const room of rooms) for(const client of room.clients.values()) {
      if(client.expiresAt<=Date.now() || !permitted.has(`${client.sessionHash}:${client.user.id}`)) {
        this.disconnectClient(room,client,'Phiên cộng tác đã hết hạn hoặc quyền truy cập vừa thay đổi.',client.expiresAt<=Date.now() && Math.min(client.sessionExpiresAt,client.grantExpiresAt)>Date.now()?1012:1008);
        continue;
      }
      if(audienceUserIds && !audienceUserIds.includes(client.user.id)) continue;
      send(client.socket,message);
    }
  }

  setTypingHandler(handler:(documentId:string,user:User,recipientId:string|null,isTyping:boolean)=>Promise<void>):void {
    this.typingHandler=handler;
  }

  async refreshPresence(documentId:string):Promise<void> {
    if(this.presence) await this.broadcastDocument(documentId,{type:'document-presence',members:await this.presence.members(documentId)});
  }

  async state(documentId: string, branchId: string): Promise<{ state: string; vector: string; revision: number }> {
    const result = await this.db.query<BranchRow>('SELECT id,document_id,state,revision FROM branches WHERE id=$1 AND document_id=$2', [branchId,documentId]);
    const branch = result.rows[0];
    if (!branch) throw new HttpError(404, 'Không tìm thấy nhánh tài liệu.');
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, binary(branch.state));
      return { state: encodeBase64(Y.encodeStateAsUpdate(doc)), vector: encodeBase64(Y.encodeStateVector(doc)), revision: branch.revision };
    } finally { doc.destroy(); }
  }

  private async recordUpdate(tx: Queryable, documentId: string, branch: BranchRow, userId: string, id: string, update: Uint8Array, doc: Y.Doc): Promise<number> {
    await assertApprovalUnlocked(tx,branch.id);
    await assertDocumentAssets(tx,documentId,readContent(doc));
    const revision = branch.revision + 1;
    // An automatic time-coalesced history checkpoint is not sufficient for
    // destructive table changes. Preserve the exact pre-change CRDT state
    // and removed identities in the same transaction as the update.
    if(this.allowExperimentalTableOrder&&captureExperimentalOrderLog(doc).size){
      const previous=new Y.Doc();
      try{
        Y.applyUpdate(previous,binary(branch.state));
        const removed=findRemovedExperimentalTableAnchors(previous,doc);
        if(removed.length){
          const snapshotId=randomUUID();
          await tx.query('INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,$7)',[snapshotId,branch.id,Buffer.from(binary(branch.state)),branch.revision,'Trước khi xóa/gộp cấu trúc bảng',userId,'before-review']);
          await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),documentId,branch.id,userId,'table.physical-removal',JSON.stringify({snapshotId,previousRevision:branch.revision,revision,removed})]);
        }
      }finally{previous.destroy();}
    }
    const state = Buffer.from(Y.encodeStateAsUpdate(doc));
    await tx.query('UPDATE branches SET state=$1,revision=$2 WHERE id=$3', [state,revision,branch.id]);
    await tx.query('INSERT INTO document_updates(id,branch_id,actor_id,update_data,revision) VALUES($1,$2,$3,$4,$5)', [id,branch.id,userId,Buffer.from(update),revision]);
    await tx.query('UPDATE documents SET updated_at=now() WHERE id=$1', [documentId]);
    // Coalesce automatic history checkpoints, while preserving named/review
    // snapshots independently. Every checkpoint is part of the update commit.
    const checkpoint=(await tx.query("SELECT id FROM document_snapshots WHERE branch_id=$1 AND created_at>now()-interval '60 seconds' LIMIT 1",[branch.id])).rows[0];
    if (revision % 50 === 0 || !checkpoint) await tx.query('INSERT INTO document_snapshots(id,branch_id,state,revision,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6)', [randomUUID(),branch.id,state,revision,userId,'automatic']);
    return revision;
  }

  /** Review actions share the WebSocket update lock and commit before broadcast. */
  async reviewedEdit(documentId:string,branchId:string,actorId:string,expectedRevision:number,kind:'suggestion'|'restore'|'tabs',prepare:(tx:Queryable,currentRevision:number,state:Uint8Array)=>Promise<{content:DocumentContent;pageLayout?:PageLayout;patch?:(doc:Y.Doc)=>void}>,exclusive=false):Promise<number> {
    return this.serial(branchId,async()=>{
      if(exclusive&&Array.from(this.rooms.get(branchId)?.clients.values()??[]).filter(client=>client.expiresAt>Date.now()&&['owner','editor'].includes(client.role)).length>1)throw new HttpError(409,'Đang có phiên chỉnh sửa khác; không thể thay đổi cấu trúc phá hủy.');
      const result=await this.db.transaction(async tx=>{
        requireWrite(await documentRole(tx,documentId,actorId));
        const row=(await tx.query<BranchRow>('SELECT id,document_id,state,revision FROM branches WHERE id=$1 AND document_id=$2 FOR UPDATE',[branchId,documentId])).rows[0];
        if(!row) throw new HttpError(404,'Không tìm thấy nhánh tài liệu.');
        if(row.revision!==expectedRevision) throw new HttpError(409,'Tài liệu vừa thay đổi. Hãy tải lại và rà soát trước khi áp dụng.');
        await assertApprovalUnlocked(tx,branchId);
        const {content,pageLayout,patch}=await prepare(tx,row.revision,row.state);
        const doc=new Y.Doc();
        try {
          Y.applyUpdate(doc,binary(row.state));
          const vector=Y.encodeStateVector(doc);
          try {
            const beforeOrder=captureExperimentalOrderLog(doc),protectedTopology=captureExperimentalProtectedTopology(doc);
            if(patch){patch(doc);if(JSON.stringify(validateContent(readContent(doc)))!==JSON.stringify(validateContent(content)))throw new Error('Reviewed patch readback mismatch');}
            else if(kind==='restore'){
              // Preserve unaffected CRDT identities where the mapping is unambiguous.
              // If an old snapshot cannot be aligned safely, restore explicitly
              // rather than attach a comment to a guessed duplicate.
              const before=validateContent(readContent(doc));
              try{patchManualContent(doc,before,content);}catch(error){if(!(error instanceof AmbiguousManualPatch))throw error;writeContent(doc,content);}
              if(JSON.stringify(validateContent(readContent(doc)))!==JSON.stringify(validateContent(content)))throw new Error('Restore readback mismatch');
            }else writeContent(doc,content);
            if (pageLayout) writePageLayout(doc,pageLayout);
            validateExperimentalOrderTransition(beforeOrder,doc,this.allowExperimentalTableOrder);
            validateExperimentalProtectedTopology(protectedTopology,doc);
            validateContent(readContent(doc));
            if(Y.encodeStateAsUpdate(doc).byteLength>4_000_000)throw new Error('Document limit');
          }
          catch {throw new HttpError(400,'Nội dung rà soát không hợp lệ hoặc quá lớn.');}
          await tx.query('INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),branchId,Buffer.from(binary(row.state)),row.revision,kind==='tabs'?'Trước khi đổi cấu trúc tab':kind==='restore'?'Trước khi khôi phục':'Trước khi duyệt đề xuất',actorId,'before-review']);
          const update=Y.encodeStateAsUpdate(doc,vector);
          const revision=await this.recordUpdate(tx,documentId,row,actorId,randomUUID(),update,doc);
          await tx.query('INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),branchId,Buffer.from(Y.encodeStateAsUpdate(doc)),revision,kind==='tabs'?'Đổi cấu trúc tab':kind==='restore'?'Khôi phục phiên bản':'Đã duyệt đề xuất',actorId,kind]);
          await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),documentId,branchId,actorId,`review.${kind}`,JSON.stringify({previousRevision:row.revision,revision})]);
          return {revision,update};
        }finally{doc.destroy();}
      });
      this.broadcastUpdate(branchId, result.update, result.revision);
      return result.revision;
    });
  }

  async applyUpdate(documentId: string, branchId: string, userId: string, id: string, update: Uint8Array, excludePeer?: string, onCommit?: UpdateCommitted, baseRevision?: number): Promise<number> {
    if (update.byteLength > 1_000_000) throw new HttpError(413, 'Cập nhật vượt giới hạn dung lượng.');
    return this.serial(branchId, async () => {
      const result = await this.db.transaction(async tx => {
        const role = await documentRole(tx, documentId, userId);
        requireWrite(role);
        const row = (await tx.query<BranchRow>('SELECT id,document_id,state,revision FROM branches WHERE id=$1 AND document_id=$2 FOR UPDATE', [branchId,documentId])).rows[0];
        if (!row) throw new HttpError(404, 'Không tìm thấy nhánh tài liệu.');
        const existing = (await tx.query<{ branch_id: string; actor_id: string; revision: number }>('SELECT branch_id,actor_id,revision FROM document_updates WHERE id=$1 UNION ALL SELECT branch_id,actor_id,revision FROM recovery_reviews WHERE id=$1 LIMIT 1', [id])).rows[0];
        if (existing) {
          if (existing.branch_id !== branchId || existing.actor_id !== userId) throw new HttpError(409, 'Mã cập nhật đã được sử dụng.');
          return { revision: row.revision, changed: false };
        }
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, binary(row.state));
          const previous = Y.encodeStateAsUpdate(doc);
          const vector = Y.encodeStateVector(doc);
          const concurrent = baseRevision !== undefined && baseRevision < row.revision;
          const server = concurrent ? readContent(doc) : null;
          try {
            const orderLog=captureExperimentalOrderLog(doc),protectedTopology=captureExperimentalProtectedTopology(doc);
            Y.applyUpdate(doc, update);
            validateExperimentalOrderTransition(orderLog,doc,this.allowExperimentalTableOrder);
            validateExperimentalProtectedTopology(protectedTopology,doc);
            validateContent(readContent(doc));
            validatePageLayout(doc);
            if (Y.encodeStateAsUpdate(doc).byteLength>4_000_000) throw new Error('Document storage limit exceeded');
          } catch { throw new HttpError(400, 'Cập nhật CRDT không hợp lệ hoặc vượt giới hạn tài liệu.'); }
          if (Buffer.from(previous).equals(Buffer.from(Y.encodeStateAsUpdate(doc)))) {
            // Full-state P2P relays and delete-set replays can arrive with a
            // fresh message ID while containing no new CRDT information. Keep
            // a compact idempotency receipt without creating an edit revision,
            // touching document timestamps, checkpointing, or rebroadcasting.
            await tx.query('INSERT INTO document_updates(id,branch_id,actor_id,update_data,revision) VALUES($1,$2,$3,$4,$5)', [id,branchId,userId,Buffer.from([0,0]),row.revision]);
            return { revision: row.revision, changed: false };
          }
          const items = server ? await concurrentReview(tx, row, baseRevision!, update, server, readContent(doc)) : [];
          const accepted = guardReplacements(doc, update, vector, items, server ?? undefined);
          const revision = await this.recordUpdate(tx, documentId, row, userId, id, accepted, doc);
          if (items.length) {
            await recordReview(tx, documentId, branchId, userId, id, revision, items);
          }
          return { revision, changed: true, warning: items.length > 0, accepted };
        } finally { doc.destroy(); }
      });
      // Only expose a revision after COMMIT has completed. Receipt alone is not a durable acknowledgement.
      const guarded = result.accepted !== undefined && result.accepted !== update;
      if (result.changed) this.broadcastUpdate(branchId, result.accepted ?? update, result.revision, guarded ? undefined : excludePeer);
      onCommit?.(result.revision, result.changed, guarded);
      if (result.warning) await this.broadcastRecoveryChanged(documentId, branchId);
      return result.revision;
    });
  }

  async broadcastRecoveryChanged(documentId: string, branchId: string): Promise<void> {
    for (const room of this.rooms.values()) {
      if (room.documentId === documentId) this.broadcast(room, { type: 'recovery-changed', branchId });
    }
  }

  broadcastCommentsChanged(documentId: string, branchId: string): void {
    const room = this.rooms.get(branchId);
    if (room?.documentId === documentId) this.broadcast(room, { type: 'comments-changed', branchId });
  }

  /** A stable recovery receipt and any review candidates commit atomically
   * with the CRDT delta. Evidence is supplied by the device and cannot replace
   * content, assert another author's identity, or silently resolve a warning. */
  async recoverUpdate(documentId: string, branchId: string, userId: string, id: string, update: Uint8Array, evidence: { base: unknown; local: unknown; baseLayout?:unknown; localLayout?:unknown }, excludePeer?: string, onCommit?: UpdateCommitted): Promise<number> {
    if (update.byteLength > 1_000_000) throw new HttpError(413, 'Cập nhật vượt giới hạn dung lượng.');
    if (!id.length || id.length > 128) throw new HttpError(400, 'Mã phục hồi không hợp lệ.');
    let base: DocumentContent | null, local: DocumentContent;
    try { base = evidence.base === null ? null : validateContent(evidence.base); local = validateContent(evidence.local); }
    catch { throw new HttpError(400, 'Bản đối chiếu khi kết nối lại không hợp lệ hoặc quá lớn.'); }
    let baseLayout:PageLayout|null|undefined,localLayout:PageLayout|undefined;
    if(evidence.baseLayout!==undefined||evidence.localLayout!==undefined){
      if(!isValidPageLayout(evidence.localLayout)||(evidence.baseLayout!==null&&!isValidPageLayout(evidence.baseLayout)))throw new HttpError(400,'Thiết lập trang đối chiếu không hợp lệ.');
      baseLayout=evidence.baseLayout===null?null:normalizePage(evidence.baseLayout);localLayout=normalizePage(evidence.localLayout);
    }
    return this.serial(branchId, async () => {
      const result = await this.db.transaction(async tx => {
        requireWrite(await documentRole(tx, documentId, userId));
        if(base)await assertDocumentAssets(tx,documentId,base);
        await assertDocumentAssets(tx,documentId,local);
        const row = (await tx.query<BranchRow>('SELECT id,document_id,state,revision FROM branches WHERE id=$1 AND document_id=$2 FOR UPDATE', [branchId, documentId])).rows[0];
        if (!row) throw new HttpError(404, 'Không tìm thấy nhánh tài liệu.');
        const receipt = (await tx.query<{ branch_id: string; actor_id: string; guarded: boolean }>("SELECT branch_id,actor_id,items @> '[{\"duplicatePrevented\":true}]'::jsonb AS guarded FROM recovery_reviews WHERE id=$1", [id])).rows[0];
        if (receipt) {
          if (receipt.branch_id !== branchId || receipt.actor_id !== userId) throw new HttpError(409, 'Mã phục hồi đã được sử dụng.');
          return { revision: row.revision, repeated: true, changed: false, warning: false, guarded: receipt.guarded };
        }
        if ((await tx.query('SELECT id FROM document_updates WHERE id=$1', [id])).rows.length) throw new HttpError(409, 'Mã cập nhật đã được sử dụng.');
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, binary(row.state));
          const server = validateContent(readContent(doc)), previous = Y.encodeStateAsUpdate(doc), serverLayout=readPageLayout(doc);
          const vector = Y.encodeStateVector(doc);
          let merged: DocumentContent;
          try {
            const orderLog=captureExperimentalOrderLog(doc),protectedTopology=captureExperimentalProtectedTopology(doc);
            Y.applyUpdate(doc, update);
            validateExperimentalOrderTransition(orderLog,doc,this.allowExperimentalTableOrder);
            validateExperimentalProtectedTopology(protectedTopology,doc);
            merged = validateContent(readContent(doc));
            validatePageLayout(doc);
            if (Y.encodeStateAsUpdate(doc).byteLength > 4_000_000) throw new Error('Document storage limit');
          } catch { throw new HttpError(400, 'Cập nhật CRDT không hợp lệ hoặc vượt giới hạn tài liệu.'); }
          const changed = !Buffer.from(previous).equals(Buffer.from(Y.encodeStateAsUpdate(doc)));
          const items: RecoveryReviewItem[] = base ? detectRecoveryOverlap(base, local, server, merged) : JSON.stringify(local) === JSON.stringify(server) ? [] : [{ blockIndex: null, kind: 'structure', base: 'Không có mốc trước mất kết nối trên thiết bị này', local: contentToText(local), server: contentToText(server), merged: contentToText(merged) }];
          const accepted = guardReplacements(doc, update, vector, items, server);
          const revision = changed ? await this.recordUpdate(tx, documentId, row, userId, id, accepted, doc) : row.revision;
          retainTableRecoveryEvidence(items,base,local,server,merged);
          if(localLayout&&baseLayout!==undefined)items.push(...detectRecoveryLayout(baseLayout,localLayout,serverLayout,readPageLayout(doc),baseLayout?mergePageLayout(baseLayout,localLayout,serverLayout):null));
          await recordReview(tx, documentId, branchId, userId, id, revision, items);
          return { revision, repeated: false, changed, warning: items.length > 0, accepted, guarded: accepted !== update };
        } finally { doc.destroy(); }
      });
      if (result.changed) this.broadcastUpdate(branchId, result.accepted ?? update, result.revision, result.guarded ? undefined : excludePeer);
      onCommit?.(result.revision, result.changed, result.guarded);
      if (result.warning) await this.broadcastRecoveryChanged(documentId, branchId);
      return result.revision;
    });
  }

  async acceptMerge(documentId: string, requestId: string, actorId: string, expectedSourceRevision: number, expectedTargetRevision: number, resolution: { content: DocumentContent; acknowledgedChanges?: string[] } | { choices: MergeChoice[] } | { orderChoices:ExperimentalOrderMergeChoice[] }): Promise<number> {
    const initial = (await this.db.query<{ target_branch_id: string }>('SELECT target_branch_id FROM merge_requests WHERE id=$1 AND document_id=$2', [requestId,documentId])).rows[0];
    if (!initial) throw new HttpError(404, 'Không tìm thấy yêu cầu hợp nhất.');
    return this.serial(initial.target_branch_id, async () => {
      const merged = await this.db.transaction(async tx => {
        const role = await documentRole(tx, documentId, actorId);
        if (role !== 'owner') throw new HttpError(403, 'Chỉ chủ tài liệu có thể duyệt hợp nhất.');
        const request = (await tx.query<{ status: string; source_branch_id: string; target_branch_id: string; base_state: Uint8Array; title: string }>('SELECT status,source_branch_id,target_branch_id,base_state,title FROM merge_requests WHERE id=$1 AND document_id=$2 FOR UPDATE', [requestId,documentId])).rows[0];
        if (!request || request.status !== 'open') throw new HttpError(409, 'Yêu cầu hợp nhất không còn mở.');
        // Lock in a stable order so concurrent merges of opposite branches cannot deadlock.
        const branches = (await tx.query<BranchRow>('SELECT id,document_id,state,revision FROM branches WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [[request.source_branch_id,request.target_branch_id]])).rows;
        const source = branches.find(b => b.id === request.source_branch_id);
        const target = branches.find(b => b.id === request.target_branch_id);
        if (!source || !target) throw new HttpError(404, 'Nhánh tài liệu không còn tồn tại.');
        await assertApprovalUnlocked(tx,target.id);
        if ((await tx.query("SELECT id FROM merge_requests WHERE document_id=$1 AND source_branch_id=$2 AND status='merged' LIMIT 1", [documentId, source.id])).rows.length) throw new HttpError(409, 'Nhánh nguồn đã được hợp nhất. Hãy tạo nhánh mới từ nhánh đích để bắt đầu vòng chỉnh sửa tiếp theo.');
        if (source.revision !== expectedSourceRevision || target.revision !== expectedTargetRevision) throw new HttpError(409, 'Một nhánh vừa thay đổi. Hãy tải lại phần so sánh trước khi duyệt.');
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, binary(target.state));
          const vector = Y.encodeStateVector(doc);
          const mode = 'choices' in resolution ? 'sections' : 'orderChoices' in resolution ? 'sections' : 'manual';
          let decisions: MergeReceipt['decisions'];
          let changed = true;
          try {
            const pageLayout = mergePageLayout(layoutFromState(request.base_state), layoutFromState(source.state), readPageLayout(doc));
            if (!pageLayout) throw new HttpError(409, 'Hai nhánh có thiết lập trang xung đột. Hãy thống nhất thiết lập trên hai nhánh rồi tải lại phần so sánh.');
            const baseDoc=new Y.Doc(),sourceDoc=new Y.Doc();
            try{
              Y.applyUpdate(baseDoc,binary(request.base_state));Y.applyUpdate(sourceDoc,binary(source.state));
              const hasOrder=[baseDoc,sourceDoc,doc].some(d=>captureExperimentalOrderLog(d).size>0);
              if('orderChoices' in resolution){
                if(!this.allowExperimentalTableOrder||!hasOrder)throw new HttpError(409,'Hợp nhất thứ tự thử nghiệm chưa khả dụng.');
                if(JSON.stringify(readPageLayout(baseDoc))!==JSON.stringify(readPageLayout(sourceDoc)))throw new HttpError(409,'Nhánh nguồn có thay đổi bố cục; chưa hỗ trợ hợp nhất thứ tự kèm bố cục.');
                const before=Y.encodeStateAsUpdate(doc);
                const beforeContent=readContent(doc);
                const selected=applyExperimentalOrderMerge(baseDoc,sourceDoc,doc,resolution.orderChoices,randomUUID);
                if(newBrokenReferences(readContent(sourceDoc),beforeContent,readContent(doc)).length)throw new HttpError(409,'Kết quả tạo tham chiếu mất đích.');
                decisions=selected.map((c,i)=>({section:'Thứ tự bảng '+c.id,index:i,action:c.action}));
                changed=!Buffer.from(before).equals(Buffer.from(Y.encodeStateAsUpdate(doc)));
              }else if(hasOrder)throw new HttpError(409,'Nhánh có lịch sử thứ tự thử nghiệm; dùng rà soát thứ tự riêng để tránh bỏ sót thay đổi.');
            }finally{baseDoc.destroy();sourceDoc.destroy();}
            if ('orderChoices' in resolution) {
              // Order-only review already appended the approved permutations;
              // never replace physical content or import source Yjs structs.
            }else if ('choices' in resolution) {
              ({ decisions, changed } = applyMergeChoices(doc, snapshotMergeState(request.base_state), snapshotMergeState(source.state), resolution.choices));
            } else {
              const baseSnapshot = snapshotMergeState(request.base_state), sourceSnapshot = snapshotMergeState(source.state), targetSnapshot = snapshotMergeState(target.state);
              const plan = planMerge(baseSnapshot, sourceSnapshot, targetSnapshot);
              if(newBrokenReferences(sourceSnapshot.content,targetSnapshot.content,resolution.content).length)throw new HttpError(409,'Kết quả hợp nhất tạo liên kết mất đích mới. Hãy giữ dấu trang hoặc sửa tham chiếu trước khi duyệt.');
              const omissions = [...inspectMergePreservation(plan, baseSnapshot.content, sourceSnapshot.content, resolution.content), ...inspectMergeTargetPreservation(plan, baseSnapshot.content, targetSnapshot.content, resolution.content)];
              const conflicts = manualMergeConflicts(plan);
              const required = new Set([...omissions, ...conflicts].map(item => item.id));
              const acknowledged = new Set(resolution.acknowledgedChanges ?? []);
              if (acknowledged.size !== (resolution.acknowledgedChanges?.length ?? 0) || [...acknowledged].some(id => !required.has(id))) throw new HttpError(400, 'Xác nhận thay đổi không khớp bản đang duyệt.');
              if (conflicts.some(item => !acknowledged.has(item.id))) throw new HttpError(400, 'Còn vùng xung đột chưa xác nhận. Hãy đối chiếu nhánh nguồn và nhánh đích rồi xác nhận cách xử lý từng vùng.');
              if (omissions.some(item => !acknowledged.has(item.id))) throw new HttpError(400, 'Bản chỉnh tay chưa giữ nguyên một số thay đổi của nhánh nguồn hoặc nhánh đích. Hãy rà soát và xác nhận từng vùng trước khi hợp nhất.');
              try { patchManualContent(doc, targetSnapshot.content, resolution.content); }
              catch (error) { if (error instanceof AmbiguousManualPatch) throw new HttpError(409, error.message); throw error; }
              if (JSON.stringify(validateContent(readContent(doc))) !== JSON.stringify(validateContent(resolution.content))) throw new Error('Merge readback mismatch');
            }
            changed = writePageLayout(doc, pageLayout) || changed;
            validateContent(readContent(doc));
            if (Y.encodeStateAsUpdate(doc).byteLength > 4_000_000) throw new Error('Document storage limit exceeded');
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(400, 'Nội dung hợp nhất không hợp lệ hoặc vượt giới hạn tài liệu.');
          }
          // Keep the exact pre-merge destination, even when automatic snapshots
          // are throttled. The checkpoint and merge commit are atomic.
          await tx.query("INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,'before-review')",
            [`before-merge:${requestId}`, target.id, Buffer.from(binary(target.state)), target.revision, 'Trước hợp nhất: '+request.title, actorId]);
          const update = changed ? Y.encodeStateAsUpdate(doc, vector) : null;
          const revision = update ? await this.recordUpdate(tx, documentId, target, actorId, randomUUID(), update, doc) : target.revision;
          await tx.query("INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind) VALUES($1,$2,$3,$4,$5,$6,'merge')",
            [`merge:${requestId}`, target.id, Buffer.from(Y.encodeStateAsUpdate(doc)), revision, request.title, actorId]);
          await tx.query("UPDATE merge_requests SET status='merged',merged_at=now(),accepted_revision=$1 WHERE id=$2", [revision,requestId]);
          await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)', [randomUUID(),documentId,target.id,actorId,'merge.accepted',JSON.stringify({requestId,sourceRevision:source.revision,targetRevision:target.revision,revision,mode,decisions,algorithmVersion:'orderChoices' in resolution?'experimental-order-v1':'structural-anchors-v2',beforeMergeVersionId:`before-merge:${requestId}`,acknowledgedChanges:'content' in resolution ? resolution.acknowledgedChanges : undefined})]);
          return { revision, update, branchId: target.id };
        } finally { doc.destroy(); }
      });
      if (merged.update) this.broadcastUpdate(merged.branchId, merged.update, merged.revision);
      return merged.revision;
    });
  }

  refreshBranchGrant(branchId:string):void {
    const room=this.rooms.get(branchId);if(room)for(const client of room.clients.values())this.disconnectClient(room,client,'Trạng thái phê duyệt thay đổi. Đang xác thực lại quyền.',4002);
  }

  revoke(documentId: string, userId?: string, refreshGrant=false): void {
    this.onAccessChange?.(documentId,userId);
    for (const room of this.rooms.values()) if (room.documentId === documentId) {
      for (const client of room.clients.values()) if (!userId || client.user.id === userId) {
        this.disconnectClient(room,client,'Quyền truy cập vừa thay đổi. Vui lòng kết nối lại.',refreshGrant?4002:1008);
      }
    }
  }

  revokeSession(sessionHash:string):void {
    this.onAccessChange?.(undefined,undefined,sessionHash);
    for(const room of this.rooms.values()) for(const client of room.clients.values()) {
      if(client.sessionHash===sessionHash) this.disconnectClient(room,client,'Phiên đăng nhập đã kết thúc.');
    }
  }

  private async connect(socket: WebSocket, request: FastifyRequest): Promise<Client> {
    checkOrigin(request, this.config);
    const user = await currentUser(this.db, request);
    const query = request.query as { documentId?: string; branchId?: string };
    if (!query.documentId || !query.branchId) throw new HttpError(400, 'Thiếu tài liệu hoặc nhánh.');
    const grant = await documentGrant(this.db, query.documentId, user.id);
    const role=grant.role;
    const sessionHash=hashToken(request.cookies[sessionCookie]!);
    const session=(await this.db.query<{expires_at:Date|string}>('SELECT expires_at FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now()',[sessionHash,user.id])).rows[0];
    if(!session) throw new HttpError(401,'Phiên đăng nhập đã hết hạn.');
    const sessionExpiresAt=new Date(session.expires_at).getTime();
    const documentId=query.documentId,branchId=query.branchId;
    return this.serial(branchId,async()=>{
      // Joining and taking the initial state share the update lock: no committed update can fall between them.
      if ((this.rooms.get(branchId)?.clients.size ?? 0) >= 64) throw new HttpError(429, 'Phòng cộng tác đã đầy.');
      const state = await this.state(documentId, branchId);
      if (socket.readyState !== 1) throw new HttpError(400, 'Kết nối đã đóng.');
      let room = this.rooms.get(branchId);
      if (!room) {
        room = { documentId, branchId, revision: state.revision, clients: new Map() };
        this.rooms.set(branchId, room);
      }
      const client: Client = {
        peerId: randomUUID(),socket,user,role,documentId,branchId,
        expiresAt:Math.min(Date.now()+this.config.leaseSeconds*1000,sessionExpiresAt,grant.expiresAt),sessionHash,sessionExpiresAt,grantExpiresAt:grant.expiresAt,typingAt:new Map(),
      };
      try {
        await this.presence?.attach({id:client.peerId,userId:user.id,sessionHash,sessionExpiresAt,documentId,branchId,socket});
        if(socket.readyState!==1) throw new HttpError(400,'Kết nối đã đóng.');
        const currentGrant=await documentGrant(this.db,documentId,user.id);
          client.role=await branchGrantRole(this.db,branchId,currentGrant.role);client.grantExpiresAt=currentGrant.expiresAt;client.expiresAt=Math.min(client.expiresAt,currentGrant.expiresAt);
        const peers = [...room.clients.values()].map(peer);
        room.clients.set(client.peerId, client);
        send(socket, { type:'ready',...state,role:client.role,peerId:client.peerId,user:{id:user.id,name:user.name},peers,expiresAt:client.expiresAt });
        this.broadcast(room, { type:'peer-joined',peer:peer(client) }, client.peerId);
        await this.refreshPresence(documentId);
        return client;
      } catch(error) {
        room.clients.delete(client.peerId);
        if(!room.clients.size) this.rooms.delete(branchId);
        await this.presence?.detach(client.peerId).catch(()=>{});
        throw error;
      }
    });
  }

  private async receive(client: Client, raw: string): Promise<void> {
    let message: Record<string, unknown>;
    try { message=JSON.parse(raw) as Record<string,unknown>; } catch { throw new HttpError(400, 'Thông điệp không hợp lệ.'); }
    if (!message || typeof message!=='object') throw new HttpError(400, 'Thông điệp không hợp lệ.');
    const session=await this.db.query('SELECT user_id FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now()',[client.sessionHash,client.user.id]);
    if (!session.rows.length) throw new HttpError(401,'Phiên đăng nhập đã hết hạn.');
    const currentGrant=await documentGrant(this.db,client.documentId,client.user.id);
    const currentRole=await branchGrantRole(this.db,client.branchId,currentGrant.role);
    if (currentRole !== client.role) {const room=this.rooms.get(client.branchId);if(room)this.disconnectClient(room,client,'Quyền truy cập đã thay đổi.',4002);return;}
    if (message.type==='ping') {
      if (typeof message.at!=='number' || !Number.isFinite(message.at)) return;
      if(this.presence && !await this.presence.touch(client.peerId)) {client.socket.close(1012,'Presence refresh required');return;}
      client.grantExpiresAt=currentGrant.expiresAt;
      client.expiresAt=Math.min(Date.now()+this.config.leaseSeconds*1000,client.sessionExpiresAt,currentGrant.expiresAt);
      const room = this.rooms.get(client.branchId);
      if (!room?.clients.has(client.peerId)) return;
      send(client.socket,{type:'pong',at:message.at,revision:room.revision});
      send(client.socket,{type:'lease',expiresAt:client.expiresAt,peers:[...room.clients.values()].map(peer)});
      return;
    }
    if(message.type==='chat-typing') {
      if(typeof message.isTyping!=='boolean' || (message.recipientId!==undefined && message.recipientId!==null && typeof message.recipientId!=='string')) throw new HttpError(400,'Thông tin đang nhập không hợp lệ.');
      const recipientId=(message.recipientId as string|null|undefined)??null;
      const channel=recipientId??'group';
      if(message.isTyping && Date.now()-(client.typingAt.get(channel)??0)<500) return;
      await this.typingHandler?.(client.documentId,client.user,recipientId,message.isTyping);
      // Stopping one conversation must not suppress the first input in another.
      if(message.isTyping) {
        client.typingAt.set(channel,Date.now());
        if(client.typingAt.size>128) client.typingAt.delete(client.typingAt.keys().next().value!);
      } else client.typingAt.delete(channel);
      return;
    }
    if (message.type==='recover') {
      requireWrite(currentRole);
      if (typeof message.id !== 'string' || !message.id.length || message.id.length > 128 || typeof message.data !== 'string' || message.data.length > 1_400_000) throw new HttpError(400, 'Thông tin phục hồi không hợp lệ.');
      let update: Uint8Array;
      try { update = decodeBase64(message.data); } catch { throw new HttpError(400, 'Dữ liệu phục hồi không hợp lệ.'); }
      const id = message.id;
      await this.recoverUpdate(client.documentId, client.branchId, client.user.id, id, update, { base: message.base, local: message.local, baseLayout:message.baseLayout, localLayout:message.localLayout }, client.peerId, (revision, changed, guarded) => {
        send(client.socket, { type: 'ack', id, revision, changed, guarded });
      });
      return;
    }
    if (message.type==='update') {
      requireWrite(currentRole);
      if (typeof message.id!=='string' || message.id.length>128 || !message.id.length || typeof message.data!=='string' || message.data.length>1_400_000) throw new HttpError(400,'Cập nhật không hợp lệ.');
      let update: Uint8Array;
      try { update=decodeBase64(message.data); } catch { throw new HttpError(400,'Dữ liệu cập nhật không hợp lệ.'); }
      const id = message.id;
      const baseRevision = typeof message.baseRevision === 'number' && Number.isSafeInteger(message.baseRevision) && message.baseRevision >= 0 ? message.baseRevision : undefined;
      await this.applyUpdate(client.documentId, client.branchId, client.user.id, id, update, client.peerId, (revision, changed, guarded) => {
        send(client.socket, { type: 'ack', id, revision, changed, guarded });
      }, baseRevision);
      return;
    }
    if (message.type==='signal') {
      if (typeof message.to!=='string' || !message.signal || typeof message.signal!=='object') throw new HttpError(400,'Thông điệp thiết lập kết nối không hợp lệ.');
      const target=this.rooms.get(client.branchId)?.clients.get(message.to);
      if (!target || target.documentId!==client.documentId || target.expiresAt<Date.now()) return;
      await documentRole(this.db,client.documentId,target.user.id);
      send(target.socket,{type:'signal',from:client.peerId,signal:message.signal});
      return;
    }
    if (message.type==='awareness') {
      if (typeof message.data!=='string' || message.data.length>87_384) throw new HttpError(413,'Thông tin hiện diện quá lớn.');
      let awareness:Uint8Array;
      try { awareness=decodeBase64(message.data); } catch { throw new HttpError(400,'Thông tin hiện diện không hợp lệ.'); }
      if (awareness.byteLength>65_536) throw new HttpError(413,'Thông tin hiện diện quá lớn.');
      this.broadcast(this.rooms.get(client.branchId),{type:'awareness',peerId:client.peerId,data:message.data},client.peerId);
      return;
    }
    throw new HttpError(400,'Loại thông điệp không được hỗ trợ.');
  }

  register(app: FastifyInstance): void {
    app.get('/sync', { websocket: true }, (socket,request) => {
      // Attach listeners synchronously; authorization and document loading may perform asynchronous I/O.
      const initialized=this.connect(socket,request);
      void initialized.catch(error=>{
        send(socket,{type:'error',code:'AUTH_FAILED',message:error instanceof HttpError?error.message:'Không thể mở phiên cộng tác.'});
        socket.close(1008,'Unauthorized');
      });
      listenForMessages(socket,{frameBytes:6_000_000,pendingBytes:8_000_000,messagesPerSecond:100},async data=>{
        const client=await initialized;
        if (socket.readyState!==1) return;
        try { await this.receive(client,data.toString()); } catch(error) {
          send(socket,{type:'error',code:error instanceof HttpError?String(error.statusCode):'SYNC_FAILED',message:error instanceof HttpError?error.message:'Không thể lưu cập nhật.'});
          if (error instanceof HttpError && [401,403,404].includes(error.statusCode)) socket.close(1008,'Access denied');
        }
      });
      socket.on('close',()=>{
        void initialized.then(async client=>{
          const room=this.rooms.get(client.branchId);
          room?.clients.delete(client.peerId);
          this.broadcast(room,{type:'peer-left',peerId:client.peerId});
          if (room?.clients.size===0) this.rooms.delete(client.branchId);
          await this.presence?.detach(client.peerId);
        }).catch(()=>{});
      });
    });
  }

  close(): void {
    clearInterval(this.sweep);
    for (const room of this.rooms.values()) for (const client of room.clients.values()) client.socket.close(1001,'Server shutdown');
    this.rooms.clear();
  }
}

function layoutFromState(state: Uint8Array): PageLayout {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, binary(state));
    return readPageLayout(doc);
  } finally { doc.destroy(); }
}
