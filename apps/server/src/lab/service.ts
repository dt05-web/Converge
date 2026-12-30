import {buildSemanticNextCorpus} from '../../../../experiments/converge-quality/semantic-next/lab-corpus.js';
import { randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { TRAINING_INTENTS, TRAINING_RELATIONS, QUALITY_ERRORS, type TrainingCase, type TrainingCaseView, type TrainingReview } from '@converge/shared';
import type { Database, Queryable } from '../database.js';
import { currentUser, HttpError } from '../security.js';
import { buildCorpus, loadFrozenGuard } from '../../../../experiments/arsm-training/corpus.js';
import { objectiveVerification } from './objective.js';
import { loadLabCandidate } from '../../../../experiments/arsm-training/candidate.js';
import { buildHybridCorpus, observationReader } from '../../../../experiments/arsm-hybrid/bridge.js';
import { analyzeHybrid } from './hybrid/engine.js';
import {buildQualitySemanticCorpus} from '../../../../experiments/converge-quality/lab-corpus.js';
import { buildV3Corpus } from '../../../../experiments/arsm-v3/data.js';
import { equivalentReviews } from './review-consensus.js';
export { equivalentReviews } from './review-consensus.js';

const notes = z.array(z.string().trim().min(1).max(2000)).max(40);
const reviewSchema = z.object({ relation: z.enum(TRAINING_RELATIONS), sourceIntents: z.array(z.enum(TRAINING_INTENTS)).min(1).max(15), targetIntents: z.array(z.enum(TRAINING_INTENTS)).min(1).max(15), choice: z.enum(['source', 'target', 'both', 'custom', 'review']), mergedText: z.string().max(24000), preserve: notes, reject: z.array(z.enum(['source', 'target', 'both', 'custom'])).max(4), rationale: z.string().max(3000), independent: z.boolean(), acceptableResults: notes.optional(), forbiddenTransformations: notes.optional(), factSources: notes.optional(), candidateVerdicts: z.array(z.object({ id: z.string().max(100), verdict: z.enum(['ACCEPTABLE', 'UNSAFE', 'UNKNOWN']), rationale: z.string().max(1500),errorTags:z.array(z.enum(QUALITY_ERRORS)).max(15).optional() }).strict()).max(12).optional(),preferences:z.array(z.object({left:z.string().max(100),right:z.string().max(100),outcome:z.enum(['LEFT','RIGHT','TIE','UNCERTAIN']),reasons:notes,rationale:z.string().max(1500)}).strict()).max(12).optional() }).strict();
const identity = z.object({ projectId: z.uuid() }), sampleIdentity = identity.extend({ caseId: z.string().min(1).max(140) });
type Project = { id: string; name: string; owner_id: string; reviewer_b: string | null; adjudicator_id: string | null; data_hash: string; queue: string[] };
type ReviewRow = { reviewer_id: string; payload: TrainingReview; version: number; submitted_at: string | Date | null };
export function findResearchRoot() { let directory = process.cwd(); for (let i = 0; i < 6; i++) { if (existsSync(resolve(directory, 'experiments/arsm-v2/datasets/cmb-v2.jsonl'))) return directory; directory = dirname(directory); } throw new Error('Research corpus not installed in this checkout'); }
function consensus(project: Project, rows: ReviewRow[]) {
  const first = rows.find(r => r.reviewer_id === project.owner_id && r.submitted_at), second = rows.find(r => r.reviewer_id === project.reviewer_b && r.submitted_at);
  if (!first || !second) return 'awaiting' as const;
  if (rows.some(r => r.reviewer_id === project.adjudicator_id && r.submitted_at)) return 'adjudicated' as const;
  return equivalentReviews(first.payload, second.payload) ? 'agreed' as const : 'disputed' as const;
}
export async function registerTrainingLab(app: FastifyInstance, db: Database) {
  for (const statement of [
    `CREATE TABLE IF NOT EXISTS lab_projects(id text PRIMARY KEY,name text NOT NULL,owner_id text NOT NULL REFERENCES users(id),reviewer_b text REFERENCES users(id),adjudicator_id text REFERENCES users(id),data_hash text NOT NULL,queue jsonb NOT NULL,private_key text NOT NULL,public_key text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS lab_cases(project_id text NOT NULL REFERENCES lab_projects(id) ON DELETE CASCADE,id text NOT NULL,data jsonb NOT NULL,PRIMARY KEY(project_id,id))`,
    `CREATE TABLE IF NOT EXISTS lab_reviews(project_id text NOT NULL,case_id text NOT NULL,reviewer_id text NOT NULL REFERENCES users(id),payload jsonb NOT NULL,version integer NOT NULL,submitted_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(project_id,case_id,reviewer_id),FOREIGN KEY(project_id,case_id) REFERENCES lab_cases(project_id,id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS lab_audit(id text PRIMARY KEY,project_id text NOT NULL REFERENCES lab_projects(id),actor_id text NOT NULL REFERENCES users(id),action text NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`,
  ]) await db.query(statement);
  async function project(tx: Queryable, id: string, userId: string, ownerOnly = false, lock = false) {
    const row = (await tx.query<Project>(`SELECT id,name,owner_id,reviewer_b,adjudicator_id,data_hash,queue FROM lab_projects WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
    if (!row || (ownerOnly ? row.owner_id !== userId : ![row.owner_id, row.reviewer_b, row.adjudicator_id].includes(userId))) throw new HttpError(404, 'Không tìm thấy đợt gán nhãn hoặc bạn chưa được phân công.');
    return row;
  }
  const root = '/api/lab/training';
  const audit = (tx: Queryable, id: string, user: string, action: string, payload: object) => tx.query('INSERT INTO lab_audit(id,project_id,actor_id,action,payload) VALUES($1,$2,$3,$4,$5)', [randomUUID(), id, user, action, JSON.stringify(payload)]);
  app.get(root, async request => { const user = await currentUser(db, request); return { projects: (await db.query('SELECT id,name,owner_id AS "ownerId",reviewer_b AS "reviewerB",created_at AS "createdAt" FROM lab_projects WHERE owner_id=$1 OR reviewer_b=$1 OR adjudicator_id=$1 ORDER BY created_at DESC', [user.id])).rows }; });
  app.post(root, { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await currentUser(db, request), body = z.object({ name: z.string().trim().min(1).max(100), kind: z.enum(['pilot', 'hybrid-relation', 'hybrid-candidate','v3-relation','v3-candidate','v3-preference','quality-semantic','semantic-next']).default('pilot') }).strict().parse(request.body);
    if ((await db.query('SELECT id FROM lab_projects WHERE owner_id=$1 LIMIT 10', [user.id])).rows.length >= 10) throw new HttpError(429, 'Tối đa 10 đợt nghiên cứu cho một tài khoản.');
    const corpus = body.kind==='semantic-next'?await buildSemanticNextCorpus(findResearchRoot()):body.kind==='quality-semantic'?await buildQualitySemanticCorpus(findResearchRoot()):body.kind.startsWith('v3-') ? await buildV3Corpus(findResearchRoot(),body.kind.slice(3) as 'relation'|'candidate'|'preference') : body.kind === 'pilot' ? await buildCorpus(findResearchRoot()) : await buildHybridCorpus(findResearchRoot(), body.kind === 'hybrid-candidate' ? 'candidate' : 'relation'), keys = generateKeyPairSync('ed25519'), id = randomUUID();
    await db.transaction(async tx => {
      await tx.query('INSERT INTO lab_projects(id,name,owner_id,data_hash,queue,private_key,public_key) VALUES($1,$2,$3,$4,$5,$6,$7)', [id, body.name, user.id, corpus.dataHash, JSON.stringify(corpus.queue), keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), keys.publicKey.export({ type: 'spki', format: 'pem' })]);
      for (const sample of corpus.cases) await tx.query('INSERT INTO lab_cases(project_id,id,data) VALUES($1,$2,$3)', [id, sample.id, JSON.stringify(sample)]);
      await audit(tx, id, user.id, 'project.created', { dataHash: corpus.dataHash, counts: corpus.counts, queueSize: corpus.queue.length, excluded: corpus.excluded.length });
    });
    return reply.code(201).send({ projectId: id, counts: corpus.counts, queueSize: corpus.queue.length });
  });
  app.post(`${root}/:projectId/reviewers`, async request => {
    const user = await currentUser(db, request), { projectId } = identity.parse(request.params), body = z.object({ email: z.email().max(254), role: z.enum(['second', 'adjudicator']).default('second') }).strict().parse(request.body);
    return db.transaction(async tx => {
      const p = await project(tx, projectId, user.id, true, true);
      const person = (await tx.query<{ id: string; name: string }>('SELECT id,name FROM users WHERE lower(email)=lower($1)', [body.email])).rows[0];
      if (!person) throw new HttpError(404, 'Người đánh giá cần đăng ký tài khoản Converge trước. Không có email mời tự động.');
      if (person.id === p.owner_id || (body.role === 'adjudicator' && person.id === p.reviewer_b) || (body.role === 'second' && person.id === p.adjudicator_id)) throw new HttpError(400, 'Các reviewer phải là những tài khoản khác nhau.');
      const old = body.role === 'second' ? p.reviewer_b : p.adjudicator_id;
      if (old && old !== person.id && (await tx.query('SELECT case_id FROM lab_reviews WHERE project_id=$1 AND reviewer_id=$2 LIMIT 1', [projectId, old])).rows.length) throw new HttpError(409, 'Reviewer đã có tiến độ; không thể thay danh tính và ghi đè đánh giá.');
      await tx.query(body.role === 'second' ? 'UPDATE lab_projects SET reviewer_b=$1 WHERE id=$2' : 'UPDATE lab_projects SET adjudicator_id=$1 WHERE id=$2', [person.id, projectId]);
      await audit(tx, projectId, user.id, 'reviewer.assigned', { reviewerId: person.id, role: body.role });
      return { ok: true, name: person.name };
    });
  });
  app.get(`${root}/:projectId`, async request => {
    const user = await currentUser(db, request), { projectId } = identity.parse(request.params), p = await project(db, projectId, user.id);
    const cases = (await db.query<{ data: TrainingCase }>('SELECT data FROM lab_cases WHERE project_id=$1', [projectId])).rows.map(row => row.data);
    const reviews = (await db.query<ReviewRow & { case_id: string }>('SELECT case_id,reviewer_id,payload,version,submitted_at FROM lab_reviews WHERE project_id=$1', [projectId])).rows;
    return { project: { id: p.id, name: p.name, ownerId: p.owner_id, reviewerB: p.reviewer_b, adjudicatorId: p.adjudicator_id, dataHash: p.data_hash, kind: cases.some(c=>c.assist.v3) ? 'v3-'+(cases[0]?.task??'candidate') : cases.some(c => c.assist.hybrid) ? cases[0]?.task === 'candidate' ? 'hybrid-candidate' : 'hybrid-relation' : 'pilot' }, counts: Object.fromEntries(['A', 'B', 'C'].map(group => [group, cases.filter(c => c.group === group).length])),
      samples: cases.map(sample => ({ id: sample.id, category: sample.category, group: sample.group, priority: sample.priority, reasons: (sample.assist.hybrid||sample.assist.v3) && consensus(p, reviews.filter(r => r.case_id === sample.id)) === 'awaiting' ? ['Đọc độc lập bằng chứng trong ba bản; đề xuất AI đang được ẩn.'] : sample.reasons, selected: p.queue.includes(sample.id), ownSubmitted: reviews.some(r => r.case_id === sample.id && r.reviewer_id === user.id && r.submitted_at), consensus: consensus(p, reviews.filter(r => r.case_id === sample.id)) })).sort((a, b) => b.priority - a.priority),
      stats: { total: cases.length, objectivelyVerified: cases.filter(c => c.group === 'A').length, ownCompleted: reviews.filter(r => r.reviewer_id === user.id && r.submitted_at && p.queue.includes(r.case_id)).length, humanConfirmed: cases.filter(c => ['agreed', 'adjudicated'].includes(consensus(p, reviews.filter(r => r.case_id === c.id)))).length, priorityBatch: p.queue.length, ...Object.fromEntries(['agreed', 'disputed', 'adjudicated'].map(state => [state, cases.filter(c => consensus(p, reviews.filter(r => r.case_id === c.id)) === state).length])) } };
  });
  async function caseView(tx: Queryable, p: Project, id: string, userId: string): Promise<TrainingCaseView> {
    const sample = (await tx.query<{ data: TrainingCase }>('SELECT data FROM lab_cases WHERE project_id=$1 AND id=$2', [p.id, id])).rows[0]?.data;
    if (!sample) throw new HttpError(404, 'Không tìm thấy mẫu.');
    const rows = (await tx.query<ReviewRow>('SELECT reviewer_id,payload,version,submitted_at FROM lab_reviews WHERE project_id=$1 AND case_id=$2', [p.id, id])).rows;
    const state = consensus(p, rows), own = rows.find(row => row.reviewer_id === userId), reveal = sample.group === 'A' || state !== 'awaiting';
    const { assist, ...safe } = sample;
    return { ...safe, reasons: !reveal && (assist.hybrid||assist.v3) ? ['Đề xuất và kết quả phân tích AI được ẩn đến khi cả hai nộp.'] : safe.reasons, assist: reveal ? assist : undefined, ownReview: own ? { payload: own.payload, version: own.version, submitted: Boolean(own.submitted_at) } : null, compared: state === 'awaiting' ? null : rows.filter(row => row.submitted_at).map(row => ({ reviewer: row.reviewer_id, payload: row.payload, submittedAt: new Date(row.submitted_at!).toISOString() })), consensus: state, adjudication: state === 'adjudicated' ? rows.find(row => row.reviewer_id === p.adjudicator_id)!.payload : null };
  }
  app.get(`${root}/:projectId/cases/:caseId`, async request => { const user = await currentUser(db, request), ids = sampleIdentity.parse(request.params); const p = await project(db, ids.projectId, user.id); return caseView(db, p, ids.caseId, user.id); });
  async function saveReview(tx: Queryable, p: Project, caseId: string, userId: string, payload: TrainingReview, expectedVersion: number, submit: boolean, imported = false) {
    const view = await caseView(tx, p, caseId, userId);
    if (view.group === 'A') throw new HttpError(400, 'Mẫu A đã được xác minh khách quan; không cần tạo nhãn human-reviewed.');
    if (userId === p.adjudicator_id && view.consensus !== 'disputed') throw new HttpError(409, 'Chỉ phân xử sau khi hai reviewer nộp xong và có bất đồng.');
    if (view.ownReview?.submitted) throw new HttpError(409, 'Đánh giá đã nộp được giữ bất biến để bảo toàn tính độc lập.');
    if ((view.ownReview?.version ?? 0) !== expectedVersion) throw new HttpError(409, 'Tiến độ vừa thay đổi ở phiên khác. Hãy tải lại mẫu trước khi lưu.');
    if (submit && ((userId !== p.adjudicator_id && !payload.independent) || payload.rationale.trim().length < 8 || (payload.choice === 'custom' && !payload.mergedText.trim()))) throw new HttpError(400, 'Hãy ghi lý do, nội dung tự nhập nếu có và xác nhận đã đọc độc lập.');
    if (submit && [...payload.sourceIntents, ...payload.targetIntents].includes('CORRECT_FACT') && !payload.factSources?.length) throw new HttpError(400, 'CORRECT_FACT cần nguồn xác nhận dữ kiện; thay số tự nó chưa chứng minh sửa sự thật.');
    if (submit && !payload.preserve.length) throw new HttpError(400, 'Hãy trích ít nhất một đoạn bằng chứng từ ba bản vào phần thông tin cần bảo toàn.');
    if (submit && payload.reject.includes(payload.choice)) throw new HttpError(400, 'Phương án được chọn không thể đồng thời bị đánh dấu sai.');
    if (view.task === 'candidate' && submit) {
      const expected = view.reviewCandidates?.map(candidate => candidate.id) ?? [], verdicts = payload.candidateVerdicts ?? [];
      if (verdicts.length !== expected.length || new Set(verdicts.map(v => v.id)).size !== expected.length || verdicts.some(v => !expected.includes(v.id) || v.rationale.trim().length < 8)) throw new HttpError(400, 'Mỗi candidate cần một đánh giá đúng/sai/chưa rõ và lý do riêng; không được thêm/bớt candidate.');
    }
    if(view.task==='preference'&&submit){const expected=view.reviewPairs??[],given=payload.preferences??[];if(given.length!==expected.length||new Set(given.map(p=>JSON.stringify([p.left,p.right]))).size!==expected.length||given.some(p=>!expected.some(e=>e.left===p.left&&e.right===p.right)||p.rationale.trim().length<8))throw new HttpError(400,'Mỗi cặp cần chọn ưu tiên, tương đương hoặc chưa rõ và ghi lý do; không ép chọn một phương án thắng.');}
    if (userId === p.adjudicator_id) payload = { ...payload, independent: false };
    if (payload.preserve.some(value => !Object.values(view.input).some(text => text.includes(value)))) throw new HttpError(400, 'Thông tin cần bảo toàn phải là trích đoạn nguyên văn từ ba bản.');
    await tx.query(`INSERT INTO lab_reviews(project_id,case_id,reviewer_id,payload,version,submitted_at) VALUES($1,$2,$3,$4,$5,${submit ? 'now()' : 'NULL'}) ON CONFLICT(project_id,case_id,reviewer_id) DO UPDATE SET payload=EXCLUDED.payload,version=EXCLUDED.version,submitted_at=EXCLUDED.submitted_at,updated_at=now()`, [p.id, caseId, userId, JSON.stringify(payload), expectedVersion + 1]);
    await audit(tx, p.id, userId, submit ? 'review.submitted' : imported ? 'review.imported-as-draft' : 'review.draft', { caseId, version: expectedVersion + 1 });
    return { ok: true, version: expectedVersion + 1, submitted: submit };
  }
  app.put(`${root}/:projectId/cases/:caseId/review`, async request => {
    const user = await currentUser(db, request), ids = sampleIdentity.parse(request.params), body = z.object({ payload: reviewSchema, expectedVersion: z.number().int().nonnegative(), submit: z.boolean() }).strict().parse(request.body);
    return db.transaction(async tx => { const p = await project(tx, ids.projectId, user.id, false, true); return saveReview(tx, p, ids.caseId, user.id, body.payload, body.expectedVersion, body.submit); });
  });
  app.get(`${root}/:projectId/export`, async request => {
    const user = await currentUser(db, request), { projectId } = identity.parse(request.params), p = await project(db, projectId, user.id);
    const samples = (await db.query<{ id: string }>('SELECT id FROM lab_cases WHERE project_id=$1 ORDER BY id', [projectId])).rows;
    const records = []; for (const sample of samples) { const view = await caseView(db, p, sample.id, user.id); records.push({ id: view.id, inputHash: view.inputHash, review: view.ownReview, input: view.input }); }
    return { version: 1, kind: 'reviewer-progress', projectId, reviewerId: user.id, dataHash: p.data_hash, records };
  });
  app.post(`${root}/:projectId/import`, { bodyLimit: 5_000_000 }, async request => {
    const user = await currentUser(db, request), { projectId } = identity.parse(request.params);
    const body = z.object({ version: z.literal(1), kind: z.literal('reviewer-progress'), projectId: z.string(), reviewerId: z.string(), dataHash: z.string(), records: z.array(z.object({ id: z.string().max(140), inputHash: z.string().length(64), review: z.object({ payload: reviewSchema }).passthrough().nullable(), input: z.unknown().optional() })).max(500) }).strict().parse(request.body);
    return db.transaction(async tx => { const p = await project(tx, projectId, user.id, false, true);
      if (body.reviewerId !== user.id) throw new HttpError(400, 'Chỉ nhập tiến độ của chính tài khoản đang đăng nhập; không sao chép bài của reviewer khác.');
      if (body.projectId !== projectId || body.dataHash !== p.data_hash || new Set(body.records.map(r => r.id)).size !== body.records.length) throw new HttpError(400, 'Tệp không khớp đợt gán nhãn hoặc có mẫu trùng.');
      let imported = 0;
      for (const record of body.records) if (record.review) { const view = await caseView(tx, p, record.id, user.id); if (record.inputHash !== view.inputHash) throw new HttpError(400, 'Nội dung mẫu đã bị thay trong tệp.'); if (view.ownReview?.submitted) continue; await saveReview(tx, p, record.id, user.id, { ...record.review.payload, independent: false }, view.ownReview?.version ?? 0, false, true); imported++; }
      return { imported, status: 'draft-only', note: 'Không nhập danh tính reviewer khác hoặc tự xác nhận human-reviewed.' };
    });
  });
  app.get(`${root}/:projectId/training-export`, async request => {
    const user = await currentUser(db, request), { projectId } = identity.parse(request.params), p = await project(db, projectId, user.id, true);
    const records = [], protect = await loadFrozenGuard(findResearchRoot());
    const samples = (await db.query<{ data: TrainingCase }>('SELECT data FROM lab_cases WHERE project_id=$1 ORDER BY id', [projectId])).rows.map(row => row.data);
    for (const sample of samples) {
      if (protect(sample.input, sample.id, sample.family)) throw new HttpError(409, 'Phát hiện mẫu thuộc tập đánh giá đã khóa; dừng xuất.');
      if (!sample.contentUse?.permitted) throw new HttpError(409, 'Mẫu chưa có căn cứ sử dụng nội dung cho nghiên cứu/huấn luyện.');
      const view = await caseView(db, p, sample.id, user.id), atomic = objectiveVerification(sample.input), fused = sample.assist.hybrid||sample.assist.v3 ? analyzeHybrid(sample.input).fusion : null;
      const proof = atomic.status === 'rule-verified' ? atomic : fused?.status === 'objective-confirmed' ? { status: 'rule-verified', relation: fused.relation, scope: fused.scope, verifierVersion: 'scoped-evidence-fusion-v1' } : atomic;
      if (proof.status === 'rule-verified' && (!sample.task||sample.task==='relation')) records.push({ id: sample.id, family: sample.family, split: sample.split, task: sample.task ?? 'relation', input: sample.input, inputHash: sample.inputHash, contentUse: sample.contentUse, relation: proof.relation, origin: 'rule-verified', proof, reviewers: [], intentLabelsVerified: false });
      else if (view.consensus === 'agreed' || view.consensus === 'adjudicated') {
        const label = view.consensus === 'adjudicated' ? view.adjudication! : view.compared!.find(r => r.reviewer === p.owner_id)!.payload;
        const reviewers = await Promise.all(view.compared!.map(async r => ({ id: r.reviewer, name: (await db.query<{ name: string }>('SELECT name FROM users WHERE id=$1', [r.reviewer])).rows[0]!.name, submittedAt: r.submittedAt, review: r.payload })));
        const evidence = label.preserve.flatMap(quote => Object.entries(sample.input).flatMap(([region, text]) => text.includes(quote) ? [{ region, start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, quote }] : []));
        records.push({ id: sample.id, family: sample.family, split: sample.split, task: sample.task ?? 'relation', input: sample.input, inputHash: sample.inputHash, contentUse: sample.contentUse, evidence, relation: label.relation, origin: 'human-reviewed', label, reviewers, consensus: view.consensus, intentLabelsVerified: !sample.task||sample.task==='relation',profiles:sample.assist.v3?.profiles,preferencePairs:sample.assist.v3?.preferences });
      }
    }
    const keys = (await db.query<{ private_key: string; public_key: string }>('SELECT private_key,public_key FROM lab_projects WHERE id=$1', [projectId])).rows[0]!;
    const hybrid = samples.some(sample => Boolean(sample.assist.hybrid));
    const v3=samples.some(sample=>Boolean(sample.assist.v3));
    const payload = { version: v3?3:hybrid ? 2 : 1, projectId, ownerId:p.owner_id,datasetVersion: v3?'candidate-quality-v3':hybrid ? 'hybrid-confirmed-v1' : 'lab-confirmed-v1', originalDataHash: p.data_hash, exportedAt: new Date().toISOString(), records };
    return { payload, signature: sign(null, Buffer.from(JSON.stringify(payload)), keys.private_key).toString('base64'), publicKey: keys.public_key, note: 'Chữ ký xác nhận quy trình server; không chứng minh chân lý mọi nhãn. CLI cần khóa công khai tin cậy riêng.' };
  });
  app.get(`${root}/:projectId/public-key`, async request => { const user = await currentUser(db, request), { projectId } = identity.parse(request.params); await project(db, projectId, user.id, true); return { publicKey: (await db.query<{ public_key: string }>('SELECT public_key FROM lab_projects WHERE id=$1', [projectId])).rows[0]!.public_key }; });
  app.post(`${root}/:projectId/next-batch`, async request => {
    const user = await currentUser(db, request), { projectId } = identity.parse(request.params);
    return db.transaction(async tx => {
      const p = await project(tx, projectId, user.id, true, true), samples = (await tx.query<{ data: TrainingCase }>('SELECT data FROM lab_cases WHERE project_id=$1', [projectId])).rows.map(row => row.data);
      const reviews = (await tx.query<ReviewRow & { case_id: string }>('SELECT case_id,reviewer_id,payload,version,submitted_at FROM lab_reviews WHERE project_id=$1', [projectId])).rows;
      const queue: string[] = [], families = new Set<string>(), candidate = await loadLabCandidate(findResearchRoot()), observe = samples.some(s => s.assist.hybrid) ? await observationReader(findResearchRoot()) : null;
      const ranked = samples.map(sample => { const top = candidate?.predict(sample.input); return { sample, score: sample.assist.hybrid && observe ? analyzeHybrid(sample.input, observe(sample.input)).activeLearning.priority + (sample.task === 'candidate' ? 20 : 0) : sample.priority + (top && top.label !== sample.assist.modelLabel ? 15 : 0) + (top && top.score < 0.5 ? 10 : 0) }; }).sort((a, b) => b.score - a.score || a.sample.id.localeCompare(b.sample.id));
      for (const { sample } of ranked) if (sample.group !== 'A' && consensus(p, reviews.filter(r => r.case_id === sample.id)) === 'awaiting' && !families.has(sample.family) && queue.length < 24) { queue.push(sample.id); families.add(sample.family); }
      await tx.query('UPDATE lab_projects SET queue=$1 WHERE id=$2', [JSON.stringify(queue), projectId]); await audit(tx, projectId, user.id, 'queue.refreshed', { size: queue.length, candidate: candidate?.version ?? null });
      return { queue, note: 'Giữ mẫu còn chờ hai reviewer, loại mẫu đã thống nhất hoặc đang chờ người thứ ba phân xử.' };
    });
  });
}
