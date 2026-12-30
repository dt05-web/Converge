import { tokens, similarity, compareRegions, type Relation } from '../../apps/server/src/merge/semantic.js';
import { fitLogistic, predictLogit, sigmoid, type Logistic } from '../arsm/learning.js';
export const relations: Relation[] = ['EQUIVALENT', 'COMPLEMENTARY', 'INDEPENDENT', 'REDUNDANT', 'CONTRADICTORY', 'PARTIALLY_COMPATIBLE', 'AMBIGUOUS', 'UNKNOWN'];
export type TextExample = { base: string; source: string; target: string };
const bag = (input: TextExample) => [...tokens(input.source).map(w => 's:' + w), ...tokens(input.target).map(w => 't:' + w), ...tokens(input.base).map(w => 'b:' + w)];
export function vocabulary(rows: TextExample[]) {
  const count = new Map<string, number>();
  rows.forEach(row => new Set(bag(row)).forEach(word => count.set(word, (count.get(word) ?? 0) + 1)));
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 280).map(([word, n]) => ({ word, idf: 1 + Math.log((rows.length + 1) / (n + 1)) }));
}
export function features(input: TextExample, vocab: ReturnType<typeof vocabulary>, includeRules = true) {
  const words = bag(input), counts = new Map<string, number>(); words.forEach(w => counts.set(w, (counts.get(w) ?? 0) + 1));
  const text = vocab.map(v => (counts.get(v.word) ?? 0) * v.idf), length = Math.hypot(...text) || 1;
  const a = input.source, b = input.target;
  const result = compareRegions({ id: 's', text: a, path: [], type: 'paragraph' }, { id: 't', text: b, path: [], type: 'paragraph' });
  return [...text.map(value => value / length), similarity(a, b), Math.min(1, Math.abs(a.length - b.length) / Math.max(1, a.length, b.length)), ...relations.map(label => includeRules && result.relation === label ? 1 : 0),
    Number(!a.trim()), Number(!b.trim()), Number(a.includes(input.base) && a.length > input.base.length), Number(b.includes(input.base) && b.length > input.base.length), Number(a.match(/\d+/gu)?.join() !== input.base.match(/\d+/gu)?.join()), Number(b.match(/\d+/gu)?.join() !== input.base.match(/\d+/gu)?.join())];
}
export function fitHeads(x: number[][], labels: string[][], classes: string[], epochs: number) {
  const heads: Record<string, Logistic> = {}, losses: Record<string, { epoch: number; loss: number }[]> = {};
  for (const label of classes) {
    const examples = x.map((row, i) => ({ x: row, y: labels[i]!.includes(label) ? 1 : 0, family: '', category: '', sampleId: '' }));
    if (new Set(examples.map(e => e.y)).size < 2) continue; // Absent labels must abstain, never fabricate a trained head.
    const fitted = fitLogistic(examples, epochs, 0.2, 0.003); heads[label] = fitted.model; losses[label] = fitted.losses;
  }
  return { heads, losses };
}
export function predict(heads: Record<string, Logistic>, x: number[]) { return Object.entries(heads).map(([label, model]) => ({ label, score: sigmoid(predictLogit(model, x)) })).sort((a, b) => b.score - a.score); }
