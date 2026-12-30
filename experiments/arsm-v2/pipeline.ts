import { readFile, writeFile, mkdir, readdir, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { platform, release, cpus, totalmem } from 'node:os';
import { dataset, validateDataset, digest, type Sample, type Split } from './dataset.js';
import { classification, riskMetrics } from './metrics.js';
import { vocabulary, features, fitHeads, predict, relations } from './learning.js';
import { compareRegions, dependencyGraph, verifySemanticCandidate, intentHypotheses, analyzeSemanticMerge, type Intent } from '../../apps/server/src/merge/semantic.js';
import { generateSamples, materialize } from '../arsm/dataset.js';
import { candidateFeatures } from '../arsm/pipeline.js';
import { predictLogit, predictTree, sigmoid } from '../arsm/learning.js';
import { planMerge } from '../../apps/server/src/merge/section-plan.js';
import { resolveMergePlan, validateContent, type DocumentContent } from '@converge/shared';

const root = fileURLToPath(new URL('./', import.meta.url)), repo = resolve(root, '../..');
const path = (name: string) => join(root, name);
async function save(name: string, value: unknown) { await mkdir(resolve(path(name), '..'), { recursive: true }); await writeFile(path(name), JSON.stringify(value, null, 2) + '\n'); }
async function exists(name: string) { try { await access(path(name)); return true; } catch { return false; } }
const env = () => ({ timestampUTC: new Date().toISOString(), node: process.version, os: platform(), release: release(), cpu: cpus()[0]?.model, memoryBytes: totalmem(), gitRevision: null, dirtyWorkspace: true });
const intentLabels: Intent[] = ['ADD_INFORMATION', 'REMOVE_INFORMATION', 'REPHRASE', 'UPDATE_VALUE', 'CORRECT_FACT', 'CLARIFY', 'EXPAND', 'SUMMARIZE', 'CHANGE_OPINION', 'CHANGE_REQUIREMENT', 'CHANGE_CONSTRAINT', 'MOVE_CONTENT', 'RESTRUCTURE', 'CHANGE_FORMAT', 'UNKNOWN'];
async function hashes() {
  const files = ['experiments/arsm-v2/cases.ts', 'experiments/arsm-v2/dataset.ts', 'experiments/arsm-v2/learning.ts', 'experiments/arsm-v2/metrics.ts', 'experiments/arsm-v2/pipeline.ts', 'experiments/arsm-v2/moc1-evaluate.py', 'apps/server/src/merge/semantic.ts', 'experiments/arsm/learning.ts', 'package-lock.json'];
  return Object.fromEntries(await Promise.all(files.map(async file => [file, digest(await readFile(join(repo, file), 'utf8'))])));
}
async function audit() {
  const oldRoot = join(repo, 'experiments', 'arsm'), oldHashes: Record<string, string> = {};
  async function walk(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.runtime' || entry.name === 'runs') continue;
      const file = join(directory, entry.name); if (entry.isDirectory()) await walk(file); else oldHashes[file.slice(repo.length + 1)] = digest(await readFile(file, 'utf8'));
    }
  }
  await walk(oldRoot);
  const oldReport = JSON.parse(await readFile(join(oldRoot, 'reports/holdout.json'), 'utf8'));
  const oldModel = JSON.parse(await readFile(join(oldRoot, 'models', oldReport.modelHash + '.json'), 'utf8'));
  const all = generateSamples().filter(row => row.split === 'holdout');
  const y: number[] = [], scores: Record<string, number[]> = { heuristic: [], logisticRaw: [], logisticCalibrated: [], tree: [] };
  for (const row of all) {
    const snapshots = materialize(row), plan = planMerge(snapshots.base, snapshots.source, snapshots.target);
    const preview = plan.mode === 'sections' ? validateContent({ type: 'doc', content: resolveMergePlan(plan, row.source, row.target, []).map(e => e.node) }) : row.target;
    const candidates = [preview, row.target, row.source, row.base, validateContent({ ...preview, content: [...preview.content!, { type: 'paragraph', content: [{ type: 'text', text: 'Số liệu chưa có căn cứ: 99999.' }] }] })];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const key = JSON.stringify(candidate); if (seen.has(key)) continue; seen.add(key);
      y.push(row.expectedDecision === 'REVIEW_REQUIRED' || !row.acceptableResults.some(result => JSON.stringify(result) === key) ? 1 : 0);
      const { x } = candidateFeatures(row, candidate, snapshots);
      scores.heuristic!.push(Math.min(1, x[0]! + x[1]! + x[2]! + x[3]! + x[4]!));
      scores.logisticRaw!.push(sigmoid(predictLogit(oldModel.logistic, x)));
      scores.logisticCalibrated!.push(sigmoid(predictLogit(oldModel.logistic, x) / oldModel.calibration.temperature));
      scores.tree!.push(predictTree(oldModel.tree, x));
    }
  }
  const recalculated = Object.fromEntries(Object.entries(scores).map(([model, values]) => [model, riskMetrics(y, values)]));
  await save('reports/v1-metrics-audit.json', { environment: env(), preservedV1Files: oldHashes, purpose: 'Audit only; no training, threshold selection or tuning on CMB-v1 holdout', candidateCount: y.length, unsafe: y.reduce((a, b) => a + b, 0), recalculated,
    differences: 'Original plot used where=post while the reported AURC uses right-end group risk; endpoint x=1 can be hidden on plot border. New figure shows whole tied groups, markers and explicit endpoint. AveragePrecision is step PR area, not trapezoidal AUPRC.',
    levels: { candidate: '120 correlated candidates', mergeCase: 32, documentFamilies: 4, productionAutoMergeRate: 'not measured' } });
  return { n: y.length, unsafe: y.reduce((a, b) => a + b, 0), endpoints: Object.fromEntries(Object.entries(recalculated).map(([model, metrics]) => [model, metrics.curve.at(-1)])) };
}
async function prepare() {
  const rows = dataset(), quality = validateDataset(rows), bytes = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  const manifest = { version: 'cmb-v2-pilot', dataHash: digest(bytes), frozenHash: digest(rows.filter(r => ['holdout', 'unseen-generator', 'adversarial'].includes(r.split)).map(r => JSON.stringify(r)).join('\n')), quality,
    splitMethod: 'Generator families held together; symmetric variants and near-duplicates grouped. Numeric normalization probe shares its original family in train. No private documents.', maxDevelopmentRounds: 5 };
  if (await exists('datasets/manifest.json')) {
    const previous = JSON.parse(await readFile(path('datasets/manifest.json'), 'utf8'));
    if (previous.dataHash !== manifest.dataHash) throw new Error('Refusing to overwrite versioned pilot; create new dataset version');
  }
  await mkdir(path('datasets'), { recursive: true }); await writeFile(path('datasets/cmb-v2.jsonl'), bytes); await save('datasets/manifest.json', manifest);
  const queue = rows.filter(row => row.annotationStatus === 'pending_review' && !['holdout', 'unseen-generator', 'adversarial'].includes(row.split)).map(row => ({ id: row.id, split: row.split, base: row.base, source: row.source, target: row.target, proposedRelation: row.relation, status: 'pending_review', reviewers: [{ name: null, relation: null, sourceIntent: [], targetIntent: [], rationale: '' }, { name: null, relation: null, sourceIntent: [], targetIntent: [], rationale: '' }], acceptableResults: row.acceptable ?? [], origin: row.origin }));
  await save('annotations/development-queue.json', queue);
  await save('annotations/guide.json', { version: 1, instructions: ['Gán nhãn độc lập bởi hai người; không xem model prediction trước.', 'Intent chỉ là giả thuyết. Chọn UNKNOWN khi thiếu căn cứ.', 'Phân biệt mâu thuẫn với khác phạm vi, thời điểm, đối tượng.', 'Ghi bằng chứng, các đáp án chấp nhận và lý do không tự động ghép.', 'Không dùng frozen evaluation rows để phát triển hoặc huấn luyện.', 'Giữ bất đồng nhãn; người thứ ba phân xử trước khi gọi human-reviewed.'], humanReviewed: 0 });
  return quality;
}
async function load() {
  const bytes = await readFile(path('datasets/cmb-v2.jsonl'), 'utf8'), manifest = JSON.parse(await readFile(path('datasets/manifest.json'), 'utf8'));
  if (digest(bytes) !== manifest.dataHash) throw new Error('Dataset hash mismatch');
  const rows = bytes.trim().split('\n').map(line => JSON.parse(line) as Sample); validateDataset(rows); return { rows, manifest };
}
function input(row: Sample) { return { base: row.base, source: row.source, target: row.target }; }
function rule(row: Sample) { return compareRegions({ id: 'source', text: row.source, path: [], type: 'paragraph' }, { id: 'target', text: row.target, path: [], type: 'paragraph' }).relation; }
const coarse = (label: string) => ['EQUIVALENT', 'REDUNDANT'].includes(label) ? 'SAME' : ['COMPLEMENTARY', 'INDEPENDENT'].includes(label) ? 'COMPOSE' : ['CONTRADICTORY', 'PARTIALLY_COMPATIBLE', 'AMBIGUOUS'].includes(label) ? 'REVIEW' : 'UNKNOWN';
async function train() {
  if (await exists('reports/final-evaluation.json')) throw new Error('Method frozen after final evaluation; use a new independent dataset for further tuning');
  const { rows, manifest } = await load(), training = rows.filter(r => r.split === 'train'), development = rows.filter(r => r.split === 'development');
  const vocab = vocabulary(training.map(input)), trials = [];
  for (const epochs of [180, 360]) {
    const semantic = fitHeads(training.map(row => features(input(row), vocab)), training.map(row => [row.relation]), relations, epochs);
    const predicted = development.map(row => predict(semantic.heads, features(input(row), vocab))[0]?.label ?? 'UNKNOWN');
    trials.push({ epochs, semantic, dev: classification(development.map(r => r.relation), predicted, relations) });
  }
  const selected = trials.slice().sort((a, b) => b.dev.macroF1 - a.dev.macroF1 || a.epochs - b.epochs)[0]!;
  const intentTraining = training.flatMap(row => [{ ...input(row), source: row.base, target: row.source, labels: row.sourceIntents }, { ...input(row), source: row.base, target: row.target, labels: row.targetIntents }]);
  const intent = fitHeads(intentTraining.map(row => features(row, vocab)), intentTraining.map(row => row.labels), intentLabels, selected.epochs);
  const textOnly = fitHeads(training.map(row => features(input(row), vocab, false)), training.map(row => [row.relation]), relations, selected.epochs);
  const calibration = rows.filter(r => r.split === 'calibration'), validation = rows.filter(r => r.split === 'validation');
  let threshold = 1;
  for (const cutoff of [0.35, 0.5, 0.65, 0.8, 0.95]) {
    const accepted = calibration.map(row => ({ row, guess: predict(selected.semantic.heads, features(input(row), vocab))[0] })).filter(item => item.guess && item.guess.score >= cutoff);
    if (accepted.length && !accepted.some(item => coarse(item.guess!.label) === 'COMPOSE' && ['REVIEW', 'UNKNOWN'].includes(coarse(item.row.relation)))) { threshold = cutoff; break; }
  }
  const artifact = { version: 'arsm-v2-cpu-weak-label-pilot', status: 'experimental-not-promoted', dataHash: manifest.dataHash, sourceHashes: await hashes(), vocabulary: vocab,
    semantic: selected.semantic.heads, textOnly: textOnly.heads, intent: intent.heads, threshold, scoreMeaning: 'Uncalibrated OVR logistic scores; abstention cutoff from synthetic calibration only', epochs: selected.epochs, noProductionApplication: true };
  const modelHash = digest(JSON.stringify(artifact)); await save(`models/${modelHash}.json`, artifact);
  await save('models/registry.json', { experimentalHash: modelHash, activeProductionModel: null, predecessor: '../arsm/models/registry.json' });
  await save('reports/training.json', { environment: env(), dataHash: manifest.dataHash, modelHash, trials: trials.map(t => ({ epochs: t.epochs, development: t.dev, losses: t.semantic.losses })), selectedEpochs: selected.epochs, intentLosses: intent.losses, threshold, validationSize: validation.length, trainingSize: training.length,
    limitations: ['Weak synthetic labels; pending human review', 'Scores not calibrated probabilities', 'No pretrained model, API or LLM fine-tuning'], promotion: false, maxRSS: process.resourceUsage().maxRSS });
  return { modelHash, trainingSize: training.length, epochs: selected.epochs, threshold };
}
async function artifact() {
  const registry = JSON.parse(await readFile(path('models/registry.json'), 'utf8')), model = JSON.parse(await readFile(path(`models/${registry.experimentalHash}.json`), 'utf8'));
  if (digest(JSON.stringify(model)) !== registry.experimentalHash || JSON.stringify(model.sourceHashes) !== JSON.stringify(await hashes())) throw new Error('Model/source integrity mismatch');
  return { model, modelHash: registry.experimentalHash };
}
function intentScore(rows: Sample[], heads: Parameters<typeof predict>[0], vocab: ReturnType<typeof vocabulary>) {
  const edits = rows.flatMap(row => [{ text: { base: row.base, source: row.base, target: row.source }, labels: row.sourceIntents }, { text: { base: row.base, source: row.base, target: row.target }, labels: row.targetIntents }]);
  const predictions = edits.map(edit => { const ranked = predict(heads, features(edit.text, vocab)); const labels = ranked.filter(p => p.score >= 0.5).map(p => p.label); return labels.length ? labels : ['UNKNOWN']; });
  const perClass = Object.fromEntries(intentLabels.map(label => {
    const tp = edits.filter((edit, i) => edit.labels.includes(label) && predictions[i]!.includes(label)).length, fp = edits.filter((edit, i) => !edit.labels.includes(label) && predictions[i]!.includes(label)).length, fn = edits.filter((edit, i) => edit.labels.includes(label) && !predictions[i]!.includes(label)).length;
    return [label, { support: tp + fn, precision: tp / Math.max(1, tp + fp), recall: tp / Math.max(1, tp + fn), f1: 2 * tp / Math.max(1, 2 * tp + fp + fn), trained: Boolean(heads[label]) }];
  }));
  return { editCount: edits.length, macroF1All15: Object.values(perClass).reduce((s, c) => s + c.f1, 0) / intentLabels.length, perClass, scope: 'Agreement with unverified synthetic intent hypotheses' };
}
async function evaluate(final: boolean) {
  if (final && await exists('reports/final-evaluation.json')) throw new Error('Final evaluation already frozen; refuse overwrite');
  const { rows, manifest } = await load(), { model, modelHash } = await artifact();
  const splits: Split[] = final ? ['holdout', 'unseen-generator', 'adversarial'] : ['development', 'validation'];
  const evaluated = rows.filter(r => splits.includes(r.split));
  const mocInput = path(final ? '.runtime/moc-final-input.json' : '.runtime/moc-dev-input.json'); await writeFile(mocInput, JSON.stringify(evaluated.map(row => ({ id: row.id, ...input(row) }))));
  let moc: { artifactSHA256: string; results: { id: string; pairLabel: string; candidate: string | null; action: string; kind: string; hasFactualWarning: boolean }[] } | null = null, mocError: string | null = null;
  if (process.env.MERGE_AI_PYTHON) {
    try { moc = JSON.parse(execFileSync(process.env.MERGE_AI_PYTHON, [path('moc1-evaluate.py'), mocInput], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 2_000_000 })); }
    catch (error) { mocError = String(error); }
  } else mocError = 'MERGE_AI_PYTHON not configured';
  if (moc) await save(final ? 'reports/moc1-final.json' : 'reports/moc1-development.json', moc);
  const reports = splits.map(split => {
    const subset = evaluated.filter(row => row.split === split), expected = subset.map(row => row.relation);
    const predictions = subset.map(row => { const top = predict(model.semantic, features(input(row), model.vocabulary))[0]; return top && top.score >= model.threshold ? top.label : 'UNKNOWN'; });
    const textOnly = subset.map(row => predict(model.textOnly, features(input(row), model.vocabulary, false))[0]?.label ?? 'UNKNOWN');
    const rules = subset.map(rule);
    const coarseMoc = subset.map(row => { const label = moc?.results.find(result => result.id === row.id)?.pairLabel; return label === 'bo_sung' ? 'COMPOSE' : label === 'trung_y' ? 'SAME' : label === 'can_xac_nhan' ? 'REVIEW' : 'UNKNOWN'; });
    const controls = new Set(['different-context-numbers', 'different-dates-context', 'permission-compatible', 'different-entity-values', 'different-times', 'table-different-groups']);
    const latencies: number[] = [], graph = subset.map(row => {
      const start = performance.now(); const combined: DocumentContent = { type: 'doc', content: [...row.sourceDoc.content!, ...row.targetDoc.content!] };
      const result = dependencyGraph(combined); latencies.push(performance.now() - start);
      const sourceNode = result.nodes.find(node => node.text === row.source.split('\n')[0]);
      const targetNode = result.nodes.find(node => node.text === row.target.split('\n')[0] && node.id !== sourceNode?.id);
      return { id: row.id, eligibleForGraphEvaluation: Boolean(row.crossRegion) || controls.has(row.category), expectedPotentialCrossRegion: Boolean(row.crossRegion), detected: result.findings.length > 0, comparisons: result.comparisons, findings: result.findings.length,
        relevantRegionRetrieved: Boolean(sourceNode && targetNode && result.related[sourceNode.id]?.includes(targetNode.id)) };
    });
    latencies.sort((a, b) => a - b);
    const errors = subset.flatMap((row, i) => predictions[i] !== row.relation ? [{ id: row.id, category: row.category, expectedDesignLabel: row.relation, predicted: predictions[i], rule: rules[i], reason: 'Pending human review; no claim of verified ground truth' }] : []);
    const graphEligible = graph.filter(g => g.eligibleForGraphEvaluation), graphPositive = graphEligible.filter(g => g.expectedPotentialCrossRegion), graphPredicted = graphEligible.filter(g => g.detected), graphTP = graphEligible.filter(g => g.detected && g.expectedPotentialCrossRegion).length;
    return { split, n: subset.length, semantic: classification(expected, predictions, relations), semanticRules: classification(expected, rules, relations), textOnly: classification(expected, textOnly, relations),
      coarseComparison: { note: 'Mốc 1 has four editorial pair labels. Compare shared SAME/COMPOSE/REVIEW/UNKNOWN task, not fabricated eight-way labels.', model: classification(expected.map(coarse), predictions.map(coarse), ['SAME', 'COMPOSE', 'REVIEW', 'UNKNOWN']), rules: classification(expected.map(coarse), rules.map(coarse), ['SAME', 'COMPOSE', 'REVIEW', 'UNKNOWN']), moc1: moc ? classification(expected.map(coarse), coarseMoc, ['SAME', 'COMPOSE', 'REVIEW', 'UNKNOWN']) : null },
      moc1Runtime: moc ? { note: 'Full predict_merge output; distinct from raw learned pair classification above. Candidate availability is not correctness or production automation.', suggestions: moc.results.filter(r => subset.some(s => s.id === r.id) && r.candidate !== null).length, factualWarnings: moc.results.filter(r => subset.some(s => s.id === r.id) && r.hasFactualWarning).length } : null,
      intent: intentScore(subset, model.intent, model.vocabulary), graph,
      graphEvaluation: { eligible: graphEligible.length, positives: graphPositive.length, precision: graphPredicted.length ? graphTP / graphPredicted.length : null, recall: graphPositive.length ? graphTP / graphPositive.length : null, f1: 2 * graphTP / Math.max(1, graphPositive.length + graphPredicted.length), retrievalRecall: graphPositive.length ? graphPositive.filter(g => g.relevantRegionRetrieved).length / graphPositive.length : null, scope: 'Potential review relationships from synthetic design labels; mandatory fact-key links plus lexical top-k', withoutGraphDetected: 0 },
      latency: { n: latencies.length, p50Ms: latencies[Math.floor(latencies.length / 2)], p95Ms: latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] }, errors: final ? undefined : errors,
      errorCount: errors.length, perCategory: subset.map((row, i) => ({ category: row.category, predicted: predictions[i], expectedDesignLabel: row.relation })), productionAutoMergeRate: null };
  });
  const report = { environment: env(), dataHash: manifest.dataHash, modelHash, moc1: { artifactHash: moc?.artifactSHA256, error: mocError }, reports, promotion: false,
    assessment: 'Exploratory agreement against synthetic design labels, not independently human-verified semantic accuracy. No API or model promotion.' };
  await save(final ? 'reports/final-evaluation.json' : 'reports/development-validation.json', report);
  if (!final) await save('annotations/hard-examples.json', reports.flatMap(r => r.errors ?? []));
  return reports.map(r => ({ split: r.split, n: r.n, semanticMacroF1: r.semantic.macroF1, ruleMacroF1: r.semanticRules.macroF1, coarseMoc1: r.coarseComparison.moc1?.macroF1, graphWarnings: r.graph.filter(g => g.detected).length, errors: r.errorCount }));
}
export async function run() {
  const start = performance.now(), command = process.argv[2] ?? 'pipeline'; let result;
  if (command === 'audit-v1') result = await audit();
  else if (command === 'prepare') result = await prepare();
  else if (command === 'validate') result = validateDataset((await load()).rows);
  else if (command === 'train') result = await train();
  else if (command === 'evaluate') result = await evaluate(process.argv.includes('--final'));
  else if (command === 'pipeline') result = { dataset: await prepare(), training: await train(), evaluation: await evaluate(false) };
  else if (command === 'infer') { const value = JSON.parse(await readFile(resolve(process.argv[3]!), 'utf8')); result = analyzeSemanticMerge(value); }
  else throw new Error('Commands: audit-v1, prepare, validate, train, evaluate [--final], pipeline, infer <input.json>');
  console.log(JSON.stringify({ command, result, runtimeMs: performance.now() - start, exitStatus: 0 }, null, 2));
}
