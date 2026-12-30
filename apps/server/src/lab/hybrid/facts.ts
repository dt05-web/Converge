import type { FactDocument, FactEvidence, SemanticFact, HybridFinding, TrainingInput } from '@converge/shared';

export const FACT_VERSION = 'scoped-facts-v3';
export const normalizeIdentity = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
const quantities: Record<string, [bigint, string]> = { giây: [1n, 'giây'], phút: [60n, 'giây'], giờ: [3600n, 'giây'], ngày: [86400n, 'giây'], gam: [1n, 'gam'], kg: [1000n, 'gam'], mét: [1n, 'mét'], km: [1000n, 'mét'], lít: [1000n, 'ml'], ml: [1n, 'ml'], người: [1n, 'người'], 'người dùng': [1n, 'người dùng'], hộ: [1n, 'hộ'], phiếu: [1n, 'phiếu'], '%': [1n, '%'], đồng: [1n, 'đồng'], mẫu: [1n, 'mẫu'] };
const numberPattern = '(\\d+(?:[,.]\\d{1,4})?)';
const unitPattern = '(người dùng|giây|phút|giờ|ngày|gam|kg|mét|km|lít|ml|người|hộ|phiếu|%|đồng|mẫu)';
const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a;
export function canonicalQuantity(value: string, unit: string) {
  const [whole = '0', decimal = ''] = value.replace(',', '.').split('.'), factor = quantities[unit];
  if (!factor) return null;
  let numerator = BigInt(whole + decimal) * factor[0], denominator = 10n ** BigInt(decimal.length);
  const divisor = gcd(numerator, denominator); numerator /= divisor; denominator /= divisor;
  const canonical = denominator === 1n ? String(numerator) : `${numerator}/${denominator}`;
  return { value: canonical, unit: factor[1], text: `${canonical} ${factor[1]}` };
}
function validDate(text: string) { const [d, m, y] = text.split('/').map(Number), date = new Date(Date.UTC(y!, m! - 1, d!)); return date.getUTCDate() === d && date.getUTCMonth() === m! - 1 && date.getUTCFullYear() === y ? date.toISOString().slice(0, 10) : null; }
export function extractDocument(text: string, side: FactEvidence['side']): FactDocument & { invalidDurations: SemanticFact[] } {
  if (text.length > 24000) throw new Error('Hybrid analysis supports at most 24000 characters per version');
  const regions: FactDocument['regions'] = [], facts: SemanticFact[] = [], limitations: string[] = [];
  const invalidDurations: SemanticFact[] = [];
  let chapter: string | null = null, offset = 0, parsed = 0, hasHeading = false;
  for (const line of text.split('\n')) {
    if (/^\s*(?:#{1,6}\s|Chương\s+\d)/iu.test(line)) { chapter = line.trim(); hasHeading = true; offset += line.length + 1; continue; }
    for (const sentence of line.matchAll(/[^.!?;]+(?:[.!?;]|$)/gu)) {
      // A period inside a decimal must not split a numeric fact.
      if (/\d[.]\d/u.test(line)) break;
      const leading = sentence[0].length - sentence[0].trimStart().length, original = sentence[0].trim();
      if (!original) continue;
      const start = offset + sentence.index! + leading, id = `${side}:${regions.length}`;
      regions.push({ id, text: original, chapter, start, end: start + original.length });
    }
    if (/\d[.]\d/u.test(line) && line.trim()) { const start = offset + line.indexOf(line.trim()); regions.push({ id: `${side}:${regions.length}`, text: line.trim(), chapter, start, end: start + line.trim().length }); }
    offset += line.length + 1;
  }
  if (regions.length > 160) throw new Error('Hybrid analysis supports at most 160 clauses per version');
  for (const region of regions) {
    let assertion = region.text.replace(/[.!?;]$/u, '').trim(), condition: string | null = null, time: string | null = null, scope: string | null = null;
    const quoted = /[“”"«»]|(?:giả sử|có thể|cho rằng|nói rằng|không phải không)/iu.test(assertion);
    const conditional = assertion.match(/^(?:Nếu|Khi) (.+?),\s*(.+)$/u);
    if (conditional) { condition = conditional[1]!; assertion = conditional[2]!; }
    const temporal = assertion.match(/^(Năm \d{4}|Vào ngày \d{1,2}\/\d{1,2}\/\d{4}|Trong học kỳ [^,]+),\s*(.+)$/u);
    if (temporal) { time = temporal[1]!; assertion = temporal[2]!; }
    const scoped = assertion.match(/^(?:Đối với|Trong phạm vi) (.+?),\s*(.+)$/u);
    if (scoped) { scope = scoped[1]!; assertion = scoped[2]!; }
    const evidence: FactEvidence = { regionId: region.id, side, quote: region.text, start: region.start, end: region.end, offsetUnit: 'UTF-16', chapter: region.chapter };
    const common = { id: `${region.id}:f0`, subject: '', predicate: '', object: null as string | null, value: null as string | null, unit: null as string | null, time, scope, condition, polarity: 'positive' as const, quantifier: 'exact' as SemanticFact['quantifier'], evidence, provenance: { method: 'anchored-Vietnamese-assertion-grammar', version: FACT_VERSION, assertion: !quoted } };
    const duration = assertion.match(new RegExp(`^(.+?) (có hiệu lực trong|hết hạn sau|được lưu trong) ${numberPattern}\\s*${unitPattern}$`, 'u'));
    const count = assertion.match(new RegExp(`^(.+?) (có|gồm|đạt|là|bằng) ${numberPattern}\\s*${unitPattern}$`, 'u'));
    const limit = assertion.match(new RegExp(`^(.+?) (hỗ trợ|cho phép) (tối đa|tối thiểu) ${numberPattern} ${unitPattern}$`, 'u'));
    const percent = assertion.match(new RegExp(`^(.+?) (tăng lên|tăng|giảm xuống|giảm) ${numberPattern}%$`, 'u'));
    const quantity = duration ?? count;
    let fact: SemanticFact | null = null;
    if (quantity || limit || percent) {
      const match = (quantity ?? limit ?? percent)!, value = match[limit ? 4 : 3]!, unit = percent ? '%' : match[limit ? 5 : 4]!, canonical = canonicalQuantity(value, unit);
      if (canonical) {
        const phrase = region.text.includes(`${value} ${unit}`) ? `${value} ${unit}` : `${value}${unit}`, numericStart = region.text.lastIndexOf(phrase);
        const predicate = duration ? ({ 'có hiệu lực trong': 'validity-duration', 'hết hạn sau': 'expiry-duration', 'được lưu trong': 'retention-duration' } as Record<string, string>)[match[2]!]! : limit ? 'capacity' : percent ? ({ 'tăng lên': 'percent-final-up', tăng: 'percent-relative-up', 'giảm xuống': 'percent-final-down', giảm: 'percent-relative-down' } as Record<string, string>)[match[2]!]! : ['có', 'gồm'].includes(match[2]!) ? 'count' : 'metric-value';
        fact = { ...common, subject: match[1]!, predicate, value: canonical.value, unit: canonical.unit, quantifier: limit ? match[3] === 'tối đa' ? 'maximum' : 'minimum' : 'exact', numericSpan: numericStart >= 0 ? { start: region.start + numericStart, end: region.start + numericStart + phrase.length, replacement: canonical.text } : undefined };
        // Keep a recognized dimensional error separate from valid semantic facts.
        // It cannot be normalized, counted as preserved, or used for a proof.
        if (duration && canonical.unit !== 'giây') {
          invalidDurations.push(fact);
          fact = null;
        }
      }
    }
    const permission = assertion.match(/^(Chỉ )?(.+?) (không )?được phép (.+)$/u);
    if (permission) fact = { ...common, subject: permission[2]!, predicate: 'permission', object: permission[4]!, polarity: permission[3] ? 'negative' : 'positive', quantifier: permission[1] ? 'exclusive' : 'exact' };
    const requirement = assertion.match(/^(.+?) (không )?bắt buộc (.+)$/u);
    if (requirement) fact = { ...common, subject: requirement[1]!, predicate: 'obligation', object: requirement[3]!, polarity: requirement[2] ? 'negative' : 'positive' };
    const date = assertion.match(/^(.+?) (?:ấn định|có hạn nộp vào) (\d{1,2}\/\d{1,2}\/\d{4})$/u);
    if (date && validDate(date[2]!)) fact = { ...common, subject: date[1]!, predicate: 'deadline', value: validDate(date[2]!), unit: 'date' };
    const reference = assertion.match(/^(Định nghĩa|Tham chiếu) \[([A-Z0-9-]+)\] “([^”]+)”$/u);
    if (reference) fact = { ...common, subject: reference[2]!, predicate: reference[1] === 'Định nghĩa' ? 'definition' : 'reference', object: reference[3]!, provenance: { ...common.provenance, assertion: true } };
    if (fact) { facts.push(fact); if (fact.provenance.assertion) parsed++; }
    else limitations.push(`Chưa phân tích đầy đủ vùng ${region.id}.`);
    if (quoted) limitations.push(`Vùng ${region.id} chứa trích dẫn/giả định; không coi là khẳng định của tài liệu.`);
  }
  if (hasHeading) limitations.push('Tiêu đề/chương có thể mang phạm vi chưa được phân tích; không xác nhận quan hệ toàn văn từ riêng fact.');
  return { side, text, regions, facts, complete: !hasHeading && Boolean(regions.length) && parsed === regions.length, limitations, invalidDurations };
}
// A heading is evidence of scope, not proof of shared entity identity.
// Keep it in the binding so an unscoped or differently scoped assertion cannot
// be counted as the same fact merely because its wording and numbers match.
export const binding = (fact: SemanticFact) => JSON.stringify([fact.subject, fact.predicate, fact.object, fact.unit, fact.time, fact.scope, fact.condition, fact.evidence.chapter].map(value => value === null ? null : normalizeIdentity(value)));
export const factIdentity = (fact: SemanticFact) => JSON.stringify([binding(fact), fact.value, fact.polarity, fact.quantifier]);
export function compareFacts(a: SemanticFact, b: SemanticFact): { relation: 'EQUIVALENT' | 'CONTRADICTORY' | 'UNKNOWN'; reason: string } {
  if (!a.provenance.assertion || !b.provenance.assertion || binding(a) !== binding(b)) return { relation: 'UNKNOWN', reason: 'Chưa xác nhận cùng đối tượng, thời gian, điều kiện và phạm vi.' };
  if (factIdentity(a) === factIdentity(b)) return { relation: 'EQUIVALENT', reason: 'Cùng khẳng định đã phân tích, cùng giá trị chuẩn hóa và ràng buộc.' };
  if (a.quantifier === b.quantifier && (a.value !== b.value && a.quantifier === 'exact' || a.polarity !== b.polarity)) return { relation: 'CONTRADICTORY', reason: 'Cùng khẳng định/phạm vi nhưng khác giá trị chính xác hoặc phủ định.' };
  return { relation: 'UNKNOWN', reason: 'Khác ràng buộc; chưa chứng minh các miền giá trị loại trừ nhau.' };
}
export function normalizeDocument(document: FactDocument) {
  let text = document.text;
  for (const fact of document.facts.filter(f => f.provenance.assertion && f.numericSpan).sort((a, b) => b.numericSpan!.start - a.numericSpan!.start)) { const span = fact.numericSpan!; text = text.slice(0, span.start) + span.replacement + text.slice(span.end); }
  return text;
}
export function factGraph(documents: FactDocument[], origin: HybridFinding['origin'] = 'cross-branch-unresolved') {
  const facts = documents.flatMap(doc => doc.facts), edges: { from: string; to: string; type: string }[] = [], findings: HybridFinding[] = [];
  for (let i = 0; i < facts.length; i++) for (let j = i + 1; j < facts.length; j++) {
    const a = facts[i]!, b = facts[j]!, comparison = compareFacts(a, b);
    if (binding(a) === binding(b)) edges.push({ from: a.id, to: b.id, type: comparison.relation === 'CONTRADICTORY' ? 'CONTRADICTS' : comparison.relation === 'EQUIVALENT' ? 'SAME_CLAIM' : 'RELATED_CONSTRAINT' });
    // Cross-chapter lexical matches may still deserve review, but must never
    // provide objective contradiction or preservation evidence.
    const uncertainChapter = binding(a) !== binding(b) && compareFacts({ ...a, evidence: { ...a.evidence, chapter: null } }, { ...b, evidence: { ...b.evidence, chapter: null } }).relation === 'CONTRADICTORY';
    if (uncertainChapter) edges.push({ from: a.id, to: b.id, type: 'RELATED_CONSTRAINT' });
    if (comparison.relation === 'CONTRADICTORY' || uncertainChapter) findings.push({ id: `conflict:${a.id}:${b.id}`, validator: a.polarity !== b.polarity ? 'negation' : a.unit === 'date' ? 'temporal' : 'numeric', status: uncertainChapter ? 'UNKNOWN' : 'FAIL', certainty: uncertainChapter ? 'heuristic' : 'objective', reason: uncertainChapter ? 'Các chương dùng cùng tên đại lượng nhưng khác giá trị; cần xác nhận cùng đối tượng/thời điểm trước khi kết luận mâu thuẫn.' : comparison.reason, factIds: [a.id, b.id], evidence: [a.evidence, b.evidence], origin });
    if (normalizeIdentity(a.subject) === normalizeIdentity(b.subject) && [a.predicate, b.predicate].includes('definition') && [a.predicate, b.predicate].includes('reference')) { edges.push({ from: a.id, to: b.id, type: 'REFERENCES' }); if (a.object !== b.object) findings.push({ id: `term:${a.id}:${b.id}`, validator: 'term-reference', status: 'UNKNOWN', certainty: 'heuristic', reason: 'Cùng mã tham chiếu nhưng khác tên; cần xác nhận thay đổi thuật ngữ.', factIds: [a.id, b.id], evidence: [a.evidence, b.evidence], origin }); }
  }
  for (const document of documents) for (const region of document.regions) if (/chứng minh|gây ra/iu.test(region.text) && /tương quan|giới hạn tối đa|thực nghiệm/iu.test(document.text)) findings.push({ id: `conclusion:${region.id}`, validator: 'unsupported-conclusion', status: 'UNKNOWN', certainty: 'heuristic', reason: 'Cần bằng chứng riêng cho kết luận giới hạn/nhân quả; dữ kiện đi kèm chưa tự chứng minh kết luận.', factIds: [], evidence: [{ regionId: region.id, side: document.side, quote: region.text, start: region.start, end: region.end, offsetUnit: 'UTF-16', chapter: region.chapter }], origin });
  return { facts, edges, findings };
}
export function analysisInputs(input: TrainingInput) {
  const documents = (['base', 'source', 'target'] as const).map(side => extractDocument(input[side], side));
  const normalized = Object.fromEntries(documents.map(doc => [doc.side, normalizeDocument(doc)])) as TrainingInput;
  const context = { base: normalized.base, source: `Bản gốc: ${normalized.base}\nPhát biểu cần so sánh: ${normalized.source}`, target: `Bản gốc: ${normalized.base}\nPhát biểu cần so sánh: ${normalized.target}` };
  const describe = (doc: FactDocument) => doc.facts.filter(f => f.provenance.assertion).map(f => `Đối tượng: ${f.subject}; quan hệ: ${f.predicate}; đối tượng tác động: ${f.object ?? 'không nêu'}; giá trị: ${f.value ?? 'không nêu'} ${f.unit ?? ''}; thời gian: ${f.time ?? 'không nêu'}; phạm vi: ${f.scope ?? 'không nêu'}; điều kiện: ${f.condition ?? 'không nêu'}; phủ định: ${f.polarity === 'negative' ? 'có' : 'không'}; giới hạn: ${f.quantifier}.`).join('\n') || doc.text;
  return { documents, copies: { raw: { ...input }, normalized, context, facts: Object.fromEntries(documents.map(doc => [doc.side, describe(doc)])) as TrainingInput } };
}
