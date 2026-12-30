'use client';

import { useState } from 'react';
import type { Editor } from '@tiptap/react';
import { isBookmarkLabel, listBookmarks, MAX_BOOKMARK_LABEL, newBookmarkId, validateContent } from '@converge/shared';
import { Modal } from './ui';

export type ReferenceAction = 'bookmark' | 'bookmarkLink' | 'headingLink' | 'bookmarkManager';

export function DocumentReferences({ action, editor, onClose }: { action: ReferenceAction; editor: Editor; onClose: () => void }) {
  const [initial] = useState(() => ({ doc: editor.state.doc, selection: editor.state.selection }));
  const [label, setLabel] = useState(() => initial.doc.textBetween(initial.selection.from, initial.selection.to, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, MAX_BOOKMARK_LABEL));
  const bookmarks = listBookmarks(editor.state.doc);
  const headings: { id: string; label: string; pos: number; anchor?: string }[] = [];
  initial.doc.descendants((node, pos) => {
    if (node.type.name !== 'heading' || !node.textContent.trim()) return;
    const anchor = listBookmarks(node)[0]?.id;
    headings.push({ id: 'heading:' + pos, label: node.textContent.trim().slice(0, MAX_BOOKMARK_LABEL), pos, anchor });
  });
  const targets = action === 'headingLink' ? headings : bookmarks;
  const [destination, setDestination] = useState(() => targets[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const creating = action === 'bookmark';

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (editor.isDestroyed || !editor.isEditable || editor.state.doc !== initial.doc || !editor.state.selection.eq(initial.selection)) {
      setError('Tài liệu hoặc vùng chọn vừa thay đổi. Hãy mở lại hộp thoại.');
      return;
    }
    const { selection, tr, schema } = editor.state;
    if (!selection.$from.parent.isTextblock) { setError('Đặt con trỏ trong văn bản.'); return; }
    if (creating) {
      if (!isBookmarkLabel(label.trim())) { setError('Nhập tên dấu trang tối đa 100 ký tự.'); return; }
      tr.insert(selection.from, schema.nodes.bookmark!.create({ id: newBookmarkId(), label: label.trim() }));
    } else {
      let id = destination;
      if (action === 'headingLink') {
        const heading = headings.find(item => item.id === destination);
        if (!heading) { setError('Chọn tiêu đề trong tài liệu.'); return; }
        id = heading.anchor ?? newBookmarkId();
        if (!heading.anchor) tr.insert(heading.pos + 1, schema.nodes.bookmark!.create({ id, label: heading.label.replace(/\s+/gu, ' ') }));
      } else if (!bookmarks.some(bookmark => bookmark.id === destination)) { setError('Chọn một dấu trang trong tài liệu.'); return; }
      const link = schema.marks.link!.create({ href: '#' + id, target: '_self', rel: null });
      if (selection.empty) {
        if (!label.trim()) { setError('Nhập nội dung liên kết.'); return; }
        tr.replaceSelectionWith(schema.text(label.trim(), [link]), false);
      } else tr.addMark(tr.mapping.map(selection.from, 1), tr.mapping.map(selection.to, -1), link);
    }
    try {
      validateContent(tr.doc.toJSON());
      editor.view.dispatch(tr.scrollIntoView());
      onClose();
      editor.view.focus();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không lưu được dấu trang.');
    }
  }

  return <Modal title={creating ? 'Dấu trang' : action === 'headingLink' ? 'Liên kết đến tiêu đề' : 'Liên kết đến dấu trang'} onClose={onClose}>
    <form onSubmit={submit}>
      {(creating || initial.selection.empty) && <label className="field">{creating ? 'Tên dấu trang' : 'Nội dung liên kết'}
        <input autoFocus maxLength={MAX_BOOKMARK_LABEL} value={label} onChange={event => setLabel(event.target.value)} required />
      </label>}
      {!creating && <><label className="field">Tìm đích tham chiếu<input value={query} onChange={event => { setQuery(event.target.value); setDestination(''); }} /></label><label className="field">{action === 'headingLink' ? 'Tiêu đề đích' : 'Dấu trang đích'}<select aria-label={action === 'headingLink' ? 'Tiêu đề đích' : 'Dấu trang đích'} value={destination} onChange={event => setDestination(event.target.value)}>
        <option value="" disabled>Chọn đích</option>
        {targets.filter(item => item.label.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi'))).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label></>}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions"><button className="button primary" type="submit">{creating ? 'Tạo dấu trang' : 'Chèn liên kết'}</button></div>
    </form>
  </Modal>;
}
