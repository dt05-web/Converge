import type { DocumentContent } from '@converge/shared';

export function mergeDocumentText(document: DocumentContent) {
  const blocks = document.content ?? [];
  if (blocks.length > 80) return null;
  const paragraphs: string[] = [];
  for (const block of blocks) {
    if (block.type !== 'paragraph' && block.type !== 'heading') return null;
    const children = block.content ?? [];
    if (children.some(child => child.type !== 'text')) return null;
    paragraphs.push(children.map(child => child.text ?? '').join(''));
  }
  const text = paragraphs.join('\n\n');
  if (text.length > 12_000) return null;
  return text.trim() ? text : '';
}
