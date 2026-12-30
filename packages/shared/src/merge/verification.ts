import type { JSONContent } from '@tiptap/core';
import type { MergePlan } from './types';
import { editorSchema } from '../editor-schema';

export function manualMergeConflicts(plan: MergePlan) {
  return plan.changes.filter(change => change.kind === 'conflict' || change.kind === 'structure');
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => JSON.stringify(key) + ':' + canonical(item)).join(',') + '}';
  return JSON.stringify(value);
}

/** Exact structural evidence only; rephrasing needs human acknowledgement.
 * Counts prevent a repeated paragraph elsewhere from hiding a dropped insertion.
 * No probability, semantic correctness, or writer-intent claim is inferred here.
 */
export function inspectMergePreservation(plan: MergePlan, base: JSONContent, source: JSONContent, candidate: JSONContent) {
  const counts = (doc: JSONContent) => {
    const result = new Map<string, number>();
    for (const node of doc.content ?? []) { const key = canonical(editorSchema.nodeFromJSON(node).toJSON()); result.set(key, (result.get(key) ?? 0) + 1); }
    return result;
  };
  const original = counts(base), proposed = counts(source), actual = counts(candidate);
  return plan.changes.filter(change => {
    if (change.kind === 'source' || change.kind === 'added' || (change.kind === 'same' && change.sourceIndex !== undefined)) {
      const node = source.content?.[change.sourceIndex ?? -1];
      if (!node) return true;
      const key = canonical(editorSchema.nodeFromJSON(node).toJSON());
      return (actual.get(key) ?? 0) < (proposed.get(key) ?? 0);
    }
    if (change.kind === 'removed' || (change.kind === 'same' && change.sourceIndex === undefined)) {
      const node = base.content?.[change.baseIndex ?? -1];
      if (!node) return true;
      const key = canonical(editorSchema.nodeFromJSON(node).toJSON());
      return (actual.get(key) ?? 0) > (proposed.get(key) ?? 0) && (original.get(key) ?? 0) > (proposed.get(key) ?? 0);
    }
    return false;
  }).map(change => ({ id: change.id, section: change.section, kind: change.kind }));
}

/** Symmetric guard for independent destination edits in a manual merge.
 * A destination-only insertion/update must remain present with its exact
 * structure and multiplicity; a destination-only deletion must not reappear
 * silently. Shared conflicts still require human review, not semantic guessing.
 */
export function inspectMergeTargetPreservation(plan: MergePlan, base: JSONContent, target: JSONContent, candidate: JSONContent) {
  const mirrored: MergePlan = {
    ...plan,
    changes: plan.changes.filter(change => change.kind === 'target').map(change => ({
      ...change,
      kind: change.targetIndex === undefined ? 'removed' : 'source',
      sourceIndex: change.targetIndex,
    })),
  };
  return inspectMergePreservation(mirrored, base, target, candidate).map(item => ({ ...item, kind: 'target' as const }));
}
