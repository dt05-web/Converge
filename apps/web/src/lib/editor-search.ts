import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

export type TextMatch = { from: number; to: number };

/** Search a text block as a whole: inline marks do not split a phrase. */
export function findTextMatches(doc: ProseMirrorNode, query: string, limit = 2000, matchCase = false): TextMatch[] {
  if (!query || limit < 1) return [];
  const needle = matchCase ? query : query.toLocaleLowerCase('vi');
  const results: TextMatch[] = [];
  doc.descendants((node, position) => {
    if (results.length >= limit) return false;
    if (!node.isTextblock) return;
    let original = '';
    node.forEach(child => {
      original += child.isText ? child.text! : child.type.name === 'hardBreak' ? '\n' : '\ufffc'.repeat(child.nodeSize);
    });
    const folded = matchCase ? original : original.toLocaleLowerCase('vi');
    // Some characters (e.g. İ) expand when lowercased. Map matching offsets
    // back to the original document instead of deleting a neighbouring letter.
    let offsets: number[] | undefined;
    if (folded.length !== original.length) {
      offsets = [];
      let offset = 0;
      for (const character of original) {
        for (const _ of character.toLocaleLowerCase('vi').split('')) offsets.push(offset);
        offset += character.length;
      }
      offsets.push(original.length);
    }
    let index = folded.indexOf(needle);
    while (index >= 0 && results.length < limit) {
      const from = offsets?.[index] ?? index;
      let end = index + needle.length;
      // Never stop inside the expanded representation of one character.
      if (offsets) while (end < folded.length && offsets[end] === offsets[end - 1]) end++;
      const to = offsets?.[end] ?? end;
      const match = { from: position + 1 + from, to: position + 1 + to };
      if (match.to > match.from && !original.slice(from,to).includes('\ufffc') && results.at(-1)?.from !== match.from) results.push(match);
      index = folded.indexOf(needle, Math.max(index + needle.length, end));
    }
    return false;
  });
  return results;
}
