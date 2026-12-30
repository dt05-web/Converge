import { Node } from '@tiptap/core';
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model';
import { EditorState, NodeSelection, Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import { StepMap } from '@tiptap/pm/transform';
import { baseKeymap, toggleMark } from '@tiptap/pm/commands';
import { keymap } from '@tiptap/pm/keymap';

export function isFootnoteId(id: unknown): id is string {
  return typeof id === 'string' && /^fn_[a-f0-9]{32}$/u.test(id);
}

export function newFootnoteId() {
  return 'fn_' + crypto.randomUUID().replaceAll('-', '');
}

/** Numbering is a projection of document order, never a CRDT attribute. */
export function listFootnotes(doc: PMNode) {
  const items: { id: string; pos: number; number: number; node: PMNode }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'footnote') return;
    if (isFootnoteId(node.attrs.id)) items.push({ id: node.attrs.id, pos, number: items.length + 1, node });
    return false;
  });
  return items;
}

export function footnoteAtSelection(state: EditorState) {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.type.name === 'footnote') return { pos: selection.from, node: selection.node };
  const { $from, $to } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'footnote' && $to.depth >= depth && $from.start(depth) === $to.start(depth)) {
      return { pos: $from.before(depth), node: $from.node(depth) };
    }
  }
  return undefined;
}

const numberingKey = new PluginKey<DecorationSet>('footnote-numbering');
function numbering(doc: PMNode) {
  return DecorationSet.create(doc, listFootnotes(doc).map(note =>
    Decoration.node(note.pos, note.pos + note.node.nodeSize, { 'data-footnote-number': String(note.number), 'aria-label': 'Chú thích ' + note.number })));
}

/** The editable note body is part of the shared tree, not an opaque JSON attr.
 * A nested PM view maps its steps into the outer transaction at the current
 * node position. This avoids the browser's ambiguous inline-node selection
 * boundaries while preserving fine-grained Yjs text edits. */
// Distinguish paragraph boundaries from soft line breaks in the CRDT.
// Existing notes remain valid without rewriting the collaborative document.
export const FootnoteParagraphBreak = Node.create({
  name:'footnoteParagraphBreak',inline:true,atom:true,selectable:false,
  parseHTML:()=>[{tag:'br[data-footnote-paragraph-break]',priority:1000}],
  renderHTML:()=>['br',{'data-footnote-paragraph-break':'true'}],
  renderText:()=> '\n\n',
});
export const Footnote = Node.create({
  name: 'footnote',
  group: 'inline', inline: true, atom: true, content: '(text | hardBreak | footnoteParagraphBreak)*', marks: '_',
  selectable: true, isolating: true,
  addAttributes() {
    return { id: { default: null, rendered: false } };
  },
  parseHTML: () => [{
    tag: 'span[data-footnote-id]',
    getAttrs(element) {
      const id = element.getAttribute('data-footnote-id');
      return isFootnoteId(id) ? { id } : false;
    },
  }],
  renderHTML: ({ node }) => ['span', { 'data-footnote-id': node.attrs.id, class: 'document-footnote' }, 0],
  addNodeView() {
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const outer = editor.view;
      const dom = document.createElement('span');
      dom.className = 'document-footnote';
      dom.dataset.footnoteId = node.attrs.id;
      dom.contentEditable = 'false';
      const preview = document.createElement('span');
      preview.className = 'footnote-preview';
      dom.append(preview);
      let inner: EditorView | undefined;
      let host: HTMLElement | undefined;
      const serializer = DOMSerializer.fromSchema(outer.state.schema);
      function renderPreview() {
        preview.replaceChildren();
        if (!inner) preview.append(serializer.serializeFragment(node.content, { document: dom.ownerDocument }));
        preview.hidden = !!inner;
      }
      renderPreview();
      let paper: Element | null = null;
      function attachPaper() {
        const next = outer.dom.closest('.document-paper');
        if (next !== paper) {
          paper?.removeEventListener('converge-footnote-layout',placeEditor);
          paper=next;paper?.addEventListener('converge-footnote-layout',placeEditor);
        }
      }
      function placeEditor() {
        attachPaper();
        if (!host || !(paper instanceof HTMLElement) || paper.dataset.paged !== 'true') {
          if (host) { host.style.removeProperty('top'); host.style.removeProperty('left'); host.style.removeProperty('width'); }
          return;
        }
        const body = paper.querySelector<HTMLElement>('[data-footnote-body="' + node.attrs.id + '"] .footnote-body-content');
        if (!body) return;
        const from = dom.getBoundingClientRect(), to = body.getBoundingClientRect();
        const scale = paper.offsetWidth > 0 ? paper.getBoundingClientRect().width / paper.offsetWidth : 1;
        Object.assign(host.style, { top:(to.top-from.top)/scale+'px',left:(to.left-from.left)/scale+'px',width:to.width/scale+'px' });
      }
      function close() {
        inner?.destroy(); inner = undefined;
        host?.remove(); host = undefined;
        dom.classList.remove('ProseMirror-selectednode');
        renderPreview();
      }
      function applyInner(tr: Transaction) {
        const current = inner;
        const pos = getPos();
        if (!current || pos === undefined || !outer.editable) return;
        const { state, transactions } = current.state.applyTransaction(tr);
        if (tr.getMeta('footnote-from-outer')) { current.updateState(state); return; }
        const outerTr = outer.state.tr;
        const mapping = StepMap.offset(pos + 1);
        for (const transaction of transactions) for (const step of transaction.steps) {
          const mapped = step.map(mapping);
          if (mapped) outerTr.step(mapped);
        }
        if (outerTr.docChanged) outerTr.doc.check();
        current.updateState(state);
        if (outerTr.docChanged) outer.dispatch(outerTr);
      }
      function open() {
        dom.classList.add('ProseMirror-selectednode');
        if (inner || !outer.editable) return;
        host = document.createElement('span'); host.className = 'footnote-editor';
        dom.append(host);
        const schema = node.type.schema;
        const mark = (name: string) => toggleMark(schema.marks[name]!);
        const lineBreak = (state: EditorState, dispatch?: (tr: Transaction) => void) => {
          dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hardBreak!.create()).scrollIntoView()); return true;
        };
        const paragraphBreak = (state: EditorState, dispatch?: (tr: Transaction) => void) => {
          dispatch?.(state.tr.replaceSelectionWith(schema.nodes.footnoteParagraphBreak!.create()).scrollIntoView()); return true;
        };
        const undo = () => editor.commands.undo();
        const redo = () => editor.commands.redo();
        const state = EditorState.create({
          doc: node,
          selection: node.textContent === 'Nội dung chú thích'
            ? TextSelection.create(node, 0, node.content.size) : TextSelection.create(node, node.content.size),
          plugins: [keymap({ 'Mod-b': mark('bold'), 'Mod-i': mark('italic'), 'Mod-u': mark('underline'), Enter: paragraphBreak, 'Shift-Enter': lineBreak,
            'Mod-z': undo, 'Mod-y': redo, 'Mod-Shift-z': redo,
            'Mod-Home': (state, dispatch) => { dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, 0))); return true; },
            'Mod-End': (state, dispatch) => { dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size))); return true; },
            Escape: () => {
              const pos = getPos();
              if (pos !== undefined) {
                outer.dispatch(outer.state.tr.setSelection(TextSelection.create(outer.state.doc, pos + node.nodeSize)));
                outer.focus();
              }
              return true;
            } }), keymap(baseKeymap)],
        });
        inner = new EditorView(host, { state, dispatchTransaction: applyInner, attributes: { 'aria-label': 'Nội dung chú thích', role: 'textbox' },
          editable: () => outer.editable });
        renderPreview();
        placeEditor();
        // An outer command may focus the main editor after selection dispatch.
        queueMicrotask(() => { if (inner && outer.editable && footnoteAtSelection(outer.state)?.node.attrs.id === node.attrs.id) { placeEditor(); inner.focus(); host?.scrollIntoView({block:'nearest'}); } });
      }
      return {
        dom,
        selectNode: open,
        deselectNode: close,
        update(next) {
          if (next.type !== node.type || next.attrs.id !== node.attrs.id) return false;
          node = next;
          if (inner && !outer.editable) close();
          if (inner) {
            const state = inner.state;
            const start = next.content.findDiffStart(state.doc.content);
            if (start !== null) {
              const end = next.content.findDiffEnd(state.doc.content)!;
              let { a: newEnd, b: oldEnd } = end;
              const overlap = start - Math.min(newEnd, oldEnd);
              if (overlap > 0) { newEnd += overlap; oldEnd += overlap; }
              inner.dispatch(state.tr.replace(start, oldEnd, next.slice(start, newEnd)).setMeta('footnote-from-outer', true));
            }
          }
          renderPreview();
          return true;
        },
        stopEvent(event) { return !!host?.contains(event.target as globalThis.Node); },
        ignoreMutation() { return true; },
        destroy: () => { paper?.removeEventListener('converge-footnote-layout',placeEditor);close(); },
      };
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: numberingKey,
      state: {
        init: (_, state) => numbering(state.doc),
        apply: (tr, previous) => tr.docChanged ? numbering(tr.doc) : previous,
      },
      props: {
        decorations: state => numberingKey.getState(state),
        handleClickOn(view, _pos, node, nodePos, event, direct) {
          if (!direct || node.type.name !== 'footnote') return false;
          if (!view.editable) {
            view.dom.closest('.document-paper')?.querySelector('[data-footnote-body="'+node.attrs.id+'"]')?.scrollIntoView({block:'center'});
            return true;
          }
          const target = event.target;
          if (!(target instanceof HTMLElement) || target.closest('.footnote-editor')) return false;
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)));
          return true;
        },
      },
    })];
  },
});
