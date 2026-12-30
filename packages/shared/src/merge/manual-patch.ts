import type { JSONContent } from '@tiptap/core';
import type * as Y from 'yjs';
import { editorSchema } from '../editor-schema';
import { patchMergeStructure } from './patch';

export class AmbiguousManualPatch extends Error {}
const key = (node: JSONContent) => JSON.stringify(editorSchema.nodeFromJSON(node).toJSON());

/** Keep exact unique anchors. A changed gap can map one same-type block to one
 * reviewed block, or be a pure insertion/deletion. Never guess multi-block,
 * reordered, or repeated-block alignment. Planning finishes before mutation.
 */
export function planManualPatch(before: JSONContent, after: JSONContent) {
  const old = before.content ?? [], next = after.content ?? [];
  const left = old.map(key), right = next.map(key);
  if (left.length === right.length && left.every((value, index) => value === right[index])) return next.map((node, targetIndex) => ({ node, targetIndex }));
  const counts = (values: string[]) => { const result = new Map<string, number>(); values.forEach(value => result.set(value, (result.get(value) ?? 0) + 1)); return result; };
  const lc = counts(left), rc = counts(right);
  if (left.some(value => right.includes(value) && (lc.get(value)! > 1 || rc.get(value)! > 1))) throw new AmbiguousManualPatch('Không xác định duy nhất các đoạn lặp. Hãy dùng lựa chọn theo đoạn hoặc tách thay đổi nhỏ hơn.');
  const oldPositions = new Map(left.map((value, index) => [value, index]));
  const anchors = right.flatMap((value, nextIndex) => oldPositions.has(value) ? [{ previousIndex: oldPositions.get(value)!, nextIndex }] : []);
  let previous = -1;
  for (const anchor of anchors) { if (anchor.previousIndex <= previous) throw new AmbiguousManualPatch('Có di chuyển khối chưa xác định an toàn. Hãy duyệt theo đoạn hoặc tách thay đổi.'); previous = anchor.previousIndex; }
  const entries: { node: JSONContent; targetIndex?: number }[] = [];
  let fromOld = 0, fromNew = 0;
  for (const anchor of [...anchors, { previousIndex: old.length, nextIndex: next.length }]) {
    const oldGap = anchor.previousIndex - fromOld, newGap = anchor.nextIndex - fromNew;
    if (oldGap && newGap) {
      const a = old[fromOld]!, b = next[fromNew]!;
      if (oldGap !== 1 || newGap !== 1 || a.type !== b.type || !['paragraph', 'heading'].includes(a.type ?? '') || a.attrs?.level !== b.attrs?.level) throw new AmbiguousManualPatch('Không đủ bằng chứng ánh xạ thay đổi nhiều khối. Hãy dùng lựa chọn theo đoạn hoặc tách thay đổi nhỏ hơn.');
      entries.push({ node: b, targetIndex: fromOld });
    } else for (let index = fromNew; index < anchor.nextIndex; index++) entries.push({ node: next[index]! });
    if (anchor.nextIndex < next.length) entries.push({ node: next[anchor.nextIndex]!, targetIndex: anchor.previousIndex });
    fromOld = anchor.previousIndex + 1; fromNew = anchor.nextIndex + 1;
  }
  return entries;
}
export function patchManualContent(doc: Y.Doc, before: JSONContent, after: JSONContent) {
  const entries = planManualPatch(before, after);
  patchMergeStructure(doc, entries);
}
