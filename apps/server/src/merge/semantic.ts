import { contentToText, newBrokenReferences, type DocumentContent } from '@converge/shared';
import { textClaim, compareTextClaims } from './text-claims.js';

export type Relation = 'EQUIVALENT' | 'COMPLEMENTARY' | 'INDEPENDENT' | 'REDUNDANT' | 'CONTRADICTORY' | 'PARTIALLY_COMPATIBLE' | 'AMBIGUOUS' | 'UNKNOWN';
export type Intent = 'ADD_INFORMATION' | 'REMOVE_INFORMATION' | 'REPHRASE' | 'UPDATE_VALUE' | 'CORRECT_FACT' | 'CLARIFY' | 'EXPAND' | 'SUMMARIZE' | 'CHANGE_OPINION' | 'CHANGE_REQUIREMENT' | 'CHANGE_CONSTRAINT' | 'MOVE_CONTENT' | 'RESTRUCTURE' | 'CHANGE_FORMAT' | 'UNKNOWN';
export type Region = { id: string; text: string; path: number[]; type: string };
export type Fact = { regionId: string; excerpt: string; kind: 'quantity' | 'permission' | 'reference'; key: string; value: string; unit?: string; role?: string; condition: string; exclusive?: boolean };
export type Finding = { status: 'PASS' | 'FAIL' | 'UNKNOWN'; validator: string; severity: 'info' | 'warning' | 'high'; evidence: { regionId: string; excerpt: string }[]; affectedRegions: string[]; reason: string; recommendedAction: 'REVIEW_REQUIRED' | 'KEEP_REVIEW' };
export const normalize = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi').replace(/[“”"!?;:]/gu, '').replace(/(?<!\d)\.|\.(?!\d)/gu, '').replace(/\s+/gu, ' ').trim();
const stop = new Set('là và các một những trong được của cho tại có với theo này đó đã sẽ thì'.split(' '));
export const tokens = (text: string) => normalize(text).match(/[\p{L}\p{N}]+/gu)?.filter(word => !stop.has(word)) ?? [];
export function similarity(left: string, right: string) {
  const a = new Set(tokens(left)), b = new Set(tokens(right));
  return [...a].filter(word => b.has(word)).length / Math.max(1, new Set([...a, ...b]).size);
}
export function regions(content: DocumentContent, prefix = 'doc'): Region[] {
  const result: Region[] = [];
  function visit(node: DocumentContent, path: number[]) {
    if (['paragraph', 'heading'].includes(node.type ?? '')) result.push({ id: prefix + ':' + path.join('.'), path, text: contentToText(node), type: node.type! });
    else node.content?.forEach((child, index) => visit(child, [...path, index]));
  }
  visit(content, []);
  if (result.length > 600 || result.reduce((sum, region) => sum + region.text.length, 0) > 120_000) throw new Error('Semantic analysis limit: 600 regions / 120000 characters');
  return result;
}
const condition = (text: string) => normalize(text).match(/^(?:nếu|khi|trong trường hợp)\s+([^,]+)/u)?.[1] ?? '';
const durationUnits: Record<string, number> = { giây: 1, phút: 60, giờ: 3600, ngày: 86400 };
const entityKey = (text: string) => {
  const value = normalize(text);
  if (/mã xác nhận|\botp\b/u.test(value)) return 'otp';
  if (/tài liệu/u.test(value)) return 'document';
  return tokens(value.replace(/\d+(?:[,.]\d+)?\s*(?:giây|phút|giờ|ngày|người dùng|người|%|phần trăm)/gu, '')).slice(0, 6).sort().join(' ');
};
export function facts(region: Region): Fact[] {
  const text = normalize(region.text), result: Fact[] = [], scope = condition(text);
  for (const match of text.matchAll(/(\d+(?:[,.]\d+)?)\s*(giây|phút|giờ|ngày|người dùng|người|%|phần trăm)(?!\p{L})/gu)) {
    const unit = match[2]!, number = Number(match[1]!.replace(',', '.'));
    const mode = /thực nghiệm|thử nghiệm|khảo sát thực hiện/u.test(text) ? 'experiment' : /tối đa|giới hạn|hỗ trợ/u.test(text) && /người/u.test(unit) ? 'capacity' : 'value';
    const metric = durationUnits[unit] ? 'duration' : /người/u.test(unit) ? 'count' : /tăng lên/u.test(text) ? 'percent-level' : /tăng\s+\d/u.test(text) ? 'percent-change' : 'percent';
    result.push({ regionId: region.id, excerpt: region.text, kind: 'quantity', key: `${entityKey(text)}:${mode}:${metric}`, value: String(number * (durationUnits[unit] ?? 1)), unit: durationUnits[unit] ? 'seconds' : metric, role: mode, condition: scope });
  }
  for (const match of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/gu)) {
    const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCDate() === day && date.getUTCMonth() === month - 1) result.push({ regionId: region.id, excerpt: region.text, kind: 'quantity', key: 'date:' + tokens(text.replace(match[0], '')).sort().join(' '), value: date.toISOString().slice(0, 10), unit: 'date', condition: scope });
  }
  const permission = text.match(/^(chỉ\s+)?(.+?)\s+(không\s+)?được phép\s+(.+)$/u);
  if (permission) {
    const role = permission[2]!.replace(/người có quyền chỉnh sửa|biên tập viên/gu, 'editor').replace(/chủ sở hữu|chủ tài liệu/gu, 'owner');
    result.push({ regionId: region.id, excerpt: region.text, kind: 'permission', key: permission[4]!, value: permission[3] ? 'deny' : 'allow', role, condition: scope, exclusive: Boolean(permission[1]) });
  }
  for (const match of text.matchAll(/(?:req-|uc-|f)\d+|bảng\s+\d+/gu)) result.push({ regionId: region.id, excerpt: region.text, kind: 'reference', key: match[0], value: region.text.match(/[“"]([^”"]+)[”"]/u)?.[1] ?? '', condition: scope });
  return result;
}
const evidence = (a: Region, b: Region) => [{ regionId: a.id, excerpt: a.text }, { regionId: b.id, excerpt: b.text }];
export function compareRegions(a: Region, b: Region): { relation: Relation; findings: Finding[]; evidence: string[] } {
  const left = normalize(a.text), right = normalize(b.text);
  if (left === right) return { relation: 'EQUIVALENT', findings: [], evidence: [a.text, b.text] };
  const af = facts(a), bf = facts(b), findings: Finding[] = [];
  if (/(?:có lẽ|có thể là|giả sử|trích câu|ví dụ)/u.test(left + ' ' + right)) return { relation: 'UNKNOWN', findings, evidence: [a.text, b.text] };
  const add = (validator: string, reason: string, status: 'FAIL' | 'UNKNOWN' = 'FAIL') => findings.push({ status, validator, reason, severity: status === 'FAIL' ? 'high' : 'warning', evidence: evidence(a, b), affectedRegions: [a.id, b.id], recommendedAction: 'REVIEW_REQUIRED' });
  const claimRelation = compareTextClaims(textClaim(a.text), textClaim(b.text));
  if (claimRelation === 'CONTRADICTORY') add('text-requirement', 'Hai câu có cùng chủ thể và thao tác nhưng khác quyền hoặc mức bắt buộc; hãy xác nhận ý định người viết.');
  for (const x of af) for (const y of bf) {
    if (x.condition !== y.condition) continue;
    if (x.kind === 'permission' && y.kind === 'permission' && x.key === y.key && ((x.role === y.role && x.value !== y.value) || (x.role !== y.role && ((x.exclusive && x.value === 'allow') || (y.exclusive && y.value === 'allow'))))) add('permission', 'Hai quy định về cùng thao tác có phạm vi quyền cạnh tranh; cần xác nhận quy định áp dụng.');
    if (x.kind === 'quantity' && y.kind === 'quantity' && x.key === y.key && x.unit === y.unit && x.value !== y.value) add(x.unit === 'date' ? 'temporal' : 'numeric', 'Hai giá trị cho cùng đại lượng và phạm vi chưa thống nhất.');
    if (x.kind === 'reference' && y.kind === 'reference' && x.key === y.key && x.value && y.value && x.value !== y.value) add('reference-consistency', 'Cùng mã tham chiếu nhưng tên được trích dẫn khác nhau; cần xác nhận đối tượng trước khi đổi tên.', 'UNKNOWN');
  }
  const stripNegation = (text: string) => text.replace(/\bkhông\s+/gu, '').replace(/không\s+/gu, '');
  if (left !== right && stripNegation(left) === stripNegation(right)) add('negation', 'Hai câu cùng cấu trúc nhưng khác phủ định; chưa có căn cứ chọn câu đúng.');
  for (const [first, second] of [['tối đa', 'tối thiểu'], ['trước', 'sau'], ['tăng', 'giảm']]) {
    if (((left.includes(first!) && right.includes(second!)) || (right.includes(first!) && left.includes(second!))) && left.replace(first!, '').replace(second!, '') === right.replace(first!, '').replace(second!, '')) add('constraint', 'Khác chiều ràng buộc trên cùng phát biểu.');
  }
  const capacity = [...af, ...bf].filter(fact => fact.role === 'capacity'), experiments = [...af, ...bf].filter(fact => fact.role === 'experiment');
  if (capacity.length && experiments.length && /chứng minh/u.test(left + ' ' + right) && /giới hạn tối đa|đạt giới hạn/u.test(left + ' ' + right) && capacity.some(c => experiments.some(e => e.value !== c.value))) add('unsupported-conclusion', 'Quy mô thực nghiệm khác giới hạn đang được khẳng định; chưa đủ căn cứ chứng minh kết luận.', 'UNKNOWN');
  if (findings.some(finding => finding.status === 'FAIL')) return { relation: 'CONTRADICTORY', findings, evidence: [a.text, b.text] };
  if (findings.length) return { relation: 'AMBIGUOUS', findings, evidence: [a.text, b.text] };
  if (claimRelation === 'EQUIVALENT') return { relation: 'EQUIVALENT', findings, evidence: [a.text, b.text] };
  // Verified unit conversion applies only to the explicitly recognized same entity.
  if (af.length === 1 && bf.length === 1 && af[0]!.kind === 'quantity' && af[0]!.key === bf[0]!.key && af[0]!.value === bf[0]!.value && af[0]!.unit === bf[0]!.unit && af[0]!.condition === bf[0]!.condition && entityKey(left) === 'otp') return { relation: 'EQUIVALENT', findings, evidence: [a.text, b.text] };
  if (capacity.length && experiments.length) return { relation: 'INDEPENDENT', findings, evidence: [a.text, b.text] };
  if (af.length === 1 && bf.length === 1 && af[0]!.kind === 'permission' && bf[0]!.kind === 'permission' && af[0]!.key !== bf[0]!.key) return { relation: 'INDEPENDENT', findings, evidence: [a.text, b.text] };
  if (af.length === 1 && bf.length === 1 && af[0]!.unit === 'date' && bf[0]!.unit === 'date' && af[0]!.key !== bf[0]!.key) return { relation: 'INDEPENDENT', findings, evidence: [a.text, b.text] };
  // A narrow supported capability composition, not a general paraphrase judge.
  if ([left, right].every(text => /^hệ thống hỗ trợ (?:nhiều người cùng )?chỉnh sửa tài liệu (?:trực tuyến và ngoại tuyến|trực tuyến theo thời gian thực|theo thời gian thực|ngoại tuyến)$/u.test(text)) && /ngoại tuyến/u.test(left + right) && /thời gian thực/u.test(left + right)) return { relation: 'COMPLEMENTARY', findings, evidence: [a.text, b.text] };
  return { relation: 'UNKNOWN', findings, evidence: [a.text, b.text] };
}
export function intentHypotheses(before: string, after: string): { labels: Intent[]; evidence: string[]; status: 'hypothesis' } {
  const a = normalize(before), b = normalize(after);
  let labels: Intent[] = [];
  if (!a && b) labels = ['ADD_INFORMATION'];
  else if (a && !b) labels = ['REMOVE_INFORMATION'];
  else if (a !== b) {
    if (before.match(/\d+/gu)?.join() !== after.match(/\d+/gu)?.join()) labels.push('UPDATE_VALUE');
    if (b.includes(a) && b.length > a.length) labels.push('ADD_INFORMATION', 'EXPAND');
    else if (a.includes(b) && a.length > b.length) labels.push('SUMMARIZE');
    if (/bắt buộc|tối đa|tối thiểu|không được phép/u.test(b) && a !== b) labels.push('CHANGE_CONSTRAINT');
  }
  return { labels: labels.length ? [...new Set(labels)] : ['UNKNOWN'], evidence: [before, after], status: 'hypothesis' };
}
export function dependencyGraph(content: DocumentContent, prefix = 'doc', topK = 6) {
  const nodes = regions(content, prefix), index = new Map<string, Set<number>>(), factIndex = new Map<string, Set<number>>();
  nodes.forEach((node, i) => { for (const token of new Set(tokens(node.text))) { if (!index.has(token)) index.set(token, new Set()); index.get(token)!.add(i); } });
  nodes.forEach((node, i) => { for (const fact of facts(node)) { const key = fact.kind + ':' + fact.key + ':' + fact.condition; if (!factIndex.has(key)) factIndex.set(key, new Set()); factIndex.get(key)!.add(i); } });
  const claimIndex = new Map<string, Set<number>>();
  const claimKeys=nodes.map(node=>{const claim=textClaim(node.text);return claim?JSON.stringify([claim.subject,claim.action]):null;});
  claimKeys.forEach((key,i)=>{if(key){if(!claimIndex.has(key))claimIndex.set(key,new Set());claimIndex.get(key)!.add(i);}});
  const edges: { from: string; to: string; type: string; evidence: string[] }[] = [], findings: Finding[] = [], visited = new Set<string>();
  const related: Record<string, string[]> = {};
  nodes.forEach((node, i) => {
    const possible = new Set<number>(); for (const token of tokens(node.text)) for (const j of index.get(token) ?? []) if (i !== j) possible.add(j);
    const nearest = [...possible].map(j => ({ j, score: similarity(node.text, nodes[j]!.text) })).sort((a, b) => b.score - a.score || a.j - b.j).slice(0, topK);
    const mandatory = new Set<number>();
    for (const fact of facts(node)) for (const j of factIndex.get(fact.kind + ':' + fact.key + ':' + fact.condition) ?? []) if (i !== j) mandatory.add(j);
    const claimKey=claimKeys[i];if(claimKey)for(const j of claimIndex.get(claimKey)??[])if(i!==j)mandatory.add(j);
    related[node.id] = [...new Set([...mandatory, ...nearest.map(item => item.j)])].map(j => nodes[j]!.id);
    for (const j of new Set([...mandatory, ...nearest.map(item => item.j)])) {
      const pair = [i, j].sort((a, b) => a - b).join(':'); if (visited.has(pair)) continue; visited.add(pair);
      const other = nodes[j]!, result = compareRegions(node, other), nf = facts(node), of = facts(other);
      const sharedMetric = nf.some(a => of.some(b => a.kind === 'quantity' && b.kind === 'quantity' && a.key === b.key));
      const reference = nf.some(a => of.some(b => a.kind === 'reference' && b.kind === 'reference' && a.key === b.key));
      if (sharedMetric || reference || result.findings.length) edges.push({ from: node.id, to: other.id, type: result.findings.some(f => f.status === 'FAIL') ? 'CONTRADICTS' : reference ? 'REFERENCES' : sharedMetric ? 'SAME_METRIC' : 'DEPENDS_ON', evidence: [node.text, other.text] });
      findings.push(...result.findings);
    }
  });
  return { nodes, edges, findings, related, topK, comparisons: visited.size, retrieval: 'token inverted index + Jaccard; bounded hypotheses, no embedding' };
}
export function verifySemanticCandidate(input: { base: DocumentContent; source: DocumentContent; target: DocumentContent }, candidate: DocumentContent) {
  const graph = dependencyGraph(candidate, 'candidate');
  const inputRegions = [...regions(input.base, 'base'), ...regions(input.source, 'source'), ...regions(input.target, 'target')];
  const known = inputRegions.flatMap(facts), resultFacts = graph.nodes.flatMap(facts);
  const findings = graph.findings.slice();
  for(const ref of newBrokenReferences(input.source,input.target,candidate)){
    const regionId='candidate:'+ref.path.slice(0,1).join('.');
    findings.push({status:'FAIL',validator:'anchor-integrity',severity:'high',reason:'Candidate tạo tham chiếu mất đích mới: '+ref.id,evidence:[{regionId,excerpt:ref.text}],affectedRegions:[regionId],recommendedAction:'REVIEW_REQUIRED'});
  }
  for (const fact of resultFacts) if (fact.kind === 'quantity' && !known.some(old => old.key === fact.key && old.value === fact.value && old.unit === fact.unit && old.condition === fact.condition)) findings.push({ status: 'FAIL', validator: 'numeric-provenance', severity: 'high', reason: 'Đại lượng trong candidate không có căn cứ tương ứng ở ba bản đầu vào.', evidence: [{ regionId: fact.regionId, excerpt: fact.excerpt }], affectedRegions: [fact.regionId], recommendedAction: 'REVIEW_REQUIRED' });
  for (const region of graph.nodes) if (!inputRegions.some(old => normalize(old.text) === normalize(region.text))) {
    for (const old of inputRegions) {
      const flipped = compareRegions(old, region).findings.filter(f => ['negation', 'constraint', 'text-requirement'].includes(f.validator));
      findings.push(...flipped.map(f => ({ ...f, validator: f.validator + '-provenance', reason: 'Candidate thay đổi phủ định/ràng buộc mà không có nguyên văn tương ứng trong đầu vào.' })));
    }
  }
  return { status: findings.some(f => f.status === 'FAIL') ? 'FAIL' : 'UNKNOWN', findings, productionAutoEligible: false,
    checks: [{ validator: 'quantity-provenance', status: findings.some(f => f.validator === 'numeric-provenance') ? 'FAIL' : 'PASS' }, { validator: 'anchor-integrity', status: findings.some(f=>f.validator==='anchor-integrity')?'FAIL':'PASS' }, { validator: 'semantic-completeness', status: 'UNKNOWN' }],
    reason: 'Không có lỗi được phát hiện không phải chứng minh đúng ngữ nghĩa; vẫn cần người duyệt.' };
}
export function analyzeSemanticMerge(input: { base: DocumentContent; source: DocumentContent; target: DocumentContent }) {
  const base = contentToText(input.base), source = contentToText(input.source), target = contentToText(input.target);
  const relation = compareRegions({ id: 'source', text: source, path: [], type: 'document' }, { id: 'target', text: target, path: [], type: 'document' });
  const combined: DocumentContent = { type: 'doc', content: [...(input.source.content ?? []), ...(input.target.content ?? [])] };
  return { version: 'arsm-semantic-rules-v2', mode: 'experimental-review-only', sourceIntent: intentHypotheses(base, source), targetIntent: intentHypotheses(base, target), relation,
    dependencyGraph: dependencyGraph(combined), candidate: relation.relation === 'COMPLEMENTARY' && [input.base,input.source,input.target].every(doc=>doc.content?.length===1&&doc.content[0]?.type==='paragraph') ? { content: combined, verification: verifySemanticCandidate(input, combined), strategy: 'PRESERVE_BOTH_STATEMENTS_FOR_REVIEW' } : null,
    productionAutoEligible: false, decision: 'REVIEW_REQUIRED' };
}
