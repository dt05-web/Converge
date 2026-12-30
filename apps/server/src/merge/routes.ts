import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import * as Y from 'yjs';
import { captureExperimentalOrderLog,planExperimentalOrderMerge,planExperimentalContentMerge,experimentalExportSnapshot,readContent,readPageLayout, plainMergeParagraph, type DocumentContent, type MergeChoice, type MergeReceipt } from '@converge/shared';
import type { Collaboration } from '../collaboration.js';
import type { Config } from '../config.js';
import { binary, type Database } from '../database.js';
import { currentUser, documentRole, HttpError, requireOwner, requireWrite } from '../security.js';
import { planMerge, snapshotMergeState } from './section-plan.js';
import { suggestMergeText } from './ai/openai.js';
import { mergeDocumentText } from './ai/document-text.js';
import { suggestWithMoc1 } from '../moc1-provider.js';
import { analyzeSemanticMerge } from './semantic.js';
import { analyzeMergePreview } from './preview-analysis.js';
import { reviewTextRegions } from './text-composition.js';
import type {AssistantProvider} from '../assistant/provider.js';
import {localMergeAvailable,suggestScopedLocalText} from './ai/local-text.js';

const root = '/api/documents/:id/merge-requests';
const revisions = {
  expectedSourceRevision: z.number().int().min(0),
  expectedTargetRevision: z.number().int().min(0),
};
const ids = z.object({ id: z.uuid() });
const requestIds = ids.extend({ requestId: z.uuid() });
const fields = 'id,title,status,source_branch_id AS "sourceBranchId",target_branch_id AS "targetBranchId",source_revision AS "sourceRevision",target_revision AS "targetRevision",created_at AS "createdAt",merged_at AS "mergedAt",author_id AS "authorId"';
const changeId = z.string().trim().min(1).max(96);
const suggestionRequest = z.preprocess(
  input => typeof input === 'object' && input !== null && !('scope' in input) ? { ...input, scope: 'paragraph' } : input,
  z.discriminatedUnion('scope', [
    z.object({ ...revisions, scope: z.literal('paragraph'), changeId,
      provider: z.enum(['moc1', 'openai', 'local']).default('openai'), consent: z.literal(true) }),
    z.object({ ...revisions, scope: z.literal('document'), provider: z.literal('moc1'), consent: z.literal(true) }),
  ]),
);
const acceptance = z.object({
  ...revisions,
  content: z.record(z.string(), z.unknown()).optional(),
  acknowledgedChanges: z.array(changeId).max(12000).optional(),
  choices: z.array(z.discriminatedUnion('action', [
    z.object({ id: changeId, action: z.literal('source'), content: z.never().optional() }),
    z.object({ id: changeId, action: z.literal('target'), content: z.never().optional() }),
    z.object({ id: changeId, action: z.literal('edit'), content: z.record(z.string(), z.unknown()) }),
  ])).max(12000).optional(),
}).refine(body => (body.content === undefined) !== (body.choices === undefined), {
  message: 'Hãy gửi một kết quả duyệt bằng nội dung toàn văn hoặc danh sách lựa chọn theo đoạn.',
});

type MergeRow = { status: string; sourceBranchId: string; targetBranchId: string; base_state: Uint8Array };
type Branch = { id: string; state: Uint8Array; revision: number };
type AuditRow = { reviewer: string; reviewedAt: Date; payload: Omit<MergeReceipt, 'reviewer' | 'reviewedAt' | 'content'>; state: Uint8Array | null };

export function registerMergeRoutes(app: FastifyInstance, db: Database, collaboration: Collaboration, parseDocument: (value: unknown) => DocumentContent, mergeAI?: Config['mergeAI'], semanticShadow = false,semanticV3=false,assistantProvider?:AssistantProvider) {
  app.get(root, async request => {
    const user = await currentUser(db, request);
    const { id } = ids.parse(request.params);
    await documentRole(db, id, user.id);
    return { mergeRequests: (await db.query(`SELECT ${fields} FROM merge_requests WHERE document_id=$1 ORDER BY created_at DESC`, [id])).rows };
  });

  app.post(root, async (request, reply) => {
    const user = await currentUser(db, request);
    const { id } = ids.parse(request.params);
    requireWrite(await documentRole(db, id, user.id));
    const body = z.object({ sourceBranchId: z.uuid(), targetBranchId: z.uuid(), title: z.string().trim().min(1).max(180) }).parse(request.body);
    if (body.sourceBranchId === body.targetBranchId) throw new HttpError(400, 'Nhánh nguồn và nhánh đích phải khác nhau.');
    const result = await db.transaction(async tx => {
      const { rows } = await tx.query<Branch & { parent_branch_id: string; base_state: Uint8Array }>(
        'SELECT id,parent_branch_id,state,base_state,revision FROM branches WHERE document_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE',
        [id, [body.sourceBranchId, body.targetBranchId]]);
      const source = rows.find(branch => branch.id === body.sourceBranchId);
      const target = rows.find(branch => branch.id === body.targetBranchId);
      if (!source || !target) throw new HttpError(404, 'Không tìm thấy nhánh nguồn hoặc nhánh đích.');
      if (source.parent_branch_id !== target.id) throw new HttpError(400, 'Bản đầu hỗ trợ hợp nhất nhánh về nhánh cha trực tiếp.');
      if ((await tx.query("SELECT id FROM merge_requests WHERE document_id=$1 AND source_branch_id=$2 AND status='merged' LIMIT 1", [id, source.id])).rows.length) throw new HttpError(409, 'Nhánh nguồn đã được hợp nhất. Hãy tạo nhánh mới từ nhánh đích để bắt đầu vòng chỉnh sửa tiếp theo.');
      return (await tx.query(`INSERT INTO merge_requests(id,document_id,source_branch_id,target_branch_id,base_state,source_revision,target_revision,title,author_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${fields}`,
        [randomUUID(), id, source.id, target.id, Buffer.from(binary(source.base_state)), source.revision, target.revision, body.title, user.id])).rows[0];
    });
    return reply.code(201).send({ mergeRequest: result });
  });

  app.get(`${root}/:requestId`, async request => {
    const user = await currentUser(db, request);
    const { id, requestId } = requestIds.parse(request.params);
    const role = await documentRole(db, id, user.id);
    const row = (await db.query<MergeRow>(`SELECT ${fields},base_state FROM merge_requests WHERE id=$1 AND document_id=$2`, [requestId, id])).rows[0];
    if (!row) throw new HttpError(404, 'Không tìm thấy yêu cầu hợp nhất.');
    const { base_state, ...mergeRequest } = row;
    const branches = (await db.query<Branch>('SELECT id,state,revision FROM branches WHERE document_id=$1 AND id=ANY($2::text[])', [id, [row.sourceBranchId, row.targetBranchId]])).rows;
    const source = branches.find(branch => branch.id === row.sourceBranchId);
    const target = branches.find(branch => branch.id === row.targetBranchId);
    if (!source || !target) throw new HttpError(404, 'Nhánh tài liệu không còn tồn tại.');
    const baseSnapshot = snapshotMergeState(base_state);
    const sourceSnapshot = snapshotMergeState(source.state);
    const targetSnapshot = snapshotMergeState(target.state);
    const result = {
      mergeRequest, base: baseSnapshot.content, source: sourceSnapshot.content, target: targetSnapshot.content,
      sourceRevision: source.revision, targetRevision: target.revision,
    };
    // Order metadata is not represented by the ordinary structural review.
    // Return a dedicated plan, never an empty normal plan that drops intents.
    const orderDocs=[base_state,source.state,target.state].map(state=>{const d=new Y.Doc();Y.applyUpdate(d,binary(state));return d;});
    try{
      if(orderDocs.some(d=>captureExperimentalOrderLog(d).size)){
        const [b,s,t]=orderDocs as [Y.Doc,Y.Doc,Y.Doc];
        const projection=(d:Y.Doc)=>{try{return experimentalExportSnapshot(d,readContent(d))??readContent(d);}catch{return null;}};
        let items:{id:string;axis:'row'|'column';original:number[];proposed:number[];current:number[];tableNumber:number}[]=[];
        let contentItems:{id:string;label:string;tableNumber:number;original:DocumentContent;proposed:DocumentContent;current:DocumentContent}[]=[];
        let blocked:string|null=null;
        if(row.status==='open'){
          try{
            if(!collaboration.experimentalTableOrderEnabled)throw Error('Chế độ thử nghiệm không được bật.');
            if(JSON.stringify(readPageLayout(b))!==JSON.stringify(readPageLayout(s)))throw Error('Nhánh nguồn thay đổi bố cục.');
            const plan=planExperimentalOrderMerge(b,s,t);
            const contentPlan=planExperimentalContentMerge(b,s,t);
            if(!plan.length&&!contentPlan.length)throw Error('Không có thay đổi nguồn mới cần duyệt.');
            contentItems=contentPlan.map(p=>({id:p.id,label:p.label,tableNumber:p.tableNumber,original:(p.preview?.original??p.original).toJSON(),proposed:(p.preview?.proposed??p.proposed).toJSON(),current:(p.preview?.current??p.current).toJSON()}));
            contentItems.push(...plan.filter(p=>p.visibility).map(p=>({id:p.id,label:'Xóa logic / khôi phục hiển thị (giữ dữ liệu CRDT)',tableNumber:p.path[0]!+1,original:p.visibility!.preview.original.toJSON(),proposed:p.visibility!.preview.proposed.toJSON(),current:p.visibility!.preview.current.toJSON()})));
            contentItems.push(...plan.filter(p=>p.cellMerge).map(p=>({id:p.id,label:'Gộp / tách ô logic (giữ từng ô CRDT gốc)',tableNumber:p.path[0]!+1,original:p.cellMerge!.preview.original.toJSON(),proposed:p.cellMerge!.preview.proposed.toJSON(),current:p.cellMerge!.preview.current.toJSON()})));
            items=plan.filter(p=>!p.visibility&&!p.cellMerge).map((p,i)=>({id:p.id,axis:p.axis,tableNumber:p.path[0]!+1,original:p.original.map(k=>p.expected.keys[p.axis].indexOf(k)+1),proposed:p.proposed.map(k=>p.expected.keys[p.axis].indexOf(k)+1),current:p.current.map(k=>p.expected.keys[p.axis].indexOf(k)+1)}));
          }catch(e){blocked=e instanceof Error?e.message:'Không thể lập phương án thứ tự.';}
        }
        return {...result,experimentalOrderReview:{items,contentItems,blocked,base:projection(b),source:projection(s),target:projection(t)},aiAvailable:false};
      }
    }finally{orderDocs.forEach(d=>d.destroy());}
    if (row.status !== 'merged') {
      const aiProvider = row.status === 'open' && role === 'owner' ? mergeAI?.provider : undefined;
      const texts = aiProvider === 'moc1' ? [result.base, result.source, result.target].map(mergeDocumentText) : [];
      const aiDocumentAvailable = texts.every(text => text !== null) && texts.some(Boolean);
      return { ...result, plan: planMerge(baseSnapshot, sourceSnapshot, targetSnapshot),
        semanticAvailable: semanticShadow && row.status === 'open' && role === 'owner',
        semanticV3Available: semanticV3 && row.status==='open' && role==='owner' ? true : undefined,
        aiAvailable: Boolean(aiProvider), aiProvider, aiDocumentAvailable, localTextAIAvailable: row.status==='open'&&role==='owner'&&localMergeAvailable(assistantProvider) };
    }

    const audit = (await db.query<AuditRow>(`SELECT u.name AS reviewer,a.created_at AS "reviewedAt",a.payload,s.state
      FROM sync_audit a JOIN users u ON u.id=a.actor_id
      LEFT JOIN document_snapshots s ON s.id=$3 AND s.branch_id=a.branch_id
      WHERE a.document_id=$1 AND a.event_type='merge.accepted' AND a.payload->>'requestId'=$2
      ORDER BY a.created_at DESC LIMIT 1`, [id, requestId, `merge:${requestId}`])).rows[0];
    const receipt: MergeReceipt | undefined = audit && {
      ...audit.payload, reviewer: audit.reviewer, reviewedAt: new Date(audit.reviewedAt).toISOString(),
      content: audit.state ? snapshotMergeState(audit.state).content : undefined,
    };
    return { ...result, receipt };
  });

  app.post(`${root}/:requestId/ai-suggestion`, {
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async request => {
    const user = await currentUser(db, request);
    const { id, requestId } = requestIds.parse(request.params);
    requireOwner(await documentRole(db, id, user.id));
    const body = suggestionRequest.parse(request.body);
    const useLocal=body.scope==='paragraph'&&body.provider==='local';
    if(useLocal&&!localMergeAvailable(assistantProvider))throw new HttpError(503,'Máy chủ chưa cấu hình LLM cục bộ. Không tự chuyển sang dịch vụ ngoài.');
    if(!useLocal&&!mergeAI)throw new HttpError(503,'Máy chủ chưa bật gợi ý AI cho hợp nhất.');
    if (!useLocal&&body.provider !== mergeAI?.provider) {
      throw new HttpError(409, 'Cấu hình AI đã thay đổi. Hãy tải lại phần so sánh.');
    }
    const params = [id, requestId, body.expectedSourceRevision, body.expectedTargetRevision];
    const scope = `FROM merge_requests m JOIN branches s ON s.id=m.source_branch_id
      JOIN branches t ON t.id=m.target_branch_id
      WHERE m.document_id=$1 AND m.id=$2 AND m.status='open' AND s.revision=$3 AND t.revision=$4`;
    const input = (await db.query<{ base: Uint8Array; source: Uint8Array; target: Uint8Array }>(
      `SELECT m.base_state AS base,s.state AS source,t.state AS target ${scope}`, params)).rows[0];
    if (!input) throw new HttpError(409, 'Yêu cầu hoặc phiên bản đã đổi. Hãy tải lại phần so sánh.');
    const base = snapshotMergeState(input.base), source = snapshotMergeState(input.source), target = snapshotMergeState(input.target);
    let originalText, sourceText, targetText;
    let scoped: {base:DocumentContent;source:DocumentContent;target:DocumentContent}|undefined;
    if (body.scope === 'document') {
      [originalText, sourceText, targetText] = [base, source, target].map(snapshot => mergeDocumentText(snapshot.content));
      if (originalText == null || sourceText == null || targetText == null || !(originalText || sourceText || targetText)) {
        throw new HttpError(400, 'Đối chiếu toàn văn hỗ trợ đoạn văn và tiêu đề, tối đa 80 khối và 12.000 ký tự mỗi bản.');
      }
    } else {
      const plan = planMerge(base, source, target);
      const change = plan.mode === 'sections' && plan.changes.find(item => item.id === body.changeId && item.kind === 'conflict');
      if (!change) throw new HttpError(400, 'Chỉ đoạn đang xung đột có thể nhận gợi ý.');
      originalText = plainMergeParagraph(base.content.content?.[change.baseIndex!]);
      sourceText = plainMergeParagraph(source.content.content?.[change.sourceIndex!]);
      targetText = plainMergeParagraph(target.content.content?.[change.targetIndex!]);
      if (!originalText || !sourceText || !targetText) throw new HttpError(400, 'Gợi ý AI hỗ trợ đoạn văn thuần tối đa 2.400 ký tự mỗi bản.');
      if(useLocal){const b=base.content.content![change.baseIndex!]!,s=source.content.content![change.sourceIndex!]!,t=target.content.content![change.targetIndex!]!;if(JSON.stringify(b.attrs??{})!==JSON.stringify(s.attrs??{})||JSON.stringify(b.attrs??{})!==JSON.stringify(t.attrs??{}))throw new HttpError(400,'Đoạn có thay đổi định dạng khối; hãy duyệt thủ công.');scoped={base:{type:'doc',content:[b]},source:{type:'doc',content:[s]},target:{type:'doc',content:[t]}};}
    }

    const texts = { base: originalText, source: sourceText, target: targetText };
    const controller=new AbortController();const abort=()=>controller.abort();request.raw.once('aborted',abort);
    let suggestion;
    try { suggestion=useLocal&&scoped&&localMergeAvailable(assistantProvider)?await suggestScopedLocalText(assistantProvider,{...scoped,scenarioId:requestId,family:id,regionId:body.scope==='paragraph'?body.changeId:'document',revisions:{source:body.expectedSourceRevision,target:body.expectedTargetRevision},contextComplete:false},controller.signal):mergeAI?.provider==='moc1'?await suggestWithMoc1(mergeAI.python,texts,body.scope):mergeAI?.provider==='openai'&&!useLocal?await suggestMergeText(mergeAI,texts):null; }
    finally{request.raw.removeListener('aborted',abort);}
    if(!suggestion)throw new HttpError(503,'Không có provider hợp nhất phù hợp.');
    await currentUser(db, request);
    requireOwner(await documentRole(db, id, user.id));
    if (!(await db.query(`SELECT m.id ${scope}`, params)).rows.length) {
      throw new HttpError(409, 'Yêu cầu hoặc phiên bản đã đổi. Hãy tải lại phần so sánh.');
    }
    return suggestion;
  });

  app.post(`${root}/:requestId/semantic-analysis`, { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async request => {
    const user = await currentUser(db, request), { id, requestId } = requestIds.parse(request.params);
    requireOwner(await documentRole(db, id, user.id));
    if (!semanticShadow) throw new HttpError(404, 'Phân tích ngữ nghĩa thử nghiệm chưa được bật.');
    const body = z.object(revisions).strict().parse(request.body);
    const scope = `FROM merge_requests m JOIN branches s ON s.id=m.source_branch_id JOIN branches t ON t.id=m.target_branch_id
      WHERE m.document_id=$1 AND m.id=$2 AND m.status='open' AND s.revision=$3 AND t.revision=$4`;
    const params = [id, requestId, body.expectedSourceRevision, body.expectedTargetRevision];
    const row = (await db.query<{ base: Uint8Array; source: Uint8Array; target: Uint8Array }>(`SELECT m.base_state AS base,s.state AS source,t.state AS target ${scope}`, params)).rows[0];
    if (!row) throw new HttpError(409, 'Bản rà soát đã đổi. Hãy tải lại phần so sánh.');
    let result;
    try {
      const base=snapshotMergeState(row.base),source=snapshotMergeState(row.source),target=snapshotMergeState(row.target);
      result = {...analyzeSemanticMerge({base:base.content,source:source.content,target:target.content}),textReviews:reviewTextRegions(planMerge(base,source,target),base.content,source.content,target.content)};
    }
    catch { throw new HttpError(413, 'Tài liệu vượt giới hạn phân tích thử nghiệm. Bạn vẫn có thể duyệt thủ công.'); }
    requireOwner(await documentRole(db, id, user.id));
    if (!(await db.query(`SELECT m.id ${scope}`, params)).rows.length) throw new HttpError(409, 'Bản rà soát đã đổi. Hãy tải lại phần so sánh.');
    return result;
  });

  app.post(`${root}/:requestId/preview-analysis`, { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async request => {
    const user = await currentUser(db, request), { id, requestId } = requestIds.parse(request.params);
    requireOwner(await documentRole(db, id, user.id));
    if (!semanticShadow) throw new HttpError(404, 'Phân tích ngữ nghĩa thử nghiệm chưa được bật.');
    const body = z.object({ ...revisions, content: z.record(z.string(), z.unknown()) }).strict().parse(request.body);
    const candidate = parseDocument(body.content);
    const scope = `FROM merge_requests m JOIN branches s ON s.id=m.source_branch_id JOIN branches t ON t.id=m.target_branch_id
      WHERE m.document_id=$1 AND m.id=$2 AND m.status='open' AND s.revision=$3 AND t.revision=$4`;
    const params = [id, requestId, body.expectedSourceRevision, body.expectedTargetRevision];
    const row = (await db.query<{ base: Uint8Array }>(`SELECT m.base_state AS base ${scope}`, params)).rows[0];
    if (!row) throw new HttpError(409, 'Bản rà soát đã đổi. Hãy tải lại phần so sánh.');
    let result;
    try { result = analyzeMergePreview(snapshotMergeState(row.base).content, candidate); }
    catch { throw new HttpError(413, 'Bản xem trước vượt giới hạn phân tích. Bạn vẫn có thể duyệt thủ công.'); }
    requireOwner(await documentRole(db, id, user.id));
    if (!(await db.query(`SELECT m.id ${scope}`, params)).rows.length) throw new HttpError(409, 'Bản rà soát đã đổi. Hãy tải lại phần so sánh.');
    return result;
  });

  app.post(`${root}/:requestId/accept-order`,async request=>{
    const user=await currentUser(db,request),{id,requestId}=requestIds.parse(request.params);
    if(!collaboration.experimentalTableOrderEnabled)throw new HttpError(404,'Hợp nhất thứ tự thử nghiệm chưa được bật.');
    const body=z.object({...revisions,choices:z.array(z.object({id:z.string().min(1).max(120),action:z.enum(['source','target'])}).strict()).min(1).max(512)}).strict().parse(request.body);
    const revision=await collaboration.acceptMerge(id,requestId,user.id,body.expectedSourceRevision,body.expectedTargetRevision,{orderChoices:body.choices});
    return {ok:true,revision};
  });

  app.post(`${root}/:requestId/accept`, async request => {
    const user = await currentUser(db, request);
    const { id, requestId } = requestIds.parse(request.params);
    const body = acceptance.parse(request.body);
    const resolution = body.choices ? { choices: body.choices as MergeChoice[] } : { content: parseDocument(body.content), acknowledgedChanges: body.acknowledgedChanges };
    const revision = await collaboration.acceptMerge(id, requestId, user.id, body.expectedSourceRevision, body.expectedTargetRevision, resolution);
    return { ok: true, revision };
  });
}
