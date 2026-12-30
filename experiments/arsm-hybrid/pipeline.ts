import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createHash, verify } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { TRAINING_RELATIONS, type NeuralObservation } from '@converge/shared';
import { scenarios, type HybridScenario } from './scenarios.js';
import { loadFrozenGuard } from '../arsm-training/corpus.js';
import { buildHybridCorpus, observationReader, representationHashes } from './bridge.js';
import { analyzeHybrid, generateCandidates, verifyHybridCandidate, type HybridOptions } from '../../apps/server/src/lab/hybrid/engine.js';
import { inputHash } from '../../apps/server/src/lab/objective.js';
import { analysisInputs, normalizeIdentity } from '../../apps/server/src/lab/hybrid/facts.js';
import { classification } from '../arsm-v2/metrics.js';
const root = fileURLToPath(new URL('./', import.meta.url)), repo = resolve(root, '../..'), args = process.argv.slice(2);
const option = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const python = () => option('--python') ?? process.env.MERGE_AI_PYTHON ?? 'python';
const digest = (data: string) => createHash('sha256').update(data).digest('hex');
const path = (name: string) => resolve(root, name);
async function save(name: string, value: unknown, exclusive = false) { await mkdir(resolve(path(name), '..'), { recursive: true }); const bytes = JSON.stringify(value, null, 2) + '\n'; if (exclusive) await writeFile(path(name), bytes, { flag: 'wx' }); else { await writeFile(path(name) + '.tmp', bytes); await rename(path(name) + '.tmp', path(name)); } }
async function frozen(name: string, value: unknown) { try { const existing = JSON.parse(await readFile(path(name), 'utf8')); if (JSON.stringify(existing) !== JSON.stringify(value)) throw new Error('Frozen new benchmark/dataset changed: ' + name); } catch (error: any) { if (error.code !== 'ENOENT') throw error; await save(name, value, true); } }
async function prepare() {
  const guard = await loadFrozenGuard(repo), rows: HybridScenario[] = [], excluded = [];
  for (const row of scenarios()) { const blocked = guard(row.input, row.id, row.family); if (blocked) excluded.push({ id: row.id, reason: blocked }); else rows.push(row); }
  await frozen('datasets/scenarios.json', rows); await frozen('datasets/manifest.json', { version: 'hybrid-narratives-v1', dataHash: digest(JSON.stringify(rows)), development: rows.filter(r => r.split === 'development').length, benchmark: rows.filter(r => r.split === 'benchmark').length, humanReviewed: 0, excluded, benchmarkPolicy: 'Never used for fitting, selection or heuristic tuning. Proposed labels are not gold. Only independent objective oracles enter accuracy metrics.' });
  const requests = rows.map(row => {
    const { documents, copies } = analysisInputs(row.input);
    const fold = (text: string) => text.replace(/\s+/gu, ' ').trim();
    return { id: row.id, inputHash: inputHash(row.input), input: row.input, copies, representations: representationHashes(row.input), clausesOmittedContext: fold(documents[1]!.regions.map(r => r.text).join(' ')) !== fold(row.input.source) || fold(documents[2]!.regions.map(r => r.text).join(' ')) !== fold(row.input.target), clauses: { source: documents[1]!.regions.map(r => r.text), target: documents[2]!.regions.map(r => r.text) } };
  });
  await save('.runtime/requests.json', requests);
  const oracle = await pythonJson('oracle.py', rows);
  await frozen('datasets/objective-oracle.json', oracle);
  const logical = await pythonJson('logical-oracle.py', rows);
  await frozen('datasets/logical-oracle-v2.json', logical);
  const corpus = await buildHybridCorpus(repo);
  await save('reports/development-queue.json', { humanReviewed: 0, queue: corpus.queue, cases: corpus.cases.map(({ assist, ...safe }) => safe) });
  return { total: rows.length, numericOracle: oracle.length, logicalOracle: logical.length, counts: corpus.counts, queue: corpus.queue.length, excluded };
}
async function pythonJson(script: string, payload: unknown): Promise<any> {
  const { spawn } = await import('node:child_process');
  return new Promise((resolveResult, reject) => {
    const child = spawn(python(), ['-B', path(script)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' } });
    let output = '', errors = ''; const timer = setTimeout(() => child.kill(), 180000);
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 24_000_000) child.kill(); }); child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
    child.on('error', error => { clearTimeout(timer); reject(error); }); child.on('close', code => { clearTimeout(timer); if (code) reject(new Error('Local Python research worker failed: ' + errors)); else { try { resolveResult(JSON.parse(output)); } catch (error) { reject(error); } } });
    child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(payload));
  });
}
async function probe() {
  const requests = JSON.parse(await readFile(path('.runtime/requests.json'), 'utf8'));
  try { const old = JSON.parse(await readFile(path('reports/neural.json'), 'utf8')); await frozen(`runs/neural-${digest(JSON.stringify(old))}/observations.json`, old); } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
  const report = await pythonJson('neural.py', requests); await frozen(`runs/neural-${digest(JSON.stringify(report))}/observations.json`, report); await save('reports/neural.json', report);
  return { cases: requests.length, calls: report.calls, model: report.model, runtimeMs: report.runtimeMs, oldArtifactsWritten: false };
}
const variants: Record<string, HybridOptions> = { 'without-nli': { withoutNli: true }, 'raw-nli': { nliMethod: 'nli-raw' }, 'normalized-nli': { nliMethod: 'nli-normalized' }, 'without-symbolic': { withoutSymbolic: true }, 'without-graph': { withoutGraph: true }, 'without-fusion': { withoutFusion: true }, full: {} };
async function evaluate() {
  const start = performance.now(), rows: HybridScenario[] = JSON.parse(await readFile(path('datasets/scenarios.json'), 'utf8')), oracle: { id: string; relation: string }[] = [...JSON.parse(await readFile(path('datasets/objective-oracle.json'), 'utf8')), ...JSON.parse(await readFile(path('datasets/logical-oracle-v2.json'), 'utf8'))];
  const manifest = JSON.parse(await readFile(path('datasets/manifest.json'), 'utf8')); if (digest(JSON.stringify(rows)) !== manifest.dataHash) throw new Error('New frozen input hash mismatch');
  const observe = await observationReader(repo), neural = JSON.parse(await readFile(path('reports/neural.json'), 'utf8'));
  const benchmark = rows.filter(r => r.split === 'benchmark'), gold = benchmark.filter(row => oracle.some(label => label.id === row.id));
  const methods: Record<string, any> = {};
  for (const method of ['tfidf', 'trained-model', 'nli-raw', 'nli-normalized', 'nli-context', 'nli-facts', 'nli-clauses', 'symbolic-only', ...Object.keys(variants)]) {
    const predictions: string[] = [], latency: number[] = [];
    for (const row of gold) {
      const before = performance.now(), observations = observe(row.input);
      const result = analyzeHybrid(row.input, observations, variants[method] ?? { withoutNli: true });
      const direct = observations.find(o => o.source === method);
      predictions.push(method === 'symbolic-only' ? result.fusion.status === 'objective-confirmed' ? result.fusion.relation : 'UNKNOWN' : variants[method] ? result.fusion.relation : direct?.truncated ? 'UNKNOWN' : direct?.relation ?? 'UNKNOWN');
      latency.push(performance.now() - before);
    }
    const expected = gold.map(row => oracle.find(label => label.id === row.id)!.relation);
    methods[method] = { metrics: classification(expected, predictions, [...TRAINING_RELATIONS]), abstentions: predictions.filter(label => label === 'UNKNOWN').length, predictions: gold.map((row, i) => ({ id: row.id, expected: expected[i], predicted: predictions[i] })), engineMs: { mean: latency.reduce((a, b) => a + b, 0) / latency.length, max: Math.max(...latency) }, note: 'Engine latency excludes cached neural inference; raw measured neural calls/latency stored separately.' };
  }
  const diagnostics = benchmark.filter(row => !gold.includes(row)).map(row => { const result = analyzeHybrid(row.input, observe(row.input)); return { id: row.id, category: row.category, proposedRelation: row.proposedRelation, result: result.fusion, graphFindings: result.graph.findings, candidates: result.candidates, labelStatus: 'ai-assisted-pending-review', includedInAccuracy: false }; });
  const ranking = rows.flatMap(row => rankingCandidates(row, observe(row.input)));
  const candidateOracle = await pythonJson('candidate-oracle.py', rows.map(row => ({ case: row, candidates: ranking.filter(candidate => candidate.caseId === row.id).map(c => ({ id: c.id, text: c.text })) })));
  const verifiedRanking = ranking.map(row => { const label = candidateOracle.find((label: any) => label.caseId === row.caseId && label.candidateId === row.id); return { ...row, oracle: label ?? null, expected: label?.expected ?? null, origin: label ? 'rule-verified' : 'ai-assisted' }; });
  const verifiable = verifiedRanking.filter(row => row.split === 'benchmark' && row.oracle !== null), candidateMetrics = { objectiveSupport: verifiable.length, accuracy: verifiable.filter(row => row.expected === row.actual).length / Math.max(1, verifiable.length), unsafeApprovals: verifiable.filter(row => row.expected === 'FAIL' && row.actual === 'PASS').length, abstentions: verifiable.filter(row => row.actual === 'UNKNOWN').length, byError: Object.fromEntries([...new Set(verifiable.map(row => row.error))].map(error => [error, { support: verifiable.filter(row => row.error === error).length, correct: verifiable.filter(row => row.error === error && row.expected === row.actual).length }])), benchmarkPendingReview: verifiedRanking.filter(row => row.split === 'benchmark' && row.oracle === null).length, caveat: 'External Python numeric/literal-preservation oracle; narrow contract scope, no human semantic correctness or learned ranking metric.' };
  const candidateAblations = Object.fromEntries(Object.entries(variants).map(([name, options]) => { const results = verifiable.map(row => ({ expected: row.expected, result: verifyHybridCandidate(rows.find(s => s.id === row.caseId)!.input, row.text, options).verification.status })); return [name, { support: results.length, correct: results.filter(r => r.expected === r.result).length, abstentions: results.filter(r => r.result === 'UNKNOWN').length, unsafeApprovals: results.filter(r => r.expected === 'FAIL' && r.result === 'PASS').length }]; }));
  const benchmarkRanking = verifiedRanking.filter(row => row.split === 'benchmark');
  const preservationMetrics = { recognizedFacts: { retained: benchmarkRanking.reduce((sum, row) => sum + row.verification.verification.informationPreservation.retained, 0), expected: benchmarkRanking.reduce((sum, row) => sum + row.verification.verification.informationPreservation.expected, 0), note: 'Recognized-fact retention counts across candidate alternatives, not semantic preservation accuracy; conflicting alternatives are not all required facts.' }, literalInformation: { candidates: benchmarkRanking.length, exactBothInputTextsRetained: benchmarkRanking.filter(row => row.verification.verification.informationPreservation.status === 'PASS').length, note: 'Literal/atomic scope only; arbitrary paraphrase preservation remains unmeasured.' }, crossRegionConflict: { confirmedHumanSupport: 0, accuracy: null, diagnosticsOnly: diagnostics.filter(row => row.graphFindings.length > 0).length }, intent: { confirmedHumanSupport: 0, accuracy: null } };
  const sourcePaths = ['apps/server/src/lab/hybrid/facts.ts', 'apps/server/src/lab/hybrid/engine.ts', 'experiments/arsm-hybrid/scenarios.ts', 'experiments/arsm-hybrid/oracle.py', 'experiments/arsm-hybrid/logical-oracle.py', 'experiments/arsm-hybrid/candidate-oracle.py', 'experiments/arsm-hybrid/bridge.ts', 'experiments/arsm-hybrid/neural.py', 'experiments/arsm-hybrid/pipeline.ts'];
  const sourceHashes = Object.fromEntries(await Promise.all(sourcePaths.map(async file => [file, digest(await readFile(resolve(repo, file), 'utf8'))])));
  const report = { version: 'hybrid-evaluation-v1', timestampUTC: new Date().toISOString(), dataHash: manifest.dataHash, sourceHashes, objectiveBenchmark: { cases: gold.length, labels: ['independent-python-fraction-literal-v1', 'independent-literal-assertion-polarity-v1'], logicalOracleFileRevision: 2, classes: [...TRAINING_RELATIONS], limitation: 'Narrow numerical and unquoted literal polarity assertions across several domains, not general Vietnamese understanding.' }, methods, diagnostics, candidateMetrics, candidateAblations, preservationMetrics, humanReviewed: 0, intentDetection: { support: 0, metrics: null, reason: 'No confirmed human intent labels; no intent head trained.' }, unsafeAutoMerge: { applied: 0, rate: null, reason: 'All candidates research-only; zero auto coverage is not proof of zero semantic risk.' }, riskPredictor: { trained: false, reason: 'No confirmed human candidate labels.' }, ranker: { trained: false, reason: 'No confirmed human pairwise rankings.' }, neural: { model: neural.model, calls: neural.calls, runtimeMs: neural.runtimeMs }, runtimeMs: performance.now() - start, productionPromotion: false };
  const id = report.timestampUTC.replace(/[:.]/gu, '-'); await save(`runs/${id}/evaluation.json`, report, true); await save(`runs/${id}/candidate-ranking.json`, verifiedRanking, true); await save('reports/latest.json', { id, report: `runs/${id}/evaluation.json` });
  return { id, objectiveBenchmark: gold.length, candidateMetrics, methods: Object.fromEntries(Object.entries(methods).map(([name, value]) => [name, { accuracy: value.metrics.accuracy, macroF1: value.metrics.macroF1, abstentions: value.abstentions }])), productionPromotion: false };
}
export function rankingCandidates(row: HybridScenario, observations: NeuralObservation[] = []) {
  const input = row.input, combined = [input.source, input.target].filter(Boolean).join('\n');
  const candidates: { id: string; text: string; error: string }[] = analyzeHybrid(input, observations).candidates.filter(c => c.text !== null).map(c => ({ id: c.id, text: c.text!, error: 'research-positive-or-unknown' }));
  candidates.push({ id: 'empty', text: '', error: 'content-omission' }, { id: 'old-base', text: input.base, error: 'intent-loss' }, { id: 'duplicate', text: combined + '\n' + combined, error: 'duplication' }, { id: 'contradictory-both', text: combined, error: 'retain-conflicting-claims' }, { id: 'structure-loss', text: combined.replace(/\n/gu, ' '), error: 'structure-loss' });
  if (/\d/u.test(input.target)) candidates.push({ id: 'invent-number', text: input.target.replace(/\d+(?:[,.]\d+)?/u, '987654'), error: 'invented-value-fluent-text' });
  if (/giây|phút|giờ|kg|gam|lít|ml|mét|km/u.test(input.target)) candidates.push({ id: 'wrong-unit', text: input.target.replace(/giây|phút|giờ|kg|gam|lít|ml|mét|km/u, 'đồng'), error: 'wrong-unit' });
  if (/không /u.test(input.target)) candidates.push({ id: 'flip-polarity', text: input.target.replace('không ', ''), error: 'negation-flip' });
  if (/Nếu |Đối với |Năm /u.test(input.target)) candidates.push({ id: 'drop-scope', text: input.target.replace(/^(?:Nếu|Đối với|Năm) [^,]+,\s*/u, ''), error: 'scope-loss' });
  if (input.target) candidates.push({ id: 'delete-line', text: input.target.split('\n').slice(1).join('\n'), error: 'wrong-deletion' });
  return candidates.map(candidate => {
    const verification = verifyHybridCandidate(input, candidate.text), actual = verification.verification.status;
    // A candidate is not gold merely because the same engine approved/rejected it.
    // Only empty, unrequested deletion is independently objective at this stage.
    const oracle = ['empty', 'delete-line'].includes(candidate.id) && !candidate.text && input.source && input.target ? 'literal-nonempty-input-preservation-contract-v1' : null;
    return { caseId: row.id, family: row.family, split: row.split, id: candidate.id, text: candidate.text, error: candidate.error, proposedStatus: actual, actual, expected: oracle ? 'FAIL' : null, oracle, origin: oracle ? 'rule-verified' : 'ai-assisted', humanReviewed: false, verification };
  });
}
export function trainingEligibility(bundle: any, trustedKey: string) {
  if (!bundle || ![1, 2].includes(bundle.payload?.version) || !Array.isArray(bundle.payload?.records) || bundle.publicKey !== trustedKey || !verify(null, Buffer.from(JSON.stringify(bundle.payload)), trustedKey, Buffer.from(bundle.signature ?? '', 'base64'))) throw new Error('Untrusted candidate annotation bundle');
  const rows = bundle.payload.records ?? [], valid = rows.filter((row: any) => row.task === 'candidate' && row.origin === 'human-reviewed' && new Set(row.reviewers?.map((r: any) => r.id)).size >= 2 && row.reviewers.every((r: any) => r.submittedAt) && row.label?.candidateVerdicts?.length);
  return { humanReviewedCases: valid.length, distinctFamilies: new Set(valid.map((row: any) => row.family)).size, eligible: false, rankerTrained: false, riskPredictorTrained: false, reason: valid.length < 40 ? 'Need >=40 confirmed candidate cases from >=20 families, with ACCEPTABLE/UNSAFE coverage and held-out validation before fitting.' : 'Requires independent label-quality and split/class-coverage audit before fitting. No automatic promotion.' };
}
export async function validateHybridBundle(bundle: any, trustedKey: string) {
  trainingEligibility(bundle, trustedKey);
  const guard = await loadFrozenGuard(repo), benchmark = scenarios().filter(row => row.split === 'benchmark'), seen = new Set<string>();
  let objective = 0, human = 0, candidates = 0, duplicates = 0;
  for (const row of bundle.payload.records ?? []) {
    if (!row.input || inputHash(row.input) !== row.inputHash || row.contentUse?.permitted !== true || row.contentUse?.scope !== 'converge-research-training' || guard(row.input, row.id, row.family) || benchmark.some(sample => sample.id === row.id || sample.family === row.family || inputHash(sample.input) === row.inputHash)) throw new Error('Invalid schema/provenance/hash or protected benchmark input');
    const pair = JSON.stringify([normalizeIdentity(row.input.base), [row.input.source, row.input.target].map(normalizeIdentity).sort()]); if (seen.has(pair)) { duplicates++; continue; } seen.add(pair);
    if (row.origin === 'rule-verified') { const result = analyzeHybrid(row.input); if (result.fusion.status !== 'objective-confirmed' || result.fusion.relation !== row.relation) throw new Error('Full objective proof did not reproduce'); objective++; }
    else if (row.origin === 'human-reviewed') { if (!['agreed', 'adjudicated'].includes(row.consensus) || new Set(row.reviewers?.map((r: any) => r.id)).size < 2 || row.reviewers.some((r: any) => !r.submittedAt || !r.review?.rationale)) throw new Error('Missing signed reviewer records'); human++; if (row.task === 'candidate') candidates++; }
    else throw new Error('AI/pending labels are not confirmed training data');
  }
  return { objective, humanReviewed: human, candidateReviewed: candidates, duplicates, modelsTrained: 0, productionPromotion: false, note: 'Data validation only. Fit/risk/ranker remains gated on confirmed label coverage and independent validation; no epoch-only model created.' };
}
export async function run() {
  const command = args[0] ?? 'prepare'; let result;
  if (command === 'prepare') result = await prepare();
  else if (command === 'probe') result = await probe();
  else if (command === 'evaluate') result = await evaluate();
  else if (command === 'validate') { const bundle = option('--bundle'), key = option('--trust-key'); if (!bundle || !key) throw new Error('validate needs --bundle and --trust-key'); result = await validateHybridBundle(JSON.parse(await readFile(resolve(bundle), 'utf8')), await readFile(resolve(key), 'utf8')); }
  else if (command === 'eligibility') { const bundle = option('--bundle'), key = option('--trust-key'); if (!bundle || !key) throw new Error('eligibility needs --bundle and --trust-key'); result = trainingEligibility(JSON.parse(await readFile(resolve(bundle), 'utf8')), await readFile(resolve(key), 'utf8')); }
  else throw new Error('Commands: prepare, probe, evaluate, eligibility');
  console.log(JSON.stringify({ command, result }, null, 2));
}
