import type { TrainingInput } from '@converge/shared';
import { objectiveVerification } from '../../apps/server/src/lab/objective.js';
import { researchAnalysis } from '../../apps/server/src/lab/semantic-research.js';
import { vocabulary, features } from '../arsm-v2/learning.js';

export function hybridFeatures(input: TrainingInput, vocab: ReturnType<typeof vocabulary>) {
  const signal = researchAnalysis(input), proof = objectiveVerification(input);
  return [...features(input, vocab), Number(proof.relation === 'EQUIVALENT'), Number(proof.relation === 'CONTRADICTORY'), Math.min(1, signal.findings.filter(f => f.status === 'FAIL').length / 4), Math.min(1, signal.findings.filter(f => f.status === 'UNKNOWN').length / 4)];
}
