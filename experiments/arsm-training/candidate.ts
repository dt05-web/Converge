import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { TrainingInput } from '@converge/shared';
import { predict } from '../arsm-v2/learning.js';
import { hybridFeatures } from './research-features.js';

/** Research ranking only. This reader cannot activate a production model. */
export async function loadLabCandidate(repo: string) {
  let registry: { candidate?: string };
  try { registry = JSON.parse(await readFile(resolve(repo, 'experiments/arsm-training/models/registry.json'), 'utf8')); }
  catch (error: any) { if (error.code === 'ENOENT') return null; throw error; }
  if (!registry.candidate || !/^[a-f0-9]{64}$/u.test(registry.candidate)) throw new Error('Invalid lab candidate registry');
  const model = JSON.parse(await readFile(resolve(repo, `experiments/arsm-training/models/${registry.candidate}.json`), 'utf8'));
  if (createHash('sha256').update(JSON.stringify(model)).digest('hex') !== registry.candidate || model.version !== 'lab-hybrid-ovr-v1') throw new Error('Lab candidate integrity failed');
  const featureHash = createHash('sha256').update(await readFile(resolve(repo, 'experiments/arsm-training/research-features.ts'), 'utf8')).digest('hex');
  // Older artifacts stay immutable; a changed feature implementation requires a new run.
  if (model.sourceHashes?.['experiments/arsm-training/research-features.ts'] !== featureHash) return null;
  return { version: registry.candidate, predict: (input: TrainingInput) => predict(model.heads, hybridFeatures(input, model.vocabulary))[0] };
}
