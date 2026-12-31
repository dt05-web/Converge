import { type JSONContent } from '@tiptap/core';
import { editorSchema, validateFormatting } from './editor-schema';
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { visualText } from './visual-objects';
import {citationText} from './citations';
export * from './citations';
export * from './citation-interchange';
import {chipText} from './smart-chips';
export * from './smart-chips';
export * from './rich-templates';
export * from './extension-manifest';
export * from './document-panes';

export type DocumentContent = JSONContent;
export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';
export function canEditRole(role: unknown): role is 'owner' | 'editor' { return role === 'owner' || role === 'editor'; }
export type SyncMode = 'immediate' | 'fixed' | 'adaptive';
export type ChatReplyPreview = { id: string; body: string; user: { id: string; name: string } };
export type ChatMessage = {
  id: string; documentId: string; user: { id: string; name: string }; recipientId: string | null;
  body: string; createdAt: string; sequence: number; clientMessageId: string; replyTo: ChatReplyPreview | null;
};
export const CONTENT_FIELD = 'content';
export const emptyContent: DocumentContent = { type: 'doc', content: [{ type: 'paragraph' }] };
export { safeFontFamily, paragraphBorderSides, PARAGRAPH_BORDER_SIDES, validBulletGlyph, editorSchema, makeEditorExtensions, publishTocPages, EDITOR_FONTS, EDITOR_FONT_SIZES, isSafeLink, isSafeColor, isSafeEmbeddedImage, MAX_EMBEDDED_IMAGE_BYTES, isSafeEquation, isRenderableEquation, equationHTML } from './editor-schema';
export { detectRecoveryOverlap, detectRecoveryLayout, retainTableRecoveryEvidence, type RecoveryReviewItem } from './recovery';
export { duplicateReplacements, wouldDuplicateReplacement } from './duplicate-replacement';
export { accountEmailSchema } from './form-validation';
export * from './page-layout';
export * from './pdf-watermark';
export * from './paragraph-styles';
export * from './asset-reference';
export * from './image-edit';
export * from './image-layout';
export { validTabStops, parseTabStops, nextTabWidth, type TabStop } from './tab-stops';
export { isFootnoteId, newFootnoteId, listFootnotes, footnoteAtSelection } from './footnotes';
export * from './running-region';
export * from './visual-objects';
export * from './chart-source';
export { isBookmarkId, isBookmarkLabel, isBookmarkLink, listBookmarks, MAX_BOOKMARK_LABEL, newBookmarkId, remapPastedBookmarks } from './bookmarks';
export { patchMergeBlocks, patchMergeStructure } from './merge/patch';
export { tablePermutation } from './merge/table-permutation';
export { pinnedHeaderCount,axisGroups,permuteTable } from './table-order';
export { captureExperimentalOrderLog,captureExperimentalProtectedTopology,findRemovedExperimentalTableAnchors,validateExperimentalProtectedTopology,validateExperimentalOrderTransition,inspectExperimentalOrder,proposeExperimentalOrder,projectExperimentalDocument,resolveExperimentalCell,experimentalEffectiveOrder,experimentalExportSnapshot,planExperimentalOrderMerge,planExperimentalContentMerge,applyExperimentalOrderMerge,restoreExperimentalOrder,planExperimentalTopologyReview,reviewExperimentalTopology,reviewExperimentalVisibility,reviewExperimentalCellMerge,type ExperimentalOrderMergeChoice } from './experimental-table-order';
export { resolveMergePlan, needsMergeChoice } from './merge/resolve';
export { inspectMergePreservation, inspectMergeTargetPreservation, manualMergeConflicts } from './merge/verification';
export { referenceInventory, newBrokenReferences, referenceMergeWarnings } from './merge/reference-integrity';
export { planManualPatch, patchManualContent, AmbiguousManualPatch } from './merge/manual-patch';
export { plainMergeParagraph } from './merge/types';
export type { MergeChange, MergeChoice, MergePlan, MergeReceipt } from './merge/types';
export * from './training/types';
export * from './training/hybrid';
export * from './training/quality';

export function validateContent(content: unknown): DocumentContent {
  if (!content || typeof content !== 'object') throw new Error('Invalid document content');
  validateFormatting(content as DocumentContent);
  const json = JSON.stringify(content);
  if (json.length > 2_000_000) throw new Error('Document exceeds the supported content limit');
  const node = editorSchema.nodeFromJSON(content);
  if (node.type.name !== 'doc') throw new Error('Document must have a doc root');
  node.check();
  return node.toJSON() as DocumentContent;
}

export function createYDoc(content: DocumentContent = emptyContent): Y.Doc {
  return prosemirrorJSONToYDoc(editorSchema, validateContent(content), CONTENT_FIELD);
}

export function readContent(doc: Y.Doc): DocumentContent {
  const content = yDocToProsemirrorJSON(doc, CONTENT_FIELD) as DocumentContent;
  return content.content?.length ? content : structuredClone(emptyContent);
}

/** Apply an approved replacement as new edits in the destination's existing history. */
export function writeContent(doc: Y.Doc, content: DocumentContent): void {
  const source = createYDoc(content);
  const replacement = source.getXmlFragment(CONTENT_FIELD).toArray().map((node) => {
    if (!(node instanceof Y.XmlElement) && !(node instanceof Y.XmlText)) throw new Error('Unsupported document node');
    return node.clone();
  });
  const target = doc.getXmlFragment(CONTENT_FIELD);
  doc.transact(() => {
    if (target.length) target.delete(0, target.length);
    target.insert(0, replacement);
  }, 'approved-merge');
  source.destroy();
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function contentToText(content: DocumentContent): string {
  if (content.type === 'text') return content.text ?? '';
  if(content.type==='citationInline'||content.type==='citationEntry'||content.type==='citationBibliography')return citationText(content.type,content.attrs);
  if(content.type==='smartChip')return chipText(content.attrs);
  if(content.type==='documentPane')return String(content.attrs?.title??'Tab')+'\n'+(content.content??[]).map(contentToText).join('\n');
  if (content.type === 'equationBlock' || content.type === 'equationInline') return String(content.attrs?.latex ?? '');
  if (content.type==='drawingBlock'||content.type==='chartBlock') return visualText(content.type==='drawingBlock'?'drawing':'chart',content.attrs?.data);
  if (content.type === 'documentToc') return 'Mục lục';
  if (content.type === 'embeddedImage'||content.type==='inlineImage') return String(content.attrs?.alt || 'Ảnh');
  if (content.type === 'pageBreak' || content.type === 'sectionBreak' || content.type === 'columnBreak') return '\n';
  if (content.type === 'hardBreak') return '\n';
  if (content.type === 'footnoteParagraphBreak') return '\n\n';
  if (content.type === 'documentTab') return '\t';
  const separator = ['doc', 'bulletList', 'orderedList', 'listItem', 'columnRegion'].includes(content.type ?? '') ? '\n' : '';
  return (content.content ?? []).map(contentToText).join(separator);
}

export { textEditUnits, splitSuggestionUnits, type TextEdit } from './suggestion-units';
export * from './assistant/types';
export {isStandaloneAssistantRequest,isStandaloneAssistantFollowup,requestedWordCheck} from './assistant/request-intent';
export {routeTasks,editTasks,providerPreviewTasks,isBroadReadTask,isDocumentOverview} from './assistant/route-tasks';
export * from './assistant-edit';

export {isWordTextRange} from './word-text-range';

export * from './word-named-style';
