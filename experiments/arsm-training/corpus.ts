import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { contentToText, type TrainingCase, type TrainingInput, type TrainingRelation } from '@converge/shared';
import { objectiveVerification, inputHash } from '../../apps/server/src/lab/objective.js';
import { researchAnalysis, researchVerification } from '../../apps/server/src/lab/semantic-research.js';
import { intentHypotheses } from '../../apps/server/src/merge/semantic.js';
import { features, predict } from '../arsm-v2/learning.js';
import { loadLabCandidate } from './candidate.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const normalized = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
const pair = (input: TrainingInput) => [normalized(input.source), normalized(input.target)].sort().join('\n');
function grams(text: string) { const words = normalized(text).match(/[\p{L}\p{N}]+/gu) ?? []; return new Set(words.slice(0, -2).map((_, i) => words.slice(i, i + 3).join(' '))); }
export async function loadFrozenGuard(repo: string) {
  const v1 = (await readFile(resolve(repo, 'experiments/arsm/datasets/cmb-v1.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const v2 = (await readFile(resolve(repo, 'experiments/arsm-v2/datasets/cmb-v2.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const rows = [...v1.filter(row => row.split === 'holdout').map(row => ({ id: row.id, family: row.documentFamily, input: { base: contentToText(row.base), source: contentToText(row.source), target: contentToText(row.target) } })),
    ...v2.filter(row => !['train', 'development'].includes(row.split)).map(row => ({ id: row.id, family: row.documentFamily, input: { base: row.base, source: row.source, target: row.target } }))];
  const ids = new Set(rows.map(row => row.id)), families = new Set(rows.map(row => row.family)), pairs = new Set(rows.map(row => pair(row.input))), fingerprints = rows.map(row => grams(pair(row.input)));
  return (input: TrainingInput, id = '', family = '') => {
    if (ids.has(id) || families.has(family) || pairs.has(pair(input))) return 'Mẫu hoặc họ tài liệu thuộc tập đánh giá đã khóa.';
    const tokens = grams(pair(input));
    if (tokens.size > 8 && fingerprints.some(other => [...tokens].filter(token => other.has(token)).length / Math.max(1, new Set([...tokens, ...other]).size) >= 0.85)) return 'Nội dung gần trùng tập đánh giá đã khóa.';
    return null;
  };
}

const authored: [string, string, string, string, TrainingRelation][] = [
  ['Khóa luận: phạm vi dữ liệu', 'Báo cáo chỉ phân tích phiếu đã đồng ý.', 'Báo cáo chỉ phân tích phiếu đã đồng ý và ẩn danh người trả lời.', 'Báo cáo phân tích tất cả phiếu đã thu, kể cả phiếu chưa đồng ý.', 'CONTRADICTORY'],
  ['Tiểu luận: lập luận và bằng chứng', 'Nhóm ghi nhận thói quen đọc sách.', 'Từ ba cuộc phỏng vấn, nhóm dự đoán sinh viên thích sách giấy.', 'Ba cuộc phỏng vấn chứng minh mọi sinh viên đều thích sách giấy.', 'AMBIGUOUS'],
  ['Báo cáo: đơn vị thống kê', 'Nhóm khảo sát mức tiêu thụ.', 'Mức tiêu thụ trung bình là 4 lít mỗi người mỗi ngày.', 'Mức tiêu thụ trung bình là 4 lít mỗi hộ mỗi ngày.', 'CONTRADICTORY'],
  ['Khóa luận: ý nghĩa phần trăm', 'Tỷ lệ hoàn thành ban đầu là 40%.', 'Tỷ lệ hoàn thành tăng 20%.', 'Tỷ lệ hoàn thành tăng lên 20%.', 'AMBIGUOUS'],
  ['Báo cáo: thay đổi cỡ mẫu', 'Mẫu ban đầu gồm 120 phiếu.', 'Sau khi loại phiếu thiếu dữ liệu, còn 96 phiếu phân tích.', 'Kết luận dựa trên toàn bộ 120 phiếu phân tích.', 'CONTRADICTORY'],
  ['Tiểu luận: ngoại lệ', 'Thư viện phục vụ người đọc.', 'Người đọc được mượn sách, trừ tài liệu quý.', 'Tài liệu quý được mượn như sách thông thường.', 'CONTRADICTORY'],
  ['Khóa luận: phương pháp', 'Nhóm thu ý kiến bằng bảng hỏi.', 'Nhóm bổ sung phỏng vấn để giải thích kết quả bảng hỏi.', 'Nhóm phân tích bảng hỏi theo nhóm tuổi.', 'COMPLEMENTARY'],
  ['Báo cáo: phủ định trong trích dẫn', 'Nhóm ghi nhận quan điểm người tham gia.', 'Một người nói “không cần xác minh email”; đây không phải yêu cầu của hệ thống.', 'Yêu cầu hệ thống vẫn bắt buộc xác minh email.', 'INDEPENDENT'],
  ['Tiểu luận: thay đổi quan điểm', 'Nhóm thảo luận học trực tuyến.', 'Học trực tuyến thuận lợi khi có thiết bị và mạng ổn định.', 'Học trực tuyến bất lợi khi không có thiết bị và mạng ổn định.', 'PARTIALLY_COMPATIBLE'],
  ['Khóa luận: tham chiếu đổi tên', 'Chức năng XT-8 tên “Lưu hồ sơ”.', 'Chức năng XT-8 đổi tên thành “Lưu bản nháp hồ sơ”.', 'Kịch bản kiểm thử XT-8 vẫn dùng tên “Lưu hồ sơ”.', 'AMBIGUOUS'],
  ['Báo cáo: số liệu nhiều chương', 'Chương phương pháp ghi nhận 80 người.', 'Chương phương pháp ghi 70 người hoàn thành khảo sát.', 'Chương kết quả tính tỷ lệ trên 80 người hoàn thành khảo sát.', 'CONTRADICTORY'],
  ['Tiểu luận: quan hệ nhân quả', 'Hai chỉ số có quan hệ thống kê.', 'Hai chỉ số tương quan trong tập dữ liệu khảo sát.', 'Sự tương quan chứng minh chỉ số thứ nhất gây ra chỉ số thứ hai.', 'AMBIGUOUS'],
  ['Khóa luận: giữ dữ liệu gốc', 'Dữ liệu gốc được lưu phục vụ đối chiếu.', 'Dữ liệu gốc được giữ đến khi nghiệm thu nghiên cứu.', 'Dữ liệu gốc bị xóa ngay sau khi tổng hợp.', 'CONTRADICTORY'],
  ['Báo cáo: điều kiện thời gian', 'Nhóm lưu bản tổng hợp.', 'Nếu nghiệm thu hoàn tất, nhóm công bố bản tổng hợp.', 'Nếu nghiệm thu chưa hoàn tất, nhóm giữ bản tổng hợp nội bộ.', 'PARTIALLY_COMPATIBLE'],
  ['Tiểu luận: hai cách viết', 'Nhóm đối chiếu ý kiến độc lập.', 'Hai người đọc ý kiến rồi đối chiếu kết quả.', 'Ý kiến được hai người đọc riêng trước khi so sánh kết quả.', 'EQUIVALENT'],
  ['Khóa luận: rút gọn', 'Nhóm mã hóa, loại thông tin nhận diện và lưu bản đã ẩn danh.', 'Nhóm bảo vệ thông tin người tham gia.', 'Nhóm mã hóa, loại thông tin nhận diện và lưu bản đã ẩn danh trong kho hạn chế.', 'PARTIALLY_COMPATIBLE'],
  ['Báo cáo: xóa và bổ sung', 'Nhóm lưu bảng theo dõi ngoại lệ.', '', 'Nhóm lưu bảng theo dõi ngoại lệ kèm biên bản xử lý.', 'AMBIGUOUS'],
  ['Tiểu luận: tên đối tượng', 'Hội đồng A đánh giá kế hoạch.', 'Hội đồng A đánh giá kế hoạch chuyên môn.', 'Hội đồng B đánh giá ngân sách thực hiện.', 'INDEPENDENT'],
  ['Khóa luận: đối chứng và thực nghiệm', 'Thí nghiệm có hai nhóm riêng biệt.', 'Nhóm đối chứng có 24 người và không nhận can thiệp.', 'Nhóm thực nghiệm có 30 người và nhận can thiệp.', 'INDEPENDENT'],
  ['Báo cáo: nhiều phương án đúng', 'Báo cáo có phần phương pháp và kết quả.', 'Báo cáo bổ sung hạn chế của phương pháp.', 'Báo cáo bổ sung hướng nghiên cứu tiếp theo.', 'COMPLEMENTARY'],
];

export async function buildCorpus(repo: string) {
  const protectedSample = await loadFrozenGuard(repo);
  const candidate = await loadLabCandidate(repo);
  const registry = JSON.parse(await readFile(resolve(repo, 'experiments/arsm-v2/models/registry.json'), 'utf8'));
  const model = JSON.parse(await readFile(resolve(repo, `experiments/arsm-v2/models/${registry.experimentalHash}.json`), 'utf8'));
  if (digest(JSON.stringify(model)) !== registry.experimentalHash) throw new Error('Model artifact integrity failed');
  let nliReport: { model: { model: string; revision: string }; cases: { id: string; inputHash: string; label: string; scores: Record<string, number> }[] } | null = null;
  try { nliReport = JSON.parse(await readFile(resolve(repo, 'experiments/arsm-training/reports/nli-probe.json'), 'utf8')); } catch { /* Optional local research model; rules and annotation work without it. */ }
  const legacy = (await readFile(resolve(repo, 'experiments/arsm-v2/datasets/cmb-v2.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(row => ['train', 'development'].includes(row.split));
  const seeds: { input: TrainingInput; family: string; id: string; category: string; design: TrainingRelation; origin: TrainingCase['sourceOrigin'] }[] = [...legacy.map(row => ({ input: { base: row.base, source: row.source, target: row.target }, family: row.documentFamily, id: row.id, category: row.category, design: row.relation as TrainingRelation, origin: 'ai-assisted' as const })),
    ...authored.map(([category, base, source, target, design], i) => ({ input: { base, source, target }, family: `LAB-ESSAY-${i}`, id: `LAB-ESSAY-${i}`, category, design, origin: 'ai-assisted' as const }))];
  for (let i = 0; i < 36; i++) {
    const subject = ['Mã xác nhận', 'Phiên dùng thử', 'Lượt xử lý'][i % 3]!, code = `LAB-${String(i).padStart(3, '0')}`, minutes = 3 + i;
    seeds.push({ input: { base: `${subject} ${code} có hiệu lực trong 1 phút.`, source: `${subject} ${code} có hiệu lực trong ${minutes} phút.`, target: `${subject} ${code} có hiệu lực trong ${minutes * 60 + (i % 2 ? 1 : 0)} giây.` }, family: `LAB-ATOMIC-${i}`, id: `LAB-ATOMIC-${i}`, category: 'Khẳng định thời hạn cùng đối tượng', design: i % 2 ? 'CONTRADICTORY' : 'EQUIVALENT', origin: 'synthetic-controlled' });
  }
  const cases: TrainingCase[] = [], excluded: { id: string; reason: string }[] = [], seen = new Set<string>();
  for (const seed of seeds) {
    const blocked = protectedSample(seed.input, seed.id, seed.family);
    if (blocked) { excluded.push({ id: seed.id, reason: blocked }); continue; }
    const pairHash = digest(JSON.stringify([normalized(seed.input.base), pair(seed.input)])); if (seen.has(pairHash)) continue; seen.add(pairHash);
    const verification = objectiveVerification(seed.input), analysis = researchAnalysis(seed.input), ranked = predict(model.semantic, features(seed.input, model.vocabulary));
    const nli = nliReport?.cases.find(row => row.id === seed.id && row.inputHash === inputHash(seed.input));
    const top = ranked[0], candidateTop = candidate?.predict(seed.input), disagreement = Boolean(top && top.label !== analysis.relation) || analysis.relation !== seed.design || Boolean(candidateTop && candidateTop.label !== seed.design) || Boolean(nli && (nli.label === 'contradiction') !== (analysis.relation === 'CONTRADICTORY'));
    const critical = /xóa|không|chỉ|định nghĩa|chương|trích|cỡ mẫu|quyền|điều kiện|ý kiến|nhân quả|ngoại lệ/iu.test(seed.input.source + seed.input.target) || analysis.findings.length > 0 || ['AMBIGUOUS', 'CONTRADICTORY', 'PARTIALLY_COMPATIBLE', 'UNKNOWN'].includes(seed.design);
    const group: TrainingCase['group'] = verification.status === 'rule-verified' ? 'A' : critical ? 'C' : 'B';
    const reasons = group === 'A' ? ['Kết luận hẹp đã được bộ kiểm tra độc lập xác minh.'] : [...(group === 'C' ? ['Ngữ nghĩa cần người thật xác nhận.'] : []), ...(disagreement ? ['Mô hình và bộ quy tắc/nhãn đề xuất bất đồng.'] : []), ...(analysis.findings.length ? ['Có dấu hiệu mâu thuẫn hoặc thiếu căn cứ.'] : []), ...(!top || top.score < 0.5 ? ['Điểm dự đoán thấp; chưa phải xác suất đã hiệu chỉnh.'] : [])];
    const sourceIntent = intentHypotheses(seed.input.base, seed.input.source).labels, targetIntent = intentHypotheses(seed.input.base, seed.input.target).labels;
    const candidateValues = [{ id: 'source', text: seed.input.source }, { id: 'target', text: seed.input.target }, { id: 'both', text: seed.input.source + '\n' + seed.input.target }];
    const authoredCandidate: Record<string, string> = { 'LAB-ESSAY-6': 'Nhóm phân tích bảng hỏi theo nhóm tuổi và bổ sung phỏng vấn để giải thích kết quả bảng hỏi.', 'LAB-ESSAY-14': 'Hai người đọc ý kiến riêng, sau đó đối chiếu kết quả.', 'LAB-ESSAY-19': 'Báo cáo bổ sung hạn chế của phương pháp và hướng nghiên cứu tiếp theo.' };
    if (authoredCandidate[seed.id]) candidateValues.push({ id: 'custom', text: authoredCandidate[seed.id]! });
    const familyNumber = parseInt(digest(seed.family).slice(0, 8), 16) % 10;
    cases.push({ id: seed.id, family: seed.family, sourceOrigin: seed.origin, input: seed.input, inputHash: inputHash(seed.input), category: seed.category, group,
      priority: (group === 'C' ? 50 : group === 'B' ? 20 : 0) + (disagreement ? 20 : 0) + (analysis.findings.length ? 15 : 0) + (top && top.score < 0.5 ? 10 : 0), reasons,
      split: familyNumber < 6 ? 'train' : familyNumber < 8 ? 'development' : 'validation', verification,
      contentUse: { permitted: true, scope: 'converge-research-training', basis: 'Synthetic examples authored/generated for this Converge research; no user documents or third-party text imported.' },
      assist: { proposedRelation: seed.design, relation: verification.relation ?? seed.design, sourceIntents: sourceIntent, targetIntents: targetIntent, rationale: verification.scope ? `Đã kiểm tra ${verification.scope}; không suy ra ý định tác giả hoặc tự chọn dữ kiện đúng.` : [analysis.findings.map(f => f.reason).join(' '), disagreement ? 'Các tín hiệu mô hình/quy tắc bất đồng.' : '', 'Nhãn AI soạn là giả thuyết; kiểm tra phạm vi, dữ kiện và bằng chứng trước khi xác nhận.'].filter(Boolean).join(' '), preserve: analysis.facts.map(fact => fact.excerpt).filter((v, i, all) => all.indexOf(v) === i),
        candidates: candidateValues.map(candidate => ({ ...candidate, verification: researchVerification(seed.input, candidate.text).status })), modelLabel: top?.label ?? 'UNKNOWN', modelScore: top?.score ?? null, modelVersion: registry.experimentalHash, disagreement,
        candidate: candidateTop && candidate ? { label: candidateTop.label, rawScore: candidateTop.score, modelVersion: candidate.version } : undefined,
        nli: nli && nliReport ? { label: nli.label, rawScores: nli.scores, modelVersion: `${nliReport.model.model}@${nliReport.model.revision}` } : undefined } });
  }
  cases.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const queue: string[] = [], families = new Set<string>();
  for (const sample of cases.filter(c => c.group !== 'A')) if (!families.has(sample.family) && queue.length < 24) { queue.push(sample.id); families.add(sample.family); }
  return { version: 'lab-corpus-v1', cases, queue, excluded, dataHash: digest(JSON.stringify(cases)), humanReviewed: 0, counts: Object.fromEntries(['A', 'B', 'C'].map(group => [group, cases.filter(c => c.group === group).length])), policy: 'Frozen v1/v2 evaluation inputs, families and near duplicates excluded. Named synthetic families are correlated; no human labels fabricated.' };
}
