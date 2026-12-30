import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/react';
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap';
import type { Doc } from 'yjs';
import { applySectionLayout, isValidPageGeometry, pageGeometry, readPageLayout, readSectionOverrides, validateContent, writePageLayout, type PageGeometry, type PageLayout } from '@converge/shared';

export type GeometryScope = 'all' | 'current' | 'selection' | 'first';
export const geometryFields = ['size', 'customWidth', 'customHeight', 'landscape', 'top', 'bottom', 'left', 'right'] as const;
export type GeometryField = typeof geometryFields[number];
type Range = { from: number; to: number };
type Section = { start: number; end: number; marker: number | null; layout: PageLayout; override: PageGeometry | null };
const equal = (a: PageGeometry, b: PageGeometry) => geometryFields.every(key => a[key] === b[key]);

export function sectionLayouts(doc: PMNode, base: PageLayout): Section[] {
  const sections: Section[] = [{ start: 0, end: doc.content.size, marker: null, layout: base, override: null }];
  doc.forEach((node, pos) => {
    if (node.type.name !== 'sectionBreak') return;
    const previous = sections[sections.length - 1]!;
    const overrides = readSectionOverrides(node.attrs);
    const start = pos + node.nodeSize;
    previous.end = start;
    sections.push({ start, end: doc.content.size, marker: pos, layout: applySectionLayout(previous.layout, overrides), override: overrides.geometry ?? null });
  });
  return sections;
}

export function sectionIndex(sections: Section[], pos: number) {
  let index = 0;
  for (let i = 1; i < sections.length; i++) if (sections[i]!.start <= pos) index = i;
  return index;
}

/** Preserve the effective geometry of excluded sections, including inherited geometry.
 *  Selection is half-open: ending exactly at the next section's start excludes it. */
export function planSectionGeometry(doc: PMNode, base: PageLayout, range: Range, scope: GeometryScope, patch: Partial<PageGeometry>) {
  const sections = sectionLayouts(doc, base);
  const current = sectionIndex(sections, range.from);
  const last = range.from === range.to ? current : sectionIndex(sections, range.to - 1);
  const selected = (index: number) => scope === 'all' || (scope === 'first' ? index === 0 : scope === 'current' ? index === current : index >= current && index <= last);
  const desired = sections.map((section, index) => ({ ...pageGeometry(section.layout), ...(selected(index) ? patch : {}) }));
  if (!desired.every(isValidPageGeometry)) throw new Error('Invalid section geometry');
  const updates: { pos: number; geometry: PageGeometry }[] = [];
  for (let index = 1; index < sections.length; index++) {
    const section = sections[index]!;
    const geometry = desired[index]!;
    const inherited = section.override ?? desired[index - 1]!;
    if (!equal(inherited, geometry)) updates.push({ pos: section.marker!, geometry });
  }
  return { base: { ...base, ...desired[0]! }, updates };
}

export function applyScopedGeometry(editor: Editor, ydoc: Doc, snapshot: { doc: PMNode; base: PageLayout; range: Range }, scope: GeometryScope, patch: Partial<PageGeometry>) {
  if (editor.isDestroyed || !editor.isEditable || editor.state.doc !== snapshot.doc) return false;
  const latest = readPageLayout(ydoc);
  if (!equal(latest, snapshot.base)) return false;
  const plan = planSectionGeometry(snapshot.doc, latest, snapshot.range, scope, patch);
  const tr = editor.state.tr;
  for (const { pos, geometry } of plan.updates) {
    const node = tr.doc.nodeAt(pos)!;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, geometry });
  }
  validateContent(tr.doc.toJSON());
  if (!tr.docChanged && equal(latest, plan.base)) return true;
  const manager = yUndoPluginKey.getState(editor.state)?.undoManager;
  if (!manager) return false;
  manager.addToScope(ydoc.getMap('pageLayout'));
  manager.stopCapturing();
  // The map and editor transaction share a local Yjs origin and one undo item.
  ydoc.transact(() => {
    writePageLayout(ydoc, plan.base);
    if (tr.docChanged) editor.view.dispatch(tr);
  }, ySyncPluginKey);
  manager.stopCapturing();
  return true;
}
