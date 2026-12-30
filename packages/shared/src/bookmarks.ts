import { Node } from '@tiptap/core';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, Selection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { newFootnoteId } from './footnotes';
import { isChartTableId,newChartTableId } from './chart-source';
import { parseVisual } from './visual-objects';

export const MAX_BOOKMARK_LABEL = 100;

export function isBookmarkId(value: unknown): value is string {
  return typeof value === 'string' && /^bm_[a-f\d]{32}$/u.test(value);
}

export function isBookmarkLink(value: unknown): value is `#bm_${string}` {
  return typeof value === 'string' && value.startsWith('#') && isBookmarkId(value.slice(1));
}

export function isBookmarkLabel(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= MAX_BOOKMARK_LABEL && !/[\x00-\x1f\x7f]/u.test(value);
}

export function newBookmarkId() {
  return 'bm_' + crypto.randomUUID().replaceAll('-', '');
}

export function listBookmarks(doc: ProseMirrorNode) {
  const items: { id: string; label: string; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'bookmark' && isBookmarkId(node.attrs.id) && isBookmarkLabel(node.attrs.label)) {
      items.push({ id: node.attrs.id, label: node.attrs.label, pos });
    }
  });
  return items;
}

/** Transfer bookmarks and their links together, also when two peers paste offline. */
export function remapPastedBookmarks(slice: Slice): Slice {
  const nodeIds = new Map<ProseMirrorNode, string>();
  const destinations = new Map<string, string>();
  const tableIds = new Map<ProseMirrorNode,string>();
  const tableDestinations=new Map<string,string>();
  slice.content.descendants(node => {
    if(node.type.name==='table'&&isChartTableId(node.attrs.chartTableId)){const next=newChartTableId();tableIds.set(node,next);if(!tableDestinations.has(node.attrs.chartTableId))tableDestinations.set(node.attrs.chartTableId,next);}
    if (node.type.name === 'footnote') { nodeIds.set(node, newFootnoteId()); return; }
    if (node.type.name !== 'bookmark') return;
    const id = node.attrs.id as string;
    const next = newBookmarkId();
    if (!destinations.has(id)) destinations.set(id, next);
    nodeIds.set(node, next);
  });
  if (!nodeIds.size&&!tableIds.size) return slice;
  function rewrite(fragment: Fragment): Fragment {
    const result: ProseMirrorNode[] = [];
    fragment.forEach(node => {
      const next = nodeIds.get(node);
      const marks = node.marks.map(mark => {
        if (mark.type.name !== 'link' || !isBookmarkLink(mark.attrs.href)) return mark;
        const replacement = destinations.get(mark.attrs.href.slice(1));
        return replacement ? mark.type.create({ ...mark.attrs, href: '#' + replacement }) : mark;
      });
      const tableId=tableIds.get(node);
      const chart=node.type.name==='chartBlock'?parseVisual('chart',node.attrs.data):undefined;
      const replacement=chart?.source?tableDestinations.get(chart.source.tableId):undefined;
      if(tableId){result.push(node.type.create({...node.attrs,chartTableId:tableId},rewrite(node.content),marks));return;}
      if(chart?.source&&replacement){result.push(node.type.create({...node.attrs,data:JSON.stringify({...chart,source:{...chart.source,tableId:replacement}})},null,marks));return;}
      const updated = next ? node.type.create({ ...node.attrs, id: next }, rewrite(node.content), node.marks) : node.copy(rewrite(node.content));
      result.push(updated.mark(marks));
    });
    return Fragment.fromArray(result);
  }
  return new Slice(rewrite(slice.content), slice.openStart, slice.openEnd);
}

export const Bookmark = Node.create({
  name: 'bookmark', inline: true, group: 'inline', atom: true, selectable: true,
  addAttributes() {
    return { id: { default: null, rendered: false }, label: { default: null, rendered: false } };
  },
  parseHTML: () => [{
    tag: 'span[data-bookmark-id]',
    getAttrs(element) {
      const id = element.getAttribute('data-bookmark-id'), label = element.getAttribute('data-bookmark-label');
      return isBookmarkId(id) && isBookmarkLabel(label) ? { id, label } : false;
    },
  }],
  renderHTML: ({ node }) => ['span', {
    id: node.attrs.id, 'data-bookmark-id': node.attrs.id, 'data-bookmark-label': node.attrs.label,
    class: 'document-bookmark', title: node.attrs.label, 'aria-label': 'Dấu trang ' + node.attrs.label,
  }],
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        transformPasted: remapPastedBookmarks,
        decorations(state) {
          const ids = new Set(listBookmarks(state.doc).map(item => item.id));
          const missing: Decoration[] = [];
          state.doc.descendants((node, pos) => {
            if (!node.isInline) return;
            const href = node.marks.find(mark => mark.type.name === 'link')?.attrs.href;
            if (isBookmarkLink(href) && !ids.has(href.slice(1))) missing.push(Decoration.inline(pos, pos + node.nodeSize, { class: 'missing-document-reference', title: 'Đích tham chiếu không còn tồn tại', 'aria-invalid': 'true' }));
          });
          return DecorationSet.create(state.doc, missing);
        },
        handleClick(view, _position, event) {
          const link = event.target instanceof Element ? event.target.closest('a') : null;
          const href = link?.getAttribute('href');
          if (!isBookmarkLink(href)) return false;
          event.preventDefault();
          const destination = listBookmarks(view.state.doc).find(item => item.id === href.slice(1));
          if (!destination) return true;
          const target = view.nodeDOM(destination.pos);
          if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center' });
          const { tr, doc } = view.state;
          view.dispatch(tr.setSelection(Selection.near(doc.resolve(destination.pos + 1), 1)).setMeta('addToHistory', false));
          return true;
        },
      },
    })];
  },
});
