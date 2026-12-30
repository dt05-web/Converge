import type { TrainingInput, TrainingRelation, EvidenceItem, NeuralObservation, HybridResult, HybridCandidate, HybridFinding, SemanticFact } from '@converge/shared';
import { inputHash } from '../objective.js';
import { analysisInputs, binding, compareFacts, extractDocument, factGraph, factIdentity, normalizeIdentity, FACT_VERSION } from './facts.js';
import { compareRegions, intentHypotheses } from '../../merge/semantic.js';

export const FUSION_VERSION = 'scoped-evidence-fusion-v3';
export type HybridOptions = { withoutNli?: boolean; nliMethod?: NeuralObservation['source']; withoutSymbolic?: boolean; withoutGraph?: boolean; withoutFusion?: boolean };
function operation(base: string, changed: string, side: 'source' | 'target') {
  if (base === changed) return null;
  let start = 0, suffix = 0;
  while (start < Math.min(base.length, changed.length) && base[start] === changed[start]) start++;
  while (suffix < Math.min(base.length, changed.length) - start && base[base.length - 1 - suffix] === changed[changed.length - 1 - suffix]) suffix++;
  return { side, kind: !base ? 'ADD' : !changed ? 'DELETE' : 'REPLACE', before: base.slice(start, base.length - suffix), after: changed.slice(start, changed.length - suffix), baseRegion: start, end: base.length - suffix };
}
const findingSignature = (finding: HybridFinding, facts: SemanticFact[]) => JSON.stringify([finding.validator, finding.factIds.map(id => facts.find(f => f.id === id)).filter(Boolean).map(f => factIdentity(f!)).sort(), finding.factIds.length ? null : finding.evidence.map(e => normalizeIdentity(e.quote)).sort()]);
const lostScope = (base: SemanticFact[], current: SemanticFact[]) => base.some(f => f.provenance.assertion && (f.time || f.scope || f.condition || f.evidence.chapter) && !current.some(g => g.provenance.assertion && binding(f) === binding(g)));
export function verifyHybridCandidate(input: TrainingInput, text: string, options: HybridOptions = {}) {
  const source = extractDocument(input.source, 'source'), target = extractDocument(input.target, 'target'), base = extractDocument(input.base, 'base'), candidate = extractDocument(text, 'candidate');
  const known = [...base.facts, ...source.facts, ...target.facts].filter(f => f.provenance.assertion), expected = [...new Map([...source.facts, ...target.facts].filter(f => f.provenance.assertion).map(f => [factIdentity(f), f])).values()];
  const graph = options.withoutGraph || options.withoutSymbolic ? { facts: candidate.facts, edges: [], findings: [] as HybridFinding[] } : factGraph([candidate], 'introduced-by-candidate');
  const baseGraph = factGraph([base]), branches = [factGraph([source]), factGraph([target])];
  const preexisting = new Set(baseGraph.findings.map(f => findingSignature(f, baseGraph.facts))), inherited = new Set(branches.flatMap(g => g.findings.map(f => findingSignature(f, g.facts))));
  const findings = graph.findings.map(f => ({ ...f, origin: preexisting.has(findingSignature(f, graph.facts)) ? 'preexisting' as const : inherited.has(findingSignature(f, graph.facts)) ? 'inherited-branch' as const : 'introduced-by-candidate' as const }));
  const newFacts = candidate.facts.filter(f => !known.some(old => factIdentity(f) === factIdentity(old)));
  const withoutUnit = (fact: SemanticFact) => { const key = JSON.parse(binding(fact)); key[3] = null; return JSON.stringify(key); };
  for (const fact of candidate.invalidDurations) {
    if (options.withoutSymbolic || !fact.provenance.assertion) continue;
    const matched = known.find(old => old.unit === 'giây' && withoutUnit(old) === withoutUnit(fact));
    if (matched) findings.push({ id: `duration-unit:${fact.id}`, validator: 'numeric-unit-provenance', status: 'FAIL', certainty: 'objective', reason: 'Đơn vị của thời lượng không cùng thứ nguyên với thời lượng trong dữ kiện gốc đã đối chiếu.', factIds: [fact.id, matched.id], evidence: [fact.evidence, matched.evidence], origin: 'introduced-by-candidate' });
  }
  for (const fact of newFacts) if (!options.withoutSymbolic && known.some(old => withoutUnit(old) === withoutUnit(fact)) && fact.provenance.assertion) findings.push({ id: `new:${fact.id}`, validator: fact.value !== null ? 'numeric-unit-provenance' : 'polarity-provenance', status: 'FAIL', certainty: 'objective', reason: 'Candidate tạo giá trị/đơn vị/phủ định không có trong khẳng định cùng đối tượng và phạm vi ở đầu vào.', factIds: [fact.id], evidence: [fact.evidence], origin: 'introduced-by-candidate' });
  const retained = expected.filter(f => candidate.facts.some(current => current.provenance.assertion && factIdentity(current) === factIdentity(f)));
  const removed = expected.filter(f => !retained.includes(f));
  const exactRequired = [...new Set([input.source, input.target].filter(Boolean))];
  const contextLost = lostScope(base.facts, candidate.facts);
  const informationComplete = !contextLost && exactRequired.every(value => text.includes(value));
  if (contextLost) findings.push({ id: 'base-scope-unresolved', validator: 'context-preservation', status: 'UNKNOWN', certainty: 'heuristic', reason: 'Điều kiện hoặc phạm vi từ bản gốc chưa được bảo toàn; cần xác nhận ý định thay đổi.', factIds: [], evidence: base.facts.filter(f => f.provenance.assertion && (f.time || f.scope || f.condition || f.evidence.chapter)).map(f => f.evidence), origin: 'introduced-by-candidate' });
  if (!text.trim() && exactRequired.length) findings.push({ id: 'empty-result', validator: 'content-omission', status: 'FAIL', certainty: 'objective', reason: 'Candidate rỗng làm mất toàn bộ nội dung còn có trong nhánh; không có quyết định xóa được xác nhận.', factIds: [], evidence: [...source.facts, ...target.facts].map(f => f.evidence), origin: 'introduced-by-candidate' });
  const definitions = new Set(candidate.facts.filter(f => f.predicate === 'definition').map(f => f.subject));
  const knownDefinitions = new Set(known.filter(f => f.predicate === 'definition').map(f => f.subject));
  for (const reference of candidate.facts.filter(f => f.predicate === 'reference')) if (knownDefinitions.has(reference.subject) && !definitions.has(reference.subject)) findings.push({ id: `dangling:${reference.id}`, validator: 'reference-target-omission', status: 'FAIL', certainty: 'objective', reason: 'Candidate giữ tham chiếu nhưng bỏ định nghĩa đã có trong ngữ cảnh đầu vào.', factIds: [reference.id], evidence: [reference.evidence], origin: 'introduced-by-candidate' });
  const unresolved = [...(removed.length ? ['Có dữ kiện nhánh bị bỏ; cần xác nhận cập nhật/xóa có chủ đích.'] : []), ...(newFacts.length ? ['Có dữ kiện/cách biểu diễn mới chưa được đối chiếu đầy đủ.'] : []), ...(!candidate.complete ? candidate.limitations : []), ...(!informationComplete ? ['Chưa chứng minh bảo toàn toàn bộ thông tin và ý định.'] : []), 'Không có nhãn intent đã nghiệm thu hoặc đánh giá người thật cho candidate này.'];
  // No heuristic or neural approval can make this an automatically applicable candidate.
  const atomicProof = !options.withoutSymbolic && !contextLost && source.complete && target.complete && candidate.complete && source.facts.length === 1 && target.facts.length === 1 && candidate.facts.length === 1 && compareFacts(source.facts[0]!, target.facts[0]!).relation === 'EQUIVALENT' && compareFacts(source.facts[0]!, candidate.facts[0]!).relation === 'EQUIVALENT';
  const status = findings.some(f => f.status === 'FAIL') ? 'FAIL' as const : atomicProof ? 'PASS' as const : 'UNKNOWN' as const;
  return { preservedFacts: retained.map(f => f.id), removedFacts: removed.map(f => f.id), newFacts: newFacts.map(f => f.id), verification: { status, findings, unresolved, informationPreservation: { retained: retained.length, expected: expected.length, status: informationComplete || atomicProof ? 'PASS' as const : 'UNKNOWN' as const } } };
}
export function analyzeHybrid(input: TrainingInput, observations: NeuralObservation[] = [], options: HybridOptions = {}): HybridResult {
  const hash = inputHash(input), { documents, copies } = analysisInputs(input), [base, source, target] = documents;
  const evidence: EvidenceItem[] = [], add = (item: Omit<EvidenceItem, 'id' | 'calibrated' | 'provenance'> & { modelVersion?: string | null; source?: string }) => { const { modelVersion, source: from, ...rest } = item; evidence.push({ ...rest, id: `e${evidence.length}`, calibrated: false, provenance: { source: from ?? 'Converge local research', modelVersion: modelVersion ?? null, inputHash: hash } }); };
  const operations = (['source', 'target'] as const).flatMap(side => { const edit = operation(input.base, input[side], side); return edit ? [edit] : []; });
  add({ type: 'structural-diff', content: 'So sánh prefix/suffix chính xác, không suy ra mapping node CRDT hoặc ý định.', regions: documents.flatMap(d => d.regions.map(r => r.id)), scope: 'operations', method: 'bounded-contiguous-text-edit-v1', certainty: 'objective', details: operations, limitations: ['Khoảng sửa rộng có thể chứa nhiều thao tác; chưa chứng minh độc lập ngữ nghĩa.'] });
  add({ type: 'edit-operations', content: 'Thao tác thêm/xóa/thay thế có vị trí trong bản gốc.', regions: operations.map(op => op.side), scope: 'operations', method: 'exact-common-prefix-suffix', certainty: 'objective', details: operations, limitations: ['Không dùng làm mapping Yjs, không tự suy ra ý định sửa sự thật.'] });
  add({ type: 'edit-intent', content: 'Chỉ có giả thuyết intent; chưa có intent head được huấn luyện từ nhãn xác nhận.', regions: ['source', 'target'], scope: 'operations', method: 'legacy-intent-hypotheses', certainty: 'heuristic', details: { source: intentHypotheses(input.base, input.source), target: intentHypotheses(input.base, input.target) }, limitations: ['Không dùng intent đề xuất làm nhãn chuẩn hoặc để tự bỏ nội dung.'] });
  add({ type: 'document-context', content: 'Base và các vùng/chương được giữ làm ngữ cảnh; không tự ghép thực thể qua tên gần giống.', regions: base!.regions.map(r => r.id), scope: 'document-context', method: FACT_VERSION, certainty: 'heuristic', details: base!.facts, limitations: base!.limitations });
  let proof: TrainingRelation | undefined;
  if (!options.withoutSymbolic) {
    const legacy = compareRegions({ id: 'source', text: input.source, type: 'document', path: [] }, { id: 'target', text: input.target, type: 'document', path: [] });
    add({ type: 'semantic-rules-legacy', content: 'Tín hiệu quy tắc semantic cũ, giữ nguyên để đối chiếu.', regions: ['source', 'target'], scope: 'document-context', method: 'arsm-semantic-rules-v2', certainty: 'heuristic', relation: legacy.relation, details: legacy.findings, limitations: ['Không nâng heuristic cũ thành proof; có thể bỏ sót điều kiện hoặc cùng đối tượng.'] });
    if (input.source === input.target) proof = 'EQUIVALENT';
    const pairs = source!.facts.flatMap(a => target!.facts.map(b => ({ a, b, result: compareFacts(a, b) })));
    for (const { a, b, result } of pairs) if (result.relation !== 'UNKNOWN') add({ type: a.polarity !== b.polarity ? 'negation-validator' : a.unit === 'date' ? 'temporal-validator' : a.value !== null ? 'numeric-unit-validator' : 'constraint-validator', content: result.reason, regions: [a.evidence.regionId, b.evidence.regionId], scope: 'fact-pair', method: FACT_VERSION, certainty: 'objective', relation: result.relation, details: { first: a.id, second: b.id, value: [a.value, b.value], unit: a.unit }, limitations: ['Kết luận chỉ bao phủ hai khẳng định đã phân tích; không chứng minh mọi thông tin còn lại.'] });
    const contextLost = lostScope(base!.facts, [...source!.facts, ...target!.facts]);
    if (!proof && source!.complete && target!.complete && source!.facts.length === 1 && target!.facts.length === 1 && !contextLost) { const relation = compareFacts(source!.facts[0]!, target!.facts[0]!).relation; if (relation !== 'UNKNOWN') proof = relation; }
    if (proof) add({ type: 'semantic-rule', content: 'Chứng minh đầy đủ trong grammar khẳng định đơn hoặc đồng nhất văn bản.', regions: [...source!.regions, ...target!.regions].map(r => r.id), scope: 'whole-input-pair', method: FACT_VERSION, certainty: 'objective', relation: proof, limitations: ['Không xác định câu nào đúng thực tế hoặc ý định sửa; không cấp quyền ghi tài liệu.'] });
    for (const type of ['numeric', 'unit', 'temporal', 'negation', 'constraint']) if (!evidence.some(e => e.type.includes(type))) add({ type: `${type}-validator`, content: 'Không có chứng minh phù hợp từ grammar cho loại kiểm tra này.', regions: [], scope: 'fact-pair', method: FACT_VERSION, certainty: 'unavailable', limitations: ['Không phát hiện không đồng nghĩa không có lỗi.'] });
  }
  const graph = options.withoutGraph || options.withoutSymbolic ? { facts: documents.flatMap(d => d.facts), edges: [], findings: [] } : factGraph([source!, target!]);
  const baseGraph = factGraph([base!]), baseSignatures = new Set(baseGraph.findings.map(f => findingSignature(f, baseGraph.facts)));
  const branchGraphs = [factGraph([source!]), factGraph([target!])], branchSignatures = new Set(branchGraphs.flatMap(g => g.findings.map(f => findingSignature(f, g.facts))));
  graph.findings = graph.findings.map(f => ({ ...f, origin: baseSignatures.has(findingSignature(f, graph.facts)) ? 'preexisting' : branchSignatures.has(findingSignature(f, graph.facts)) ? 'inherited-branch' : 'cross-branch-unresolved' }));
  if (!options.withoutGraph) add({ type: 'dependency-graph', content: `${graph.edges.length} cạnh giữa các fact có binding/tham chiếu kiểm tra được.`, regions: graph.findings.flatMap(f => f.evidence.map(e => e.regionId)), scope: 'document-context', method: FACT_VERSION, certainty: 'heuristic', details: graph.findings, limitations: ['Chưa bao phủ đồng tham chiếu, suy luận nhân quả hoặc mọi thuật ngữ.'] });
  const activeObservations = observations.filter(o => o.inputHash === hash && !(options.withoutNli && o.source.startsWith('nli')) && (!o.source.startsWith('nli') || o.source === (options.nliMethod ?? (options.withoutSymbolic ? 'nli-raw' : 'nli-normalized'))));
  for (const observation of activeObservations) add({ type: observation.source, content: observation.prediction ?? observation.relation ?? 'Không suy ra quan hệ từ tín hiệu này.', regions: [...source!.regions, ...target!.regions].map(r => r.id), scope: 'whole-input-pair', method: 'actual-inference-observation', certainty: 'model-prediction', relation: observation.truncated ? undefined : observation.relation, rawScore: observation.score, modelVersion: observation.modelVersion, source: observation.source, details: observation.details, limitations: ['Score chưa hiệu chỉnh; các model có thể cùng sai và không được coi là các phiếu độc lập.', ...(observation.truncated ? ['Đầu vào bị cắt token; không suy ra quan hệ toàn văn.'] : [])] });
  for (const type of ['nli', 'moc1', 'trained-model']) if (!activeObservations.some(o => o.source.startsWith(type))) add({ type, content: 'Chưa có kết quả inference thực tế khớp input hash.', regions: [], scope: 'whole-input-pair', method: 'availability-check', certainty: 'unavailable', limitations: ['Không tạo score hoặc kết quả model giả.'] });
  const claims = evidence.filter(e => e.relation && e.relation !== 'UNKNOWN' && e.scope === 'whole-input-pair'), disagreements: HybridResult['fusion']['disagreements'] = [];
  for (let i = 0; i < claims.length; i++) for (let j = i + 1; j < claims.length; j++) if (claims[i]!.relation !== claims[j]!.relation) disagreements.push({ first: claims[i]!.id, second: claims[j]!.id, reason: 'Hai nguồn đưa ra quan hệ khác nhau; scope và độ chắc chắn được xét riêng, không lấy trung bình score.' });
  let relation: TrainingRelation = 'UNKNOWN', status: HybridResult['fusion']['status'] = 'abstained';
  const reasons: string[] = [];
  if (options.withoutFusion) { relation = activeObservations.find(o => o.relation && !o.truncated)?.relation ?? 'UNKNOWN'; status = relation === 'UNKNOWN' ? 'abstained' : 'hypothesis'; reasons.push('Ablation: chỉ lấy tín hiệu model đầu tiên, không ưu tiên proof.'); }
  else if (proof) { relation = proof; status = 'objective-confirmed'; reasons.push('Proof bao phủ toàn bộ cặp trong phạm vi đã khai báo; dự đoán model trái proof không thay nhãn khách quan.'); }
  else {
    const predictions = [...new Set(claims.filter(e => e.certainty === 'model-prediction').map(e => e.relation!))];
    if (predictions.length === 1 && !graph.findings.some(f => f.status === 'FAIL')) { relation = predictions[0]!; status = relation === 'UNKNOWN' ? 'abstained' : 'hypothesis'; reasons.push('Đồng thuận dự đoán chỉ là giả thuyết; không nâng thành rule-verified.'); }
    else reasons.push('Bất đồng, thiếu binding/ngữ cảnh hoặc bằng chứng chỉ bao phủ một phần; giữ UNKNOWN.');
    if (evidence.some(e => e.scope === 'fact-pair' && e.relation)) reasons.push('Không mở rộng proof của một fact thành nhãn đúng cho toàn bộ đoạn.');
  }
  const candidates = generateCandidates(input, options);
  for (const observation of activeObservations.filter(o => o.source === 'moc1')) {
    const text = (observation.details as { suggestion?: unknown } | undefined)?.suggestion;
    if (typeof text !== 'string' || !text.trim() || text.length > 24000 || candidates.some(c => c.text === text)) continue;
    const checked = verifyHybridCandidate(input, text, options);
    candidates.push({ id: 'moc1-generated', strategy: 'MOC1_NEURAL_HYPOTHESIS', text, operations: ['PROPOSED_BY_EXISTING_MOC1', 'INDEPENDENT_FACT_AND_GRAPH_VERIFICATION'], provenance: [{ side: 'model:moc1', start: 0, end: text.length, method: observation.modelVersion }], ...checked, rank: checked.verification.status === 'FAIL' ? -100 : checked.verification.status === 'PASS' ? 3 : checked.removedFacts.length ? 1 : 2, autoApply: false });
  }
  candidates.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
  const priorityReasons = [...(disagreements.length ? ['NLI/Mốc 1/model và bằng chứng ký hiệu bất đồng.'] : []), ...(graph.edges.length ? ['Có quan hệ giữa các vùng/chương.'] : []), ...(graph.findings.length ? ['Có cảnh báo mâu thuẫn hoặc kết luận chưa đủ căn cứ.'] : []), ...(candidates.some(c => c.removedFacts.length) ? ['Có nguy cơ bỏ dữ kiện/ý định.'] : []), ...(candidates.filter(c => c.verification.status === 'UNKNOWN').length > 1 ? ['Nhiều candidate chưa thể xác nhận hoặc xếp hạng.'] : [])];
  return { version: FUSION_VERSION, inputHash: hash, originalInput: { ...input }, documents, normalized: copies.normalized, analysisCopies: copies, operations, evidence, graph, fusion: { relation, status, scope: proof ? 'complete-atomic-assertion-or-exact-text' : 'partial-evidence-only', reasons, disagreements, ruleVersion: FUSION_VERSION }, candidates, activeLearning: { priority: status === 'objective-confirmed' ? 0 : 50 + priorityReasons.length * 10, reasons: priorityReasons.length ? priorityReasons : ['Intent/quan hệ chưa có nhãn được nghiệm thu.'], needsRelationReview: status !== 'objective-confirmed', candidateIds: candidates.filter(c => c.text !== null && c.verification.status === 'UNKNOWN').map(c => c.id) }, productionAutoEligible: false };
}
export function generateCandidates(input: TrainingInput, options: HybridOptions = {}): HybridCandidate[] {
  const list: { id: string; strategy: string; text: string | null; operations: string[] }[] = [{ id: 'target', strategy: 'KEEP_TARGET', text: input.target, operations: ['KEEP_TARGET'] }, { id: 'source', strategy: 'KEEP_SOURCE', text: input.source, operations: ['KEEP_SOURCE'] }];
  const edits = (['source', 'target'] as const).flatMap(side => { const edit = operation(input.base, input[side], side); return edit ? [edit] : []; });
  if (edits.length === 2 && edits[0]!.before && edits[1]!.before && (edits[0]!.end <= edits[1]!.baseRegion! || edits[1]!.end <= edits[0]!.baseRegion!)) {
    let text = input.base;
    for (const edit of edits.slice().sort((a, b) => b.baseRegion! - a.baseRegion!)) text = text.slice(0, edit.baseRegion!) + edit.after + text.slice(edit.end);
    list.push({ id: 'independent', strategy: 'PRESERVE_DISJOINT_OPERATIONS', text, operations: edits.map(e => `${e.side}:${e.baseRegion}-${e.end}`) });
  }
  if (input.source === input.target) list.push({ id: 'deduplicate', strategy: 'REMOVE_EXACT_DUPLICATE', text: input.target, operations: ['EXACT_TEXT_EQUALITY'] });
  const copies = analysisInputs(input);
  if (!lostScope(copies.documents[0]!.facts, copies.documents[2]!.facts) && copies.documents[1]!.complete && copies.documents[2]!.complete && copies.documents[1]!.facts.length === 1 && copies.documents[2]!.facts.length === 1 && compareFacts(copies.documents[1]!.facts[0]!, copies.documents[2]!.facts[0]!).relation === 'EQUIVALENT') {
    list.push({ id: 'verified-equivalent', strategy: 'DEDUPLICATE_VERIFIED_ATOMIC_CLAIM', text: input.target, operations: ['SCOPED_FACT_EQUIVALENCE'] });
    if (copies.copies.normalized.target !== input.target) list.push({ id: 'normalized-rephrase', strategy: 'VERIFIED_UNIT_REPHRASE', text: copies.copies.normalized.target, operations: ['NORMALIZE_ANALYSIS_UNITS_FOR_REVIEW'] });
  }
  const statements = [...new Set([input.target, input.source].filter(Boolean))];
  if (statements.length > 1) list.push({ id: 'combine', strategy: 'PRESERVE_STATEMENTS_FOR_REVIEW', text: statements.join('\n'), operations: ['CONCATENATE_WITH_BOUNDARY'] });
  list.push({ id: 'review', strategy: 'ASK_USER', text: null, operations: ['ABSTAIN'] });
  return list.map(item => {
    const result = item.text === null ? { preservedFacts: [], removedFacts: [], newFacts: [], verification: { status: 'UNKNOWN' as const, findings: [], unresolved: ['Cần người dùng quyết định.'], informationPreservation: { retained: 0, expected: 0, status: 'UNKNOWN' as const } } } : verifyHybridCandidate(input, item.text, options);
    let provenance: HybridCandidate['provenance'] = (['base', 'source', 'target'] as const).flatMap(side => item.text && item.text.includes(input[side]) && input[side] ? [{ side, start: item.text.indexOf(input[side]), end: item.text.indexOf(input[side]) + input[side].length, sourceStart: 0, sourceEnd: input[side].length, method: 'exact-quotation' }] : []);
    if (item.id === 'independent') {
      provenance = []; let before = 0, after = 0;
      for (const edit of edits.slice().sort((a, b) => a.baseRegion! - b.baseRegion!)) {
        const length = edit.baseRegion! - before;
        if (length) provenance.push({ side: 'base', start: after, end: after + length, sourceStart: before, sourceEnd: edit.baseRegion!, method: 'unchanged-base-span' });
        after += length;
        if (edit.after.length) provenance.push({ side: edit.side, start: after, end: after + edit.after.length, sourceStart: edit.baseRegion!, sourceEnd: edit.baseRegion! + edit.after.length, method: 'selected-edit-span' });
        after += edit.after.length; before = edit.end;
      }
      if (before < input.base.length) provenance.push({ side: 'base', start: after, end: item.text!.length, sourceStart: before, sourceEnd: input.base.length, method: 'unchanged-base-span' });
    }
    if (item.id === 'normalized-rephrase') provenance = [{ side: 'target', start: 0, end: item.text!.length, sourceStart: 0, sourceEnd: input.target.length, method: 'rational-unit-conversion-analysis-copy' }];
    return { ...item, ...result, provenance, rank: item.text === null ? 0 : result.verification.status === 'FAIL' ? -100 : result.verification.status === 'PASS' ? 3 : result.removedFacts.length ? 1 : 2, autoApply: false as const };
  }).sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
}
