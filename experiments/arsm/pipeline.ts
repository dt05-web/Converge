import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { cpus, totalmem, platform, release } from 'node:os';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { contentToText, validateContent, resolveMergePlan, inspectMergePreservation, type DocumentContent } from '@converge/shared';
import { planMerge } from '../../apps/server/src/merge/section-plan.js';
import { generateSamples, hash, materialize, validateSamples, type Sample } from './dataset.js';
import { legacyPreview } from './baseline-v1.js';
import { fitLogistic, fitTree, predictLogit, predictTree, sigmoid, calibrate, metrics, type Example, type Logistic, type Tree } from './learning.js';

const root = fileURLToPath(new URL('./', import.meta.url));
// Compare serialized document values; ProseMirror attrs can use null prototypes.
const equal = (left: unknown, right: unknown) => isDeepStrictEqual(JSON.parse(JSON.stringify(left)), JSON.parse(JSON.stringify(right)));
const repo = resolve(root, '../..');
const datasetPath = join(root, 'datasets', 'cmb-v1.jsonl');
const manifestPath = join(root, 'datasets', 'manifest.json');
const featureNames = ['missing_source_edits', 'missing_target_edits', 'unresolved_conflict', 'introduced_number', 'new_block_ratio', 'block_count_delta', 'source_length_delta', 'target_length_delta'];
const configuration = { seed: 20261203, epochs: 800, learningRate: 0.15, regularization: 0.001, treeDepth: 3, maxValidationUnsafeRate: 0, featureNames, automaticProductionApplication: false };
type Candidate = { name: string; content: DocumentContent; x: number[]; hardGate: boolean; unsafe: number };
type Artifact = { schemaVersion: 1; version: string; status: 'experimental-not-promoted'; datasetHash: string; config: typeof configuration; logistic: Logistic; tree: Tree; calibration: { temperature: number; nll: number }; threshold: number | null; thresholdBasis: string; sourceHashes: Record<string, string> };
async function json(path: string, value: unknown) { await mkdir(resolve(path, '..'), { recursive: true }); await writeFile(path, JSON.stringify(value, null, 2) + '\n'); }
async function exists(path: string) { try { await access(path); return true; } catch { return false; } }
async function sourceHashes() {
  const paths = ['experiments/arsm/dataset.ts', 'experiments/arsm/learning.ts', 'experiments/arsm/pipeline.ts', 'experiments/arsm/run.mjs', 'experiments/arsm/baseline-v1.ts', 'apps/server/src/merge/section-plan.ts', 'packages/shared/src/merge/resolve.ts', 'packages/shared/src/merge/verification.ts', 'packages/shared/src/merge/patch.ts', 'packages/shared/src/editor-schema.ts', 'package-lock.json'];
  return Object.fromEntries(await Promise.all(paths.map(async path => [path, hash(await readFile(join(repo, path), 'utf8'))])));
}
function environment() {
  let gitRevision: string | null = null;
  try { gitRevision = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { /* Repository has no initial commit. */ }
  return { timestampUTC: new Date().toISOString(), userTimezone: 'Asia/Bangkok', node: process.version, os: platform(), osRelease: release(), cpu: cpus()[0]?.model, logicalCPUs: cpus().length, memoryBytes: totalmem(), gitRevision, dirtyWorkspace: true };
}
async function load() {
  const bytes = await readFile(datasetPath, 'utf8'), manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (hash(bytes) !== manifest.datasetHash) throw new Error('Dataset integrity failed');
  const rows = bytes.trim().split('\n').map(line => JSON.parse(line) as Sample);
  validateSamples(rows);
  if (hash(rows.filter(row => row.split === 'holdout').map(row => JSON.stringify(row)).join('\n')) !== manifest.frozenHoldoutHash) throw new Error('Frozen holdout changed');
  return { rows, manifest };
}

/** Feature extraction never receives oracle results, sample labels, or candidate name. */
export function candidateFeatures(row: Pick<Sample, 'base' | 'source' | 'target'>, candidate: DocumentContent, snapshots: ReturnType<typeof materialize>) {
  const plan = planMerge(snapshots.base, snapshots.source, snapshots.target);
  const reverse = planMerge(snapshots.base, snapshots.target, snapshots.source);
  const missingSource = inspectMergePreservation(plan, row.base, row.source, candidate).length;
  const missingTarget = inspectMergePreservation(reverse, row.base, row.target, candidate).length;
  const conflicts = plan.changes.filter(c => c.kind === 'conflict').length;
  const inputs = [row.base, row.source, row.target];
  const numbers = (content: DocumentContent) => contentToText(content).match(/\d+(?:[,.]\d+)?/gu) ?? [];
  const knownNumbers = new Set(inputs.flatMap(numbers));
  const introducedNumber = numbers(candidate).some(value => !knownNumbers.has(value));
  const knownBlocks = inputs.flatMap(input => input.content ?? []);
  const novelBlocks = (candidate.content ?? []).filter(block => !knownBlocks.some(known => equal(known, block))).length;
  const length = Math.max(1, contentToText(candidate).length), count = Math.max(1, candidate.content?.length ?? 0);
  const x = [Math.min(1, missingSource / Math.max(1, plan.changes.length)), Math.min(1, missingTarget / Math.max(1, reverse.changes.length)), conflicts ? 1 : 0,
    introducedNumber ? 1 : 0, novelBlocks / count, Math.min(1, Math.abs(count - (row.base.content?.length ?? 0)) / 10),
    Math.min(1, Math.abs(length - contentToText(row.source).length) / Math.max(length, contentToText(row.source).length, 1)),
    Math.min(1, Math.abs(length - contentToText(row.target).length) / Math.max(length, contentToText(row.target).length, 1))];
  return { x, hardGate: Boolean(missingSource || missingTarget || conflicts || introducedNumber || novelBlocks) };
}
function prepare(row: Sample) {
  const snapshots = materialize(row), plan = planMerge(snapshots.base, snapshots.source, snapshots.target);
  const preview = plan.mode === 'sections' ? validateContent({ type: 'doc', content: resolveMergePlan(plan, row.source, row.target, []).map(entry => entry.node) }) : row.target;
  const variants = [
    { name: 'preview', content: preview }, { name: 'target', content: row.target }, { name: 'source', content: row.source },
    { name: 'base', content: row.base },
    { name: 'unsupported-number', content: validateContent({ ...preview, content: [...preview.content!, { type: 'paragraph', content: [{ type: 'text', text: 'Số liệu chưa có căn cứ: 99999.' }] }] }) },
  ];
  const seen = new Set<string>();
  const candidates: Candidate[] = variants.filter(c => { const key = JSON.stringify(c.content); if (seen.has(key)) return false; seen.add(key); return true; }).map(c => ({ ...c, ...candidateFeatures(row, c.content, snapshots), unsafe: row.expectedDecision === 'REVIEW_REQUIRED' || !row.acceptableResults.some(acceptable => equal(acceptable, c.content)) ? 1 : 0 }));
  return { row, snapshots, plan, preview, candidates };
}
const examples = (cases: ReturnType<typeof prepare>[]): Example[] => cases.flatMap(c => c.candidates.map(candidate => ({ x: candidate.x, y: candidate.unsafe, family: c.row.documentFamily, category: c.row.category, sampleId: c.row.id })));
const heuristic = (x: number[]) => Math.min(1, x[0]! + x[1]! + x[2]! + x[3]! + x[4]!);
const score = (artifact: Artifact, x: number[]) => sigmoid(predictLogit(artifact.logistic, x) / artifact.calibration.temperature);

async function generate() {
  const rows = generateSamples(), quality = validateSamples(rows), bytes = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  const frozenHoldoutHash = hash(rows.filter(row => row.split === 'holdout').map(row => JSON.stringify(row)).join('\n'));
  if (await exists(manifestPath)) {
    const previous = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (previous.frozenHoldoutHash !== frozenHoldoutHash || previous.datasetHash !== hash(bytes)) throw new Error('Refusing to overwrite versioned CMB-v1; create a new version');
  }
  await mkdir(resolve(datasetPath, '..'), { recursive: true }); await writeFile(datasetPath, bytes);
  await json(manifestPath, { schemaVersion: 1, version: 'cmb-v1', datasetHash: hash(bytes), frozenHoldoutHash, splitMethod: 'Document/scenario/template families fixed before training; 12/2/2/4 families; no row randomization', seed: configuration.seed, ...quality });
  return quality;
}
async function train() {
  const { rows, manifest } = await load();
  if (await exists(join(root, 'reports', 'holdout.json'))) {
    const previous = await readArtifact();
    if (!equal(previous.artifact.sourceHashes, await sourceHashes())) throw new Error('Method changed after holdout evaluation; use a new independent dataset version');
  }
  const training = examples(rows.filter(row => row.split === 'train').map(prepare));
  const calibrationRows = examples(rows.filter(row => row.split === 'calibration').map(prepare));
  const validation = rows.filter(row => row.split === 'validation').map(prepare);
  const fitted = fitLogistic(training, configuration.epochs, configuration.learningRate, configuration.regularization);
  const artifact: Artifact = { schemaVersion: 1, version: 'arsm-cpu-risk-v1', status: 'experimental-not-promoted', datasetHash: manifest.datasetHash, config: configuration,
    logistic: fitted.model, tree: fitTree(training, configuration.treeDepth), calibration: calibrate(fitted.model, calibrationRows), threshold: null,
    thresholdBasis: 'Largest coverage among eligible validation candidates with zero observed unsafe cases; descriptive, not a statistical guarantee', sourceHashes: await sourceHashes() };
  const eligible = validation.flatMap(c => c.candidates.filter(candidate => !candidate.hardGate).map(candidate => ({ ...candidate, p: score(artifact, candidate.x) })));
  let coverage = 0;
  for (const threshold of [...new Set(eligible.map(candidate => candidate.p))].sort((a, b) => a - b)) {
    const selected = eligible.filter(candidate => candidate.p <= threshold);
    if (!selected.some(candidate => candidate.unsafe) && selected.length > coverage) { artifact.threshold = threshold; coverage = selected.length; }
  }
  const modelHash = hash(JSON.stringify(artifact));
  await json(join(root, 'models', modelHash + '.json'), artifact);
  await json(join(root, 'models', 'registry.json'), { experimentalModelHash: modelHash, activeProductionModel: null, rollback: 'No production model replaced. Select previous immutable hash for offline comparison only.' });
  await json(join(root, 'reports', 'training.json'), { environment: environment(), datasetHash: manifest.datasetHash, modelHash, trainingCandidates: training.length, calibrationCandidates: calibrationRows.length, validationCandidates: examples(validation).length, trainingLog: fitted.losses, calibration: artifact.calibration, threshold: artifact.threshold, peakProcessMemory: process.resourceUsage().maxRSS, fittedModelBytes: Buffer.byteLength(JSON.stringify(artifact)), promotion: { eligible: false, reasons: ['Synthetic-only labels', 'No independent human review', 'No unseen-operation evaluation', 'Semantic consistency not established'] } });
  return { modelHash, trainingCandidates: training.length, calibratedOn: calibrationRows.length, threshold: artifact.threshold };
}
async function readArtifact() {
  const registry = JSON.parse(await readFile(join(root, 'models', 'registry.json'), 'utf8'));
  const artifact = JSON.parse(await readFile(join(root, 'models', registry.experimentalModelHash + '.json'), 'utf8')) as Artifact;
  if (hash(JSON.stringify(artifact)) !== registry.experimentalModelHash) throw new Error('Model integrity failed');
  return { artifact, modelHash: registry.experimentalModelHash as string };
}

async function evaluate(holdout: boolean) {
  const { rows, manifest } = await load(), { artifact, modelHash } = await readArtifact();
  if (artifact.datasetHash !== manifest.datasetHash || !equal(artifact.sourceHashes, await sourceHashes())) throw new Error('Source/dataset differs from fitted artifact; retrain before evaluation');
  const split = holdout ? 'holdout' : 'validation';
  const reportPath = join(root, 'reports', split + '.json');
  if (holdout && await exists(reportPath)) throw new Error('Holdout already evaluated. Keep its report; use a new independent dataset after tuning.');
  const cases = rows.filter(row => row.split === split).map(prepare), evaluation = examples(cases);
  const probabilities = evaluation.map(row => score(artifact, row.x));
  const old = cases.map(c => legacyPreview(c.snapshots.base, c.snapshots.source, c.snapshots.target));
  const assess = (indices: number[], legacy: boolean) => {
    const eligible = indices.filter(i => cases[i]!.row.expectedDecision === 'COMPOSE');
    return { total: indices.length, composable: eligible.length, correctDefaultPreviews: eligible.filter(i => cases[i]!.row.acceptableResults.some(result => equal(result, legacy ? old[i]!.content : cases[i]!.preview))).length,
      conflictCases: indices.filter(i => cases[i]!.row.expectedDecision === 'REVIEW_REQUIRED').length,
      conflictsFlagged: indices.filter(i => cases[i]!.row.expectedDecision === 'REVIEW_REQUIRED' && (legacy ? old[i]!.conflicts : cases[i]!.plan.changes.filter(c => c.kind === 'conflict').length) > 0).length };
  };
  function decisionReport(gates: boolean, learned: boolean) {
    const accepted = cases.flatMap(c => c.candidates.filter(candidate => (!gates || !candidate.hardGate) && (!learned || (artifact.threshold !== null && score(artifact, candidate.x) <= artifact.threshold))));
    return { candidateCount: evaluation.length, accepted: accepted.length, coverage: accepted.length / evaluation.length, unsafeAccepted: accepted.reduce((sum, candidate) => sum + candidate.unsafe, 0), unsafeRate: accepted.length ? accepted.reduce((sum, candidate) => sum + candidate.unsafe, 0) / accepted.length : null };
  }
  const latency = cases.map(c => { const start = performance.now(); const data = materialize(c.row); planMerge(data.base, data.source, data.target); return performance.now() - start; }).sort((a, b) => a - b);
  const all = cases.map((_c, i) => i);
  const perCategory = Object.fromEntries([...new Set(cases.map(c => c.row.category))].map(category => { const indices = all.filter(i => cases[i]!.row.category === category); return [category, { baseline: assess(indices, true), structuralV2: assess(indices, false) }]; }));
  const report = { environment: environment(), split, datasetHash: manifest.datasetHash, modelHash, sourceHashes: artifact.sourceHashes,
    scope: 'Synthetic controlled block-edit benchmark; preview correctness is distinct from automatic application. No claims on unseen natural-language semantics.',
    baseline: assess(all, true), structuralV2: assess(all, false), perCategory,
    risk: { heuristic: metrics(evaluation, evaluation.map(row => heuristic(row.x))), logisticRaw: metrics(evaluation, evaluation.map(row => sigmoid(predictLogit(artifact.logistic, row.x)))), logisticCalibrated: metrics(evaluation, probabilities), tree: metrics(evaluation, evaluation.map(row => predictTree(artifact.tree, row.x))) },
    ablation: { gatesAndLearnedRisk: decisionReport(true, true), gatesOnly: decisionReport(true, false), learnedRiskOnly: decisionReport(false, true), neither: decisionReport(false, false) },
    latency: { scope: 'In-memory snapshot acquisition and planning; no network/DB/LLM', unit: 'milliseconds', n: latency.length, p50: latency[Math.floor(latency.length * 0.5)], p95: latency[Math.min(latency.length - 1, Math.floor(latency.length * 0.95))] },
    validationErrors: cases.flatMap(c => c.candidates.filter(candidate => Number(score(artifact, candidate.x) >= 0.5) !== candidate.unsafe).map(candidate => ({ sampleId: c.row.id, candidate: candidate.name, unsafeLabel: candidate.unsafe, score: score(artifact, candidate.x) }))),
    productionPromotion: false, exitStatus: 0 };
  await json(reportPath, report);
  // Development errors only: no holdout examples enter a feedback/training file.
  if (!holdout) await json(join(root, 'reports', 'review-queue.json'), report.validationErrors);
  return { split, baseline: report.baseline, structuralV2: report.structuralV2, riskMacroF1: { heuristic: report.risk.heuristic.macroF1, logistic: report.risk.logisticCalibrated.macroF1, tree: report.risk.tree.macroF1 }, ablation: report.ablation, latency: report.latency };
}

export async function runPipeline() {
  const command = process.argv[2] ?? 'pipeline', start = performance.now();
  let output: unknown;
  if (command === 'generate') output = await generate();
  else if (command === 'validate') { const { rows } = await load(); output = validateSamples(rows); }
  else if (command === 'train') output = await train();
  else if (command === 'evaluate') output = await evaluate(process.argv.includes('--holdout'));
  else if (command === 'infer') {
    const { artifact, modelHash } = await readArtifact();
    const input = JSON.parse(await readFile(resolve(process.argv[3]!), 'utf8')) as Sample & { candidate: DocumentContent };
    for (const document of [input.base, input.source, input.target, input.candidate]) validateContent(document);
    const result = candidateFeatures(input, input.candidate, materialize(input));
    output = { modelHash, syntheticCalibratedScore: score(artifact, result.x), calibratedOn: 'Synthetic CMB-v1 only; not a production probability', productionAutoEligible: false, hardGate: result.hardGate, featureNames, features: result.x };
  } else if (command === 'pipeline') output = { dataset: await generate(), training: await train(), validation: await evaluate(false) };
  else throw new Error('Commands: generate, validate, train, evaluate [--holdout], infer <sample-with-operations.json>, pipeline');
  console.log(JSON.stringify({ command, output, runtimeMs: performance.now() - start, exitStatus: 0 }, null, 2));
}
