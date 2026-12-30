'use client';

import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Selection } from '@tiptap/pm/state';
import { isBookmarkId, isBookmarkLabel, listBookmarks, MAX_BOOKMARK_LABEL, validateContent } from '@converge/shared';
import { Modal } from './ui';

export function navigateBookmark(editor: Editor, id: string) {
  if (editor.isDestroyed || !isBookmarkId(id)) return false;
  const item = listBookmarks(editor.state.doc).find(entry => entry.id === id);
  if (!item) return false;
  const target = editor.view.nodeDOM(item.pos);
  if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center' });
  editor.view.dispatch(editor.state.tr.setSelection(Selection.near(editor.state.doc.resolve(item.pos + 1), 1)).setMeta('addToHistory', false));
  return true;
}

/** A copied URL identifies an authorized branch and stable anchor, never a
 * character offset. Resolve only after the editor has received its content. */
export function useBookmarkDeepLink(editor: Editor | null, branchId: string, ready: boolean, report: (message: string) => void) {
  const resolved = useRef('');
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    function resolve() {
      if (!editor || editor.isDestroyed) return;
      const url = new URL(window.location.href), id = url.hash.slice(1);
      if (!isBookmarkId(id)) { resolved.current = ''; return; }
      const branch = url.searchParams.get('branch');
      if (branch && branch !== branchId) return;
      const token = branchId + ':' + id;
      if (resolved.current === token) return;
      if (navigateBookmark(editor, id)) resolved.current = token;
      else if (ready) { report('Dấu trang trong liên kết không còn tồn tại trên nhánh này.'); resolved.current = token; }
    }
    resolve();
    editor.on('update', resolve); window.addEventListener('hashchange', resolve);
    return () => { editor.off('update', resolve); window.removeEventListener('hashchange', resolve); };
  }, [editor, branchId, ready, report]);
}

export function BookmarkManager({ editor, branchId, writable, onClose }: { editor: Editor; branchId: string; writable: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [rename, setRename] = useState<{ id: string; old: string; value: string }>();
  const [confirm, setConfirm] = useState<string>();
  const [notice, setNotice] = useState('');
  const [version, update] = useState(0);
  useEffect(() => {
    const changed = () => update(v => v + 1);
    editor.on('update', changed);
    return () => { editor.off('update', changed); };
  }, [editor]);
  void version;
  const entries = listBookmarks(editor.state.doc);
  function countLinks(id: string) {
    let count = 0;
    editor.state.doc.descendants(node => { if (node.marks.some(mark => mark.type.name === 'link' && mark.attrs.href === '#' + id)) count++; });
    return count;
  }
  async function copy(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('branch', branchId); url.hash = id;
    try { await navigator.clipboard.writeText(url.toString()); setNotice('Đã sao chép liên kết dấu trang.'); }
    catch { setNotice('Không truy cập được bảng nhớ tạm.'); }
  }
  function mutate(id: string, label?: string) {
    if (!writable || !editor.isEditable || editor.isDestroyed) return;
    const item = listBookmarks(editor.state.doc).find(entry => entry.id === id);
    if (!item) { setNotice('Dấu trang không còn tồn tại.'); return; }
    const node = editor.state.doc.nodeAt(item.pos)!;
    const tr = editor.state.tr;
    if (label !== undefined) {
      if (!isBookmarkLabel(label.trim()) || rename?.old !== item.label) { setNotice('Tên dấu trang không hợp lệ hoặc vừa thay đổi.'); return; }
      tr.setNodeMarkup(item.pos, undefined, { ...node.attrs, label: label.trim() });
    } else tr.delete(item.pos, item.pos + node.nodeSize);
    try { validateContent(tr.doc.toJSON()); editor.view.dispatch(tr); setRename(undefined); setConfirm(undefined); setNotice(label !== undefined ? 'Đã đổi tên dấu trang.' : 'Đã xóa dấu trang; liên kết còn lại sẽ được cảnh báo.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Không cập nhật được dấu trang.'); }
  }
  return <Modal title="Quản lý dấu trang" onClose={onClose}>
    <label className="field">Tìm dấu trang<input value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="bookmark-manager-list">
      {entries.filter(entry=>entry.label.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi'))).map(entry=><section key={entry.id} className="bookmark-manager-item">
        <strong>{entry.label}</strong><small>{countLinks(entry.id)} vùng văn bản tham chiếu</small>
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={()=>{if(navigateBookmark(editor,entry.id))onClose();}}>Đi đến</button>
          <button type="button" className="button secondary" onClick={()=>void copy(entry.id)}>Sao chép liên kết</button>
          {writable && <><button type="button" className="button secondary" onClick={()=>{setRename({id:entry.id,old:entry.label,value:entry.label});setConfirm(undefined);}}>Đổi tên</button><button type="button" className="button secondary" onClick={()=>{setConfirm(entry.id);setRename(undefined);}}>Xóa</button></>}
        </div>
        {rename?.id===entry.id && <form onSubmit={e=>{e.preventDefault();mutate(entry.id,rename.value);}}><label className="field">Tên mới<input value={rename.value} maxLength={MAX_BOOKMARK_LABEL} onChange={e=>setRename({...rename,value:e.target.value})}/></label><button className="button primary" type="submit">Lưu tên</button></form>}
        {confirm===entry.id && <div><p role="alert">Xóa dấu trang sẽ làm các liên kết tham chiếu đến nó mất đích. Bạn có muốn tiếp tục?</p><button type="button" className="button primary" onClick={()=>mutate(entry.id)}>Xác nhận xóa</button><button type="button" className="button secondary" onClick={()=>setConfirm(undefined)}>Hủy</button></div>}
      </section>)}
      {!entries.length && <p>Chưa có dấu trang.</p>}
    </div>
    {notice && <p role="status">{notice}</p>}
  </Modal>;
}
