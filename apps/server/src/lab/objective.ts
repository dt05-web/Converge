import { createHash } from 'node:crypto';
import type { TrainingInput, TrainingRelation } from '@converge/shared';
export const inputHash = (input: TrainingInput) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const factors: Record<string, bigint> = { giây: 1n, phút: 60n, giờ: 3600n };
/** Independent from the corpus generator and semantic model. It parses actual
 * text, restricts the complete grammar, and uses rational integer arithmetic.
 * The proof only concerns this atomic claim, never arbitrary writer intention.
 */
function atomic(text: string) {
  const match = /^(Mã xác nhận|Phiên dùng thử|Lượt xử lý) ([A-Z][A-Z0-9-]{1,24}) có hiệu lực trong (\d+(?:[,.]\d{1,4})?) (giây|phút|giờ)\.$/u.exec(text);
  if (!match) return null;
  const pieces = match[3]!.replace(',', '.').split('.'), decimal = pieces[1] ?? '';
  return { subject: `${match[1]} ${match[2]}`, numerator: BigInt(pieces[0]! + decimal) * factors[match[4]!]!, denominator: 10n ** BigInt(decimal.length) };
}
export function objectiveVerification(input: TrainingInput) {
  let relation: TrainingRelation | undefined, scope: string | null = null;
  if (input.source === input.target) { relation = 'EQUIVALENT'; scope = 'exact-content-equality'; }
  else {
    const source = atomic(input.source), target = atomic(input.target);
    if (source && target && source.subject === target.subject) {
      relation = source.numerator * target.denominator === target.numerator * source.denominator ? 'EQUIVALENT' : 'CONTRADICTORY';
      scope = 'same-subject-atomic-duration-assertions';
    }
  }
  return { status: relation ? 'rule-verified' as const : 'pending-review' as const, scope, relation, evidence: relation ? [input.source, input.target] : [], verifierVersion: 'atomic-rational-v1' };
}
