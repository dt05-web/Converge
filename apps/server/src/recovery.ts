import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RecoveryReviewItem } from '@converge/shared';
import type { Database, Queryable } from './database.js';
import type { Collaboration } from './collaboration.js';
import {registerRecoveryCellCopy} from './recovery-cell-copy.js';
import { currentUser, documentRole, HttpError, requireWrite } from './security.js';

const root = '/api/documents/:id/branches/:branchId/recoveries';
const ids = z.object({ id: z.uuid(), branchId: z.uuid() });
type ReviewRow = { id: string; authorId: string; authorName: string; createdAt: Date | string; resolved: boolean; resolvedAt: Date | string | null; revision: number; items: RecoveryReviewItem[] };

async function branch(db: Queryable, documentId: string, branchId: string, userId: string, write = false) {
  const role = await documentRole(db, documentId, userId);
  if (write) requireWrite(role);
  const row = (await db.query<{ revision: number }>('SELECT revision FROM branches WHERE id=$1 AND document_id=$2 FOR SHARE', [branchId, documentId])).rows[0];
  if (!row) throw new HttpError(404, 'Không tìm thấy nhánh tài liệu.');
  return row;
}

/** Reviews record client-reported recovery evidence. Resolving acknowledges
 * human inspection; it never chooses a value or replaces document content. */
export class RecoveryService {
  constructor(private db: Database, private collaboration: Collaboration) {}

  register(app: FastifyInstance): void {
    registerRecoveryCellCopy(app,this.db,this.collaboration);
    app.get('/api/recovery-notifications', async request => {
      const user = await currentUser(this.db, request);
      const { documentId } = z.object({ documentId: z.uuid().optional() }).parse(request.query);
      const { rows } = await this.db.query(`SELECT r.id, d.id AS "documentId", d.title, b.id AS "branchId", b.name AS "branchName", r.resolved
        FROM recovery_notifications n JOIN recovery_reviews r ON r.id=n.recovery_id
        JOIN branches b ON b.id=r.branch_id JOIN documents d ON d.id=b.document_id
        JOIN document_members m ON m.document_id=d.id AND m.user_id=n.recipient_id
        WHERE n.recipient_id=$1 AND (m.access_expires_at IS NULL OR m.access_expires_at>now())
          AND (NOT r.resolved OR n.read_at IS NULL) AND ($2::text IS NULL OR d.id=$2)
        ORDER BY r.created_at DESC, r.id`, [user.id, documentId ?? null]);
      return { notifications: rows };
    });
    app.post(`${root}/:recoveryId/read`, async request => {
      const user = await currentUser(this.db, request);
      const p = ids.extend({ recoveryId: z.string().min(1).max(128) }).parse(request.params);
      await this.db.transaction(async tx => {
        await branch(tx, p.id, p.branchId, user.id);
        await tx.query(`UPDATE recovery_notifications SET read_at=now() WHERE recipient_id=$1 AND recovery_id=$2 AND read_at IS NULL
          AND EXISTS (SELECT 1 FROM recovery_reviews WHERE id=$2 AND branch_id=$3)`, [user.id, p.recoveryId, p.branchId]);
      });
      return { ok: true };
    });
    app.get(root, async request => {
      const user = await currentUser(this.db, request), p = ids.parse(request.params);
      const { offset } = z.object({ offset: z.coerce.number().int().nonnegative().max(100_000).default(0) }).parse(request.query);
      return this.db.transaction(async tx => {
        const current = await branch(tx, p.id, p.branchId, user.id);
        const counts = (await tx.query<{ total: number; open: number }>('SELECT count(*)::int AS total,count(*) FILTER(WHERE NOT resolved)::int AS open FROM recovery_reviews WHERE branch_id=$1 AND jsonb_array_length(items)>0', [p.branchId])).rows[0]!;
        const rows = (await tx.query<ReviewRow>(`SELECT r.id,r.actor_id AS "authorId",u.name AS "authorName",r.created_at AS "createdAt",r.resolved,r.resolved_at AS "resolvedAt",r.revision,COALESCE((SELECT jsonb_agg(CASE WHEN entry.item ? 'richEvidence' THEN (entry.item - 'richEvidence') || '{"hasRichEvidence":true}'::jsonb ELSE entry.item END ORDER BY entry.ord) FROM jsonb_array_elements(r.items) WITH ORDINALITY AS entry(item,ord)), '[]'::jsonb) AS items FROM recovery_reviews r JOIN users u ON u.id=r.actor_id WHERE r.branch_id=$1 AND jsonb_array_length(r.items)>0 ORDER BY r.resolved,r.created_at DESC,r.id DESC LIMIT 100 OFFSET $2`, [p.branchId, offset])).rows;
        return {
          recoveries: rows.map(row => ({ id: row.id, author: { id: row.authorId, name: row.authorName }, createdAt: new Date(row.createdAt).toISOString(), resolved: row.resolved, resolvedAt: row.resolvedAt ? new Date(row.resolvedAt).toISOString() : null, revision: row.revision, items: row.items })),
          currentRevision: current.revision, openCount: counts.open, nextOffset: offset + rows.length < counts.total ? offset + rows.length : null,
        };
      });
    });
    app.get(`${root}/:recoveryId/evidence/:itemIndex`, async (request,reply) => {
      const user=await currentUser(this.db,request),p=ids.extend({recoveryId:z.string().min(1).max(128),itemIndex:z.coerce.number().int().min(0).max(100000)}).parse(request.params);
      const evidence=await this.db.transaction(async tx=>{
        await branch(tx,p.id,p.branchId,user.id);
        const row=(await tx.query<{items:RecoveryReviewItem[]}>('SELECT items FROM recovery_reviews WHERE id=$1 AND branch_id=$2',[p.recoveryId,p.branchId])).rows[0];
        const rich=row?.items[p.itemIndex]?.richEvidence;
        if(!rich)throw new HttpError(404,'Không tìm thấy bản đối chiếu rich-text.');
        return rich;
      });
      reply.header('Cache-Control','no-store').header('Content-Disposition','attachment; filename="recovery-rich-evidence.json"');
      return {format:'converge-recovery-evidence-v1',note:'Base and local are client-reported evidence, not authenticated revisions. No automatic restore.',...evidence};
    });
    app.post(`${root}/:recoveryId/resolve`, async request => {
      const user = await currentUser(this.db, request), p = ids.extend({ recoveryId: z.string().min(1).max(128) }).parse(request.params);
      const body = z.object({ expectedRevision: z.number().int().nonnegative() }).parse(request.body);
      await this.db.transaction(async tx => {
        const current = await branch(tx, p.id, p.branchId, user.id, true);
        if (body.expectedRevision !== current.revision) throw new HttpError(409, 'Tài liệu vừa thay đổi. Hãy tải lại và rà soát trước khi xác nhận.');
        const row = (await tx.query('UPDATE recovery_reviews SET resolved=true,resolved_at=now(),resolved_by=$1 WHERE id=$2 AND branch_id=$3 AND NOT resolved AND jsonb_array_length(items)>0 RETURNING id', [user.id, p.recoveryId, p.branchId])).rows[0];
        if (!row) throw new HttpError(409, 'Cảnh báo không còn mở hoặc không thuộc nhánh này.');
      });
      await this.collaboration.broadcastRecoveryChanged(p.id, p.branchId);
      return { ok: true };
    });
  }
}
