import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { NeuralObservation, TrainingInput, TrainingCase, TrainingRelation } from '@converge/shared';
import { analyzeHybrid } from '../../apps/server/src/lab/hybrid/engine.js';
import { inputHash } from '../../apps/server/src/lab/objective.js';
import { loadLabCandidate } from '../arsm-training/candidate.js';
import { loadFrozenGuard } from '../arsm-training/corpus.js';
import { features, predict } from '../arsm-v2/learning.js';
import { scenarios } from './scenarios.js';
import { analysisInputs } from '../../apps/server/src/lab/hybrid/facts.js';
export function representationHashes(input: TrainingInput) {
  const { copies, documents } = analysisInputs(input);
  return { ...Object.fromEntries(Object.entries(copies).map(([key, value]) => [key, inputHash(value)])), clauses: inputHash({ base: '', source: JSON.stringify(documents[1]!.regions.map(r => r.text)), target: JSON.stringify(documents[2]!.regions.map(r => r.text)) }) };
}

export async function observationReader(repo: string) {
  let inferred: { observations: Record<string, NeuralObservation[]> } = { observations: {} };
  try { inferred = JSON.parse(await readFile(resolve(repo, 'experiments/arsm-hybrid/reports/neural.json'), 'utf8')); } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
  const candidate = await loadLabCandidate(repo), registry = JSON.parse(await readFile(resolve(repo, 'experiments/arsm-v2/models/registry.json'), 'utf8'));
  const tfidf = JSON.parse(await readFile(resolve(repo, `experiments/arsm-v2/models/${registry.experimentalHash}.json`), 'utf8'));
  return (input: TrainingInput) => {
    const hash = inputHash(input), representations = representationHashes(input), rows = (inferred.observations[hash] ?? []).filter(row => row.inputHash === hash && (!row.source.startsWith('nli-') || row.analysisHash === representations[row.source.slice(4) as keyof typeof representations])), top = candidate?.predict(input), previous = predict(tfidf.textOnly, features(input, tfidf.vocabulary, false))[0];
    if (top && candidate) rows.push({ inputHash: hash, source: 'trained-model', modelVersion: candidate.version, relation: top.label as TrainingRelation, score: top.score, prediction: top.label });
    if (previous) rows.push({ inputHash: hash, source: 'tfidf', modelVersion: registry.experimentalHash, relation: previous.label as TrainingRelation, score: previous.score, prediction: previous.label, details: { head: 'textOnly', includeRules: false, features: 'TF-IDF plus lexical/edit indicators; semantic rule one-hot disabled' } });
    return rows;
  };
}
export async function buildHybridCorpus(repo: string, task: 'relation' | 'candidate' = 'relation') {
  const guard = await loadFrozenGuard(repo), observe = await observationReader(repo), cases: TrainingCase[] = [], excluded: { id: string; reason: string }[] = [];
  for (const row of scenarios().filter(row => row.split === 'development')) {
    const blocked = guard(row.input, row.id, row.family); if (blocked) { excluded.push({ id: row.id, reason: blocked }); continue; }
    const analysis = analyzeHybrid(row.input, observe(row.input)), fullProof = analysis.fusion.status === 'objective-confirmed', top = analysis.evidence.find(e => e.type === 'trained-model');
    const reviewCandidates = analysis.candidates.filter(c => c.text !== null && c.verification.status === 'UNKNOWN').map(c => ({ id: c.id, text: c.text! }));
    if (task === 'candidate' && !reviewCandidates.length) continue;
    cases.push({ id: row.id, family: row.family, sourceOrigin: 'ai-assisted', input: row.input, inputHash: analysis.inputHash, category: `Văn bản nghiên cứu · Tình huống ${row.id.slice(-2)}`, group: task === 'relation' && fullProof ? 'A' : 'C', priority: analysis.activeLearning.priority + (task === 'candidate' ? 20 : 0), reasons: analysis.activeLearning.reasons, split: parseInt(row.id.slice(-2), 10) % 5 === 0 ? 'validation' : parseInt(row.id.slice(-2), 10) % 5 === 1 ? 'development' : 'train',
      task, reviewCandidates: task === 'candidate' ? reviewCandidates : undefined,
      contentUse: { permitted: true, scope: 'converge-research-training', basis: 'New synthetic research narratives authored for Converge; no private documents. Benchmark narratives excluded from review/training.' },
      verification: { status: task === 'relation' && fullProof ? 'rule-verified' : 'pending-review', scope: task === 'relation' && fullProof ? analysis.fusion.scope : null, relation: task === 'relation' && fullProof ? analysis.fusion.relation : undefined, evidence: fullProof ? [row.input.source, row.input.target] : [], verifierVersion: analysis.version },
      assist: { proposedRelation: row.proposedRelation, relation: analysis.fusion.relation, sourceIntents: ['UNKNOWN'], targetIntents: ['UNKNOWN'], rationale: analysis.fusion.reasons.join(' '), preserve: analysis.graph.facts.map(f => f.evidence.quote), candidates: analysis.candidates.filter(c => c.text !== null).map(c => ({ id: c.id, text: c.text!, verification: c.verification.status })), modelLabel: top?.relation ?? 'UNKNOWN', modelScore: top?.rawScore ?? null, modelVersion: top?.provenance.modelVersion ?? 'unavailable', disagreement: analysis.fusion.disagreements.length > 0, hybrid: analysis } });
  }
  cases.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const queue = cases.filter(row => row.group !== 'A').slice(0, 24).map(row => row.id);
  return { version: `hybrid-${task}-v1`, cases, queue, excluded, dataHash: inputHash({ base: '', source: JSON.stringify(cases), target: task }), counts: Object.fromEntries(['A', 'B', 'C'].map(group => [group, cases.filter(c => c.group === group).length])), humanReviewed: 0 };
}
