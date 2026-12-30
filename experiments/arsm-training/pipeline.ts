import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { createHash, verify, randomUUID } from 'node:crypto';
import { cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { TRAINING_RELATIONS, TRAINING_INTENTS, type TrainingInput, type TrainingRelation } from '@converge/shared';
import { buildCorpus, loadFrozenGuard } from './corpus.js';
import { objectiveVerification, inputHash } from '../../apps/server/src/lab/objective.js';
import { researchAnalysis } from '../../apps/server/src/lab/semantic-research.js';
import { vocabulary, features, fitHeads, predict } from '../arsm-v2/learning.js';
import { classification } from '../arsm-v2/metrics.js';
import { hybridFeatures as hybrid } from './research-features.js';

const root = fileURLToPath(new URL('./', import.meta.url)), repo = resolve(root, '../..');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const path = (name: string) => join(root, name);
const args = process.argv.slice(2), option = (name: string) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
async function save(name: string, value: unknown) { const target = path(name); await mkdir(resolve(target, '..'), { recursive: true }); await writeFile(target, JSON.stringify(value, null, 2) + '\n'); }
type Confirmed = { id: string; family: string; split: 'train' | 'development' | 'validation'; input: TrainingInput; inputHash: string; contentUse: { permitted: boolean; scope: string; basis: string }; relation: TrainingRelation; origin: 'rule-verified' | 'human-reviewed'; reviewers: { id: string; submittedAt: string }[]; label?: { sourceIntents: string[]; targetIntents: string[] }; intentLabelsVerified: boolean };
export function verifyTrainingBundle(bundle: any, trustedPublicKey: string) {
  if (!bundle || bundle.payload?.version !== 1 || bundle.publicKey !== trustedPublicKey || !verify(null, Buffer.from(JSON.stringify(bundle.payload)), trustedPublicKey, Buffer.from(bundle.signature ?? '', 'base64'))) throw new Error('Training export signature / trusted key invalid');
  return bundle.payload.records as Confirmed[];
}
async function records() {
  const file = option('--bundle'), key = option('--trust-key');
  let rows: Confirmed[];
  if (file) {
    if (!key) throw new Error('Signed human labels require --trust-key <public-key.pem> from the project owner');
    rows = verifyTrainingBundle(JSON.parse(await readFile(resolve(file), 'utf8')), await readFile(resolve(key), 'utf8'));
  } else {
    const corpus = await buildCorpus(repo);
    rows = corpus.cases.filter(c => c.group === 'A').map(c => ({ id: c.id, family: c.family, split: c.split, input: c.input, inputHash: c.inputHash, contentUse: c.contentUse, relation: c.verification.relation!, origin: 'rule-verified', reviewers: [], intentLabelsVerified: false }));
  }
  const protect = await loadFrozenGuard(repo), seen = new Set<string>(), groups = new Map<string, string>(), accepted: Confirmed[] = [];
  for (const row of rows) {
    if (!row.input || Object.values(row.input).some(text => typeof text !== 'string' || text.length > 24000) || !TRAINING_RELATIONS.includes(row.relation) || !['train', 'development', 'validation'].includes(row.split) || row.inputHash !== inputHash(row.input)) throw new Error('Invalid confirmed sample schema/hash');
    if (row.contentUse?.permitted !== true || row.contentUse.scope !== 'converge-research-training' || !row.contentUse.basis) throw new Error('Content use for research/training is not documented');
    const blocked = protect(row.input, row.id, row.family); if (blocked) throw new Error(blocked);
    if (groups.has(row.family) && groups.get(row.family) !== row.split) throw new Error('Document family leakage'); groups.set(row.family, row.split);
    if (row.origin === 'rule-verified') { const proof = objectiveVerification(row.input); if (proof.status !== 'rule-verified' || proof.relation !== row.relation) throw new Error('Independent rule verification failed'); }
    else if (row.origin === 'human-reviewed') {
      if (!file || new Set(row.reviewers.map(r => r.id)).size < 2 || row.reviewers.some(r => !r.submittedAt) || (row.label && [...row.label.sourceIntents, ...row.label.targetIntents].some(label => !(TRAINING_INTENTS as readonly string[]).includes(label)))) throw new Error('Human labels lack two signed reviewer records');
    } else throw new Error('Pending / AI-only labels cannot enter confirmed training');
    const normalized = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
    const key = JSON.stringify([normalized(row.input.base), [row.input.source, row.input.target].map(normalized).sort()]); if (seen.has(key)) continue; seen.add(key); accepted.push(row);
  }
  return accepted;
}
async function train() {
  const start = performance.now(), rows = await records();
  const train = rows.filter(r => r.split === 'train'), dev = rows.filter(r => r.split === 'development'), validation = rows.filter(r => r.split === 'validation');
  if (train.length < 8 || !dev.length || !validation.length || new Set(train.map(r => r.relation)).size < 2) throw new Error('Need >=8 confirmed train samples, two classes and independent development/validation groups');
  const vocab = vocabulary(train.map(r => r.input));
  const trials = [120, 240].map(epochs => {
    const fitted = fitHeads(train.map(r => hybrid(r.input, vocab)), train.map(r => [r.relation]), [...TRAINING_RELATIONS], epochs);
    const prediction = dev.map(r => predict(fitted.heads, hybrid(r.input, vocab))[0]?.label ?? 'UNKNOWN');
    return { epochs, fitted, metrics: classification(dev.map(r => r.relation), prediction, [...TRAINING_RELATIONS]) };
  });
  const best = trials.slice().sort((a, b) => b.metrics.macroF1 - a.metrics.macroF1 || a.epochs - b.epochs)[0]!;
  const intentRows = train.filter(row => row.origin === 'human-reviewed' && row.intentLabelsVerified && row.label).flatMap(row => [
    { input: { base: row.input.base, source: row.input.base, target: row.input.source }, labels: row.label!.sourceIntents },
    { input: { base: row.input.base, source: row.input.base, target: row.input.target }, labels: row.label!.targetIntents },
  ]);
  const intentFit = intentRows.length >= 4 ? fitHeads(intentRows.map(row => hybrid(row.input, vocab)), intentRows.map(row => row.labels), [...TRAINING_INTENTS], best.epochs) : { heads: {}, losses: {} };
  const predecessorRegistry = JSON.parse(await readFile(resolve(repo, 'experiments/arsm-v2/models/registry.json'), 'utf8'));
  const predecessor = JSON.parse(await readFile(resolve(repo, `experiments/arsm-v2/models/${predecessorRegistry.experimentalHash}.json`), 'utf8'));
  const sourceFiles = ['experiments/arsm-training/corpus.ts', 'experiments/arsm-training/pipeline.ts', 'experiments/arsm-training/research-features.ts', 'apps/server/src/lab/objective.ts', 'apps/server/src/lab/semantic-research.ts', 'experiments/arsm-v2/learning.ts', 'experiments/arsm/learning.ts'];
  const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, hash(await readFile(resolve(repo, file), 'utf8'))])));
  const artifact = { version: 'lab-hybrid-ovr-v1', vocabulary: vocab, heads: best.fitted.heads, intentHeads: intentFit.heads, config: { epochs: best.epochs, learningRate: 0.2, l2: 0.003, maxTrials: 2 }, datasetHash: hash(JSON.stringify(rows)), sourceHashes, predecessor: predecessorRegistry.experimentalHash, status: 'candidate-not-promoted', intentTraining: { humanEditCount: intentRows.length, fittedLabels: Object.keys(intentFit.heads), reason: intentRows.length < 4 ? 'Need >=4 signed human-labeled edits; no intent training fabricated' : 'Only labels with positive and negative examples receive trained heads' } };
  const modelHash = hash(JSON.stringify(artifact)), id = new Date().toISOString().replace(/[:.]/gu, '-') + '-' + randomUUID().slice(0, 8);
  const reports = [dev, validation].map((subset, i) => {
    const prediction = subset.map(r => predict(best.fitted.heads, hybrid(r.input, vocab))[0]?.label ?? 'UNKNOWN');
    const previous = subset.map(r => predict(predecessor.semantic, features(r.input, predecessor.vocabulary))[0]?.label ?? 'UNKNOWN');
    const rules = subset.map(r => objectiveVerification(r.input).relation ?? researchAnalysis(r.input).relation);
    return { split: i ? 'validation' : 'development', cases: subset.length, current: classification(subset.map(r => r.relation), prediction, [...TRAINING_RELATIONS]), predecessor: classification(subset.map(r => r.relation), previous, [...TRAINING_RELATIONS]), rules: classification(subset.map(r => r.relation), rules, [...TRAINING_RELATIONS]), errors: subset.flatMap((r, j) => prediction[j] !== r.relation ? [{ id: r.id, family: r.family, expected: r.relation, predicted: prediction[j], reason: 'confirmed-label disagreement' }] : []) };
  });
  const report = { kind: 'arsm-training-run', version: 1, id, modelHash, datasetHash: artifact.datasetHash, config: artifact.config, total: rows.length, train: train.length, humanReviewed: rows.filter(r => r.origin === 'human-reviewed').length, ruleVerified: rows.filter(r => r.origin === 'rule-verified').length, reports, losses: best.fitted.losses, intentTraining: artifact.intentTraining, intentLosses: intentFit.losses,
    environment: { node: process.version, os: platform(), release: release(), cpu: cpus()[0]?.model, gitRevision: null, timestampUTC: new Date().toISOString(), maxRSS: process.resourceUsage().maxRSS }, runtimeMs: performance.now() - start, productionPromotion: false,
    promotionReasons: ['No independent new frozen human-authored benchmark', 'Objective templates can be correlated across splits', 'Model must add value beyond verified rules; not assumed'], activeProductionModel: null };
  await save(`models/${modelHash}.json`, artifact); await save(`runs/${id}/report.json`, report); await save(`runs/${id}/confirmed-data.json`, rows);
  let history: any[] = []; try { history = JSON.parse(await readFile(path('models/history.json'), 'utf8')); } catch { /* first run */ }
  history.push({ id, modelHash, datasetHash: artifact.datasetHash, timestampUTC: report.environment.timestampUTC, promotion: false });
  await save('models/history.json', history); await save('models/registry.json', { candidate: modelHash, activeProductionModel: null });
  const next = await buildCorpus(repo), confirmedHashes = new Set(rows.map(row => row.inputHash)), nextFamilies = new Set<string>();
  const ranked = next.cases.filter(c => c.group !== 'A' && !confirmedHashes.has(c.inputHash)).map(sample => {
    const top = predict(best.fitted.heads, hybrid(sample.input, vocab))[0];
    return { sample, priority: sample.priority + (top && top.label !== sample.assist.modelLabel ? 15 : 0) + (!top || top.score < 0.5 ? 10 : 0) };
  }).sort((a, b) => b.priority - a.priority || a.sample.id.localeCompare(b.sample.id));
  const nextBatch = [];
  for (const { sample, priority } of ranked) if (!nextFamilies.has(sample.family) && nextBatch.length < 24) { nextFamilies.add(sample.family); const { assist, ...safe } = sample; nextBatch.push({ ...safe, priority }); }
  await save(`runs/${id}/next-annotation-batch.json`, nextBatch);
  return { id, modelHash, total: rows.length, humanReviewed: report.humanReviewed, ruleVerified: report.ruleVerified, reports: reports.map(r => ({ split: r.split, cases: r.cases, currentMacroF1: r.current.macroF1, previousMacroF1: r.predecessor.macroF1, rulesMacroF1: r.rules.macroF1 })), productionPromotion: false };
}
export async function run() {
  const command = args[0] ?? 'prepare'; let result;
  if (command === 'prepare') { const corpus = await buildCorpus(repo); await save('datasets/corpus.json', corpus); await save('datasets/priority-batch.json', corpus.cases.filter(sample => corpus.queue.includes(sample.id)).map(({ assist, ...safe }) => safe)); await save('datasets/manifest.json', { version: corpus.version, hash: corpus.dataHash, counts: corpus.counts, total: corpus.cases.length, queue: corpus.queue, excluded: corpus.excluded, humanReviewed: 0 }); result = { counts: corpus.counts, total: corpus.cases.length, queue: corpus.queue.length, excluded: corpus.excluded.length }; }
  else if (command === 'validate') result = { accepted: (await records()).length };
  else if (command === 'train') result = await train();
  else throw new Error('Commands: prepare, validate [--bundle ... --trust-key ...], train [--bundle ... --trust-key ...]');
  console.log(JSON.stringify({ command, result, exitStatus: 0 }, null, 2));
}
