import type { JSONContent } from '@tiptap/core';
import type { MergeChoice, MergePlan } from './types';

export const needsMergeChoice = (kind: string) => ['source', 'added', 'removed', 'conflict'].includes(kind);

/** The browser preview and application layer use the same ordered, lossless recipe.
 * Missing conflict choices display target in preview; strict application rejects them.
 */
export function resolveMergePlan(plan: MergePlan, source: JSONContent, target: JSONContent, choices: MergeChoice[], strict = false) {
  if (plan.mode !== 'sections' || !plan.order) throw new Error('Structural review required');
  const selected = new Map(choices.map(choice => [choice.id, choice]));
  if (selected.size !== choices.length) throw new Error('Duplicate merge choice');
  const changes = new Map(plan.changes.map(change => [change.id, change]));
  const result: { id: string; targetIndex?: number; node: JSONContent }[] = [];
  for (const ref of plan.order) {
    const change = changes.get(ref.id);
    const choice = selected.get(ref.id);
    if (choice && !needsMergeChoice(change?.kind ?? '')) throw new Error('Unexpected merge choice');
    if (strict && change && needsMergeChoice(change.kind) && !choice) throw new Error('Missing merge choice');
    selected.delete(ref.id);
    const action = choice?.action ?? (change && ['source', 'added', 'removed'].includes(change.kind) ? 'source' : 'target');
    const node = action === 'edit' && choice?.action === 'edit' ? choice.content
      : action === 'source' ? source.content?.[ref.sourceIndex ?? -1] : target.content?.[ref.targetIndex ?? -1];
    if (node) result.push({ id: ref.id, targetIndex: ref.targetIndex, node });
  }
  if (selected.size) throw new Error('Unknown merge choice');
  return result;
}
