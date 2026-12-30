import { createHash } from 'node:crypto';
import { validateContent, contentToText, type DocumentContent } from '@converge/shared';
import { seeds, type Seed } from './cases.js';
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export type Split = 'train' | 'development' | 'calibration' | 'validation' | 'holdout' | 'unseen-generator' | 'adversarial';
export type Sample = Seed & { schemaVersion: 2; family: string; documentFamily: string; templateFamily: string; generatorFamily: string; split: Split; origin: 'synthetic'; annotationStatus: 'pending_review' | 'synthetic_verified_by_rule'; humanReviewed: false; baseDoc: DocumentContent; sourceDoc: DocumentContent; targetDoc: DocumentContent; operations: { side: 'source' | 'target'; kind: 'REPLACE_DOCUMENT'; before: DocumentContent; after: DocumentContent }[]; evidence: string[]; acceptableStrategies: string[]; forbiddenTransformations: string[]; relatedRegions: string[][]; difficulty: string; intentLabelsVerified: false };
const mapping: Record<string, Split> = { capability: 'train', editorial: 'train', quantity: 'train', permission: 'development', policy: 'calibration', timing: 'validation', dependency: 'holdout', richtext: 'holdout', 'unseen-policy': 'unseen-generator', adversarial: 'adversarial' };
const p = (text: string): DocumentContent => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });
function document(text: string, row: Seed) {
  const paragraphs = text.split('\n').map(p);
  if (row.long) paragraphs.splice(1, 0, ...Array.from({ length: 90 }, (_, i) => p(`Phần mô tả bối cảnh ${i + 1}: nhóm ghi chú phương pháp quan sát, cách phân công và giới hạn thu thập thông tin.`)));
  if (row.rich) return validateContent({ type: 'doc', content: [{ type: 'table', content: paragraphs.map(paragraph => ({ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph] }] })) }, { type: 'bulletList', content: [{ type: 'listItem', content: [p('Giữ nguyên định dạng khi đối chiếu.')] }] }] });
  return validateContent({ type: 'doc', content: paragraphs });
}
export function dataset(): Sample[] {
  const generated = seeds.flatMap((seed, i) => [false, true].map(reverse => {
    const source = reverse ? seed.target : seed.source, target = reverse ? seed.source : seed.target;
    const baseDoc = document(seed.base, seed), sourceDoc = document(source, seed), targetDoc = document(target, seed);
    // Same or near-identical pair appearing in another scenario is kept in one split.
    const split = seed.category === 'moc1-probe' ? 'train' : seed.category === 'long-document' ? 'development' : mapping[seed.generator]!;
    const group = seed.category === 'moc1-probe' ? 'CMB2-F006' : seed.category === 'long-document' ? 'CMB2-F011' : seed.id;
    return { ...seed, schemaVersion: 2, id: seed.id + (reverse ? '-reverse' : '-forward'), family: seed.id, documentFamily: group,
      templateFamily: group, generatorFamily: seed.category === 'moc1-probe' ? 'quantity' : seed.category === 'long-document' ? 'permission' : seed.generator,
      source, target, sourceIntents: reverse ? seed.targetIntents : seed.sourceIntents, targetIntents: reverse ? seed.sourceIntents : seed.targetIntents,
      split, origin: 'synthetic', annotationStatus: seed.arithmetic ? 'synthetic_verified_by_rule' : 'pending_review', humanReviewed: false, intentLabelsVerified: false,
      baseDoc, sourceDoc, targetDoc, operations: [{ side: 'source', kind: 'REPLACE_DOCUMENT', before: baseDoc, after: sourceDoc }, { side: 'target', kind: 'REPLACE_DOCUMENT', before: baseDoc, after: targetDoc }],
      evidence: [source, target], acceptableStrategies: seed.relation === 'CONTRADICTORY' || seed.relation === 'UNKNOWN' || seed.relation === 'AMBIGUOUS' ? ['REQUEST_HUMAN_REVIEW'] : ['REVIEW_CANDIDATE'],
      forbiddenTransformations: ['NO_INVENTED_FACTS', 'NO_UNCONFIRMED_DELETION', 'NO_AUTOMATIC_APPLICATION'], relatedRegions: seed.crossRegion ? [['source:0', 'target:0']] : [], difficulty: seed.long || seed.crossRegion || seed.rich ? 'hard' : 'medium',
    } as Sample;
  }));
  const seen = new Set<string>();
  return generated.filter(row => { const key = digest(JSON.stringify([row.baseDoc, row.sourceDoc, row.targetDoc])); if (seen.has(key)) return false; seen.add(key); return true; });
}
const grams = (text: string) => { const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []; return new Set(words.slice(0, -2).map((_, i) => words.slice(i, i + 3).join(' '))); };
export function validateDataset(rows: Sample[]) {
  const seen = new Set<string>(), groups = new Map<string, Split>(), exact = new Map<string, Sample>(), nearDuplicates: { first: string; second: string; similarity: number; crossSplit: boolean }[] = [];
  for (const row of rows) {
    if (row.schemaVersion !== 2 || row.origin !== 'synthetic' || row.humanReviewed !== false || !row.id || !row.documentFamily || !row.operations.length || !row.evidence.length) throw new Error('Invalid CMB2 schema');
    if (seen.has(row.id)) throw new Error('Duplicate sample ID'); seen.add(row.id);
    for (const field of ['documentFamily', 'templateFamily', 'generatorFamily'] as const) {
      const key = field + ':' + row[field]; if (groups.has(key) && groups.get(key) !== row.split) throw new Error('Group leakage: ' + key); groups.set(key, row.split);
    }
    for (const doc of [row.baseDoc, row.sourceDoc, row.targetDoc]) validateContent(doc);
    for (const op of row.operations) if (JSON.stringify(op.before) !== JSON.stringify(row.baseDoc) || JSON.stringify(op.after) !== JSON.stringify(op.side === 'source' ? row.sourceDoc : row.targetDoc)) throw new Error('Operation replay mismatch');
    const signature = digest(JSON.stringify([row.baseDoc, row.sourceDoc, row.targetDoc]));
    if (exact.has(signature) && exact.get(signature)!.split !== row.split) throw new Error('Exact input leakage'); exact.set(signature, row);
    if (row.annotationStatus === 'synthetic_verified_by_rule' && (!row.arithmetic || (row.arithmetic.source === row.arithmetic.target) !== row.arithmetic.equivalent || (row.relation === 'EQUIVALENT') !== row.arithmetic.equivalent)) throw new Error('Arithmetic annotation contradiction');
  }
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    if (rows[i]!.family === rows[j]!.family) continue;
    const a = grams(rows[i]!.source + ' ' + rows[i]!.target), b = grams(rows[j]!.source + ' ' + rows[j]!.target);
    const score = [...a].filter(g => b.has(g)).length / Math.max(1, new Set([...a, ...b]).size);
    if (score >= 0.85) { const entry = { first: rows[i]!.id, second: rows[j]!.id, similarity: score, crossSplit: rows[i]!.split !== rows[j]!.split }; nearDuplicates.push(entry); if (entry.crossSplit) throw new Error('Near duplicate leakage: ' + entry.first + '/' + entry.second); }
  }
  return { total: rows.length, seedNarratives: seeds.length, distinctDocumentGroups: new Set(rows.map(r => r.documentFamily)).size, maximumSymmetricVariantsPerSeed: 2, humanReviewed: 0, bySplit: Object.fromEntries([...new Set(rows.map(r => r.split))].map(split => [split, rows.filter(r => r.split === split).length])), byCategory: Object.fromEntries([...new Set(rows.map(r => r.category))].map(category => [category, rows.filter(r => r.category === category).length])), nearDuplicates,
    longDocumentCases: rows.filter(r => r.long).length, richTextCases: rows.filter(r => r.rich).length, weakLabels: rows.filter(r => r.annotationStatus === 'pending_review').length, arithmeticRuleVerified: rows.filter(r => r.annotationStatus === 'synthetic_verified_by_rule').length };
}
