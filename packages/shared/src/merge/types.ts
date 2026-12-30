import type { JSONContent } from '@tiptap/core';

export type MergeChange = {
  id: string;
  kind: 'source' | 'target' | 'conflict' | 'same' | 'added' | 'removed' | 'structure';
  section: string;
  baseIndex?: number;
  sourceIndex?: number;
  targetIndex?: number;
};

export type MergeBlockRef = { id: string; baseIndex?: number; sourceIndex?: number; targetIndex?: number };
export type MergePlan = { mode: 'sections' | 'manual'; changes: MergeChange[]; order?: MergeBlockRef[]; algorithmVersion?: string; referenceWarnings?: { id: string; label: string; reason: string }[] };

export type MergeChoice = { id: string } & (
  { action: 'source' | 'target' } |
  { action: 'edit'; content: JSONContent }
);

export type MergeReceipt = {
  reviewer: string;
  sourceRevision: number;
  targetRevision: number;
  revision: number;
  reviewedAt: string;
  mode?: 'sections' | 'manual';
  algorithmVersion?: string;
  acknowledgedChanges?: string[];
  beforeMergeVersionId?: string;
  decisions?: { section: string; index: number; action: MergeChoice['action'] }[];
  content?: JSONContent;
};

export function plainMergeParagraph(node: JSONContent | undefined) {
  if (node?.type !== 'paragraph' || !node.content?.length || node.content.some(child => child.type !== 'text' || child.marks?.length)) return null;
  const text = node.content.map(child => child.text ?? '').join('');
  return text.trim() && text.length <= 2400 ? text : null;
}
