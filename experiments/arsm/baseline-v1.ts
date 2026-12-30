/** Frozen pre-change planning logic, transcribed from the audited section-plan.ts.
 * This reproduces its default preview, not a user's eventual manual decisions.
 * Kept separate so the updated implementation cannot silently change baseline B0.
 */
import { isDeepStrictEqual as equal } from 'node:util';
import type { DocumentContent } from '@converge/shared';
import type { materialize } from './dataset.js';
type Snapshot = ReturnType<typeof materialize>['base'];
function canEdit(base?: DocumentContent, source?: DocumentContent, target?: DocumentContent) {
  return Boolean(base && source && target && ['paragraph', 'heading'].includes(base.type ?? '')
    && base.type === source.type && base.type === target.type
    && base.attrs?.level === source.attrs?.level && base.attrs?.level === target.attrs?.level);
}
export function legacyPreview(base: Snapshot, source: Snapshot, target: Snapshot) {
  const byBase = new Map(base.blocks.map(b => [b.id, b]));
  const bySource = new Map(source.blocks.map(b => [b.id, b]));
  const byTarget = new Map(target.blocks.map(b => [b.id, b]));
  const sameOrder = (left: Snapshot, right: Snapshot) => left.blocks.length === right.blocks.length && left.blocks.every((b, i) => b.id === right.blocks[i]?.id);
  let scoped = base.blocks.length > 0 && sameOrder(base, source) && sameOrder(base, target);
  const changes: { kind: string; sourceIndex?: number; targetIndex?: number }[] = [];
  for (const id of new Set([...byTarget.keys(), ...bySource.keys(), ...byBase.keys()])) {
    const original = byBase.get(id), proposed = bySource.get(id), current = byTarget.get(id);
    const kind = !original ? (proposed ? 'added' : 'target')
      : equal(proposed?.node, original.node) ? (equal(current?.node, original.node) ? null : 'target')
      : equal(proposed?.node, current?.node) ? 'same'
      : equal(current?.node, original.node) ? (proposed ? 'source' : 'removed') : 'conflict';
    if (!kind) continue;
    if ((kind === 'source' || kind === 'conflict') && !canEdit(original?.node, proposed?.node, current?.node)) scoped = false;
    changes.push({ kind, sourceIndex: proposed?.index, targetIndex: current?.index });
  }
  const content = structuredClone(target.content);
  if (scoped) for (const c of changes) if (c.kind === 'source') content.content![c.targetIndex!] = source.content.content![c.sourceIndex!]!;
  return { mode: scoped ? 'sections' : 'manual', content, conflicts: changes.filter(c => c.kind === 'conflict').length };
}
