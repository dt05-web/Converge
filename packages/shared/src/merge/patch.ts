import { updateYFragment, prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { editorSchema } from '../editor-schema';

/** Update only reviewed top-level nodes, retaining their Yjs identity. */
export function patchMergeBlocks(doc: Y.Doc, edits: Iterable<[number, JSONContent]>) {
  const content = doc.getXmlFragment('content');
  doc.transact(() => {
    for (const [index, node] of edits) {
      const block = content.get(index);
      if (!(block instanceof Y.XmlElement) || block.nodeName !== node.type) {
        throw new Error('The selected content must keep the original block type.');
      }
      updateYFragment(doc, block, editorSchema.nodeFromJSON(node), { mapping: new Map(), isOMark: new Map() });
    }
  }, 'reviewed-merge');
}

/** Insert/delete selected blocks while retaining every surviving target anchor.
 * Input indices refer to the pre-merge target, and must remain in that order.
 */
export function patchMergeStructure(doc: Y.Doc, entries: { targetIndex?: number; node: JSONContent }[]) {
  const fragment = doc.getXmlFragment('content');
  const retained = new Set<number>();
  let previous = -1;
  for (const entry of entries) {
    if (entry.targetIndex === undefined) continue;
    if (entry.targetIndex <= previous || entry.targetIndex >= fragment.length) throw new Error('Invalid target order');
    previous = entry.targetIndex;
    retained.add(entry.targetIndex);
  }
  // Construct every new node before mutating the live Y.Doc.
  const additions = entries.map(entry => {
    if (entry.targetIndex !== undefined) return undefined;
    const temporary = prosemirrorJSONToYDoc(editorSchema, { type: 'doc', content: [entry.node] }, 'content');
    try { return temporary.getXmlFragment('content').get(0).clone(); }
    finally { temporary.destroy(); }
  });
  doc.transact(() => {
    const edits = entries.filter(entry => entry.targetIndex !== undefined).map(entry => [entry.targetIndex!, entry.node] as [number, JSONContent]);
    patchMergeBlocks(doc, edits);
    for (let index = fragment.length - 1; index >= 0; index--) if (!retained.has(index)) fragment.delete(index, 1);
    entries.forEach((_entry, index) => { if (additions[index]) fragment.insert(index, [additions[index]!]); });
  }, 'reviewed-merge');
}
