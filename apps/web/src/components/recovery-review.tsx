"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { contentToText, type DocumentContent } from '@converge/shared';
import { AlertTriangle, CheckCheck, FileSearch, RefreshCw } from 'lucide-react';
import { api, errorMessage, formatDate } from '@/lib/api';
import { Modal, Notice } from './ui';
import './recovery-review.css';
import {RecoveryCellCopy} from './recovery-cell-copy';
import { RecoveryNotifications } from './recovery-notifications';

type RecoveryItem = { blockIndex: number | null; base: string; local: string; server: string; merged: string; kind: 'text' | 'structure' | 'format' | 'layout'; hasRichEvidence?:boolean; duplicatePrevented?:boolean };
type Recovery = { id: string; author: { id: string; name: string }; createdAt: string; resolved: boolean; resolvedAt: string | null; revision: number; items: RecoveryItem[] };
type RecoveryResponse = { recoveries: Recovery[]; currentRevision: number; openCount: number; nextOffset: number | null };
type RecoverySession = { documentId: string; subscribeRecovery?: (listener: () => void) => () => void };

function locateUnchangedText(editor: Editor | null, item: RecoveryItem) {
  if (!editor || item.kind==='layout' || !item.merged.trim()) return null;
  const matches: Array<{ from: number; to: number }> = [];
  editor.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.textContent === item.merged) matches.push({ from: position + 1, to: position + node.nodeSize - 1 });
  });
  // A quotation that moved, was edited or occurs twice must not select a
  // different paragraph just because its old block index is still present.
  return matches.length === 1 ? matches[0]! : null;
}

export function RecoveryReview({ session, branchId, editor, canEdit, saved }: { session: RecoverySession; branchId: string; editor: Editor | null; canEdit: boolean; saved: boolean }) {
  const [data, setData] = useState<RecoveryResponse>({ recoveries: [], currentRevision: 0, openCount: 0, nextOffset: null });
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [paging, setPaging] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewRevision, setReviewRevision] = useState<number | null>(null);
  const [reviewText, setReviewText] = useState('');
  const alive = useRef(true);
  const openRef = useRef(false);
  const sequence = useRef(0);
  const loadedLimit = useRef(100);
  const root = `/documents/${session.documentId}/branches/${branchId}/recoveries`;
  const contentPath = `/documents/${session.documentId}/branches/${branchId}/content`;

  const refresh = useCallback(async (showError = false) => {
    const request = ++sequence.current;
    try {
      const response = await api<RecoveryResponse>(root);
      // Keep pages the reviewer explicitly loaded visible across polling.
      // Re-read their ordered offsets so new/resolved reports cannot leave
      // stale cards or duplicates in an appended client-only list.
      while (response.nextOffset != null && response.recoveries.length < loadedLimit.current && response.recoveries.filter(recovery => !recovery.resolved).length < response.openCount) {
        const page = await api<RecoveryResponse>(`${root}?offset=${response.nextOffset}`);
        response.recoveries = [...new Map([...response.recoveries, ...page.recoveries].map(recovery => [recovery.id, recovery])).values()];
        response.currentRevision = page.currentRevision;
        response.openCount = page.openCount;
        response.nextOffset = page.nextOffset;
      }
      if (alive.current && request === sequence.current) {
        setData(response);
        if (showError) setError('');
      }
      return response;
    } catch (failure) {
      if (alive.current && request === sequence.current && (showError || openRef.current) && navigator.onLine) setError(errorMessage(failure));
      return null;
    }
  }, [root]);

  useEffect(() => {
    alive.current = true;
    const poll = () => { if (navigator.onLine && document.visibilityState !== 'hidden') void refresh(); };
    poll();
    const interval = setInterval(poll, 3000);
    const unsubscribe = session.subscribeRecovery?.(poll);
    window.addEventListener('focus', poll);
    window.addEventListener('online', poll);
    return () => {
      alive.current = false;
      ++sequence.current;
      clearInterval(interval);
      unsubscribe?.();
      window.removeEventListener('focus', poll);
      window.removeEventListener('online', poll);
    };
  }, [refresh, session]);

  function close() { openRef.current = false; setOpen(false); }

  async function loadMore() {
    if (paging || loading || busy || data.nextOffset == null) return;
    setPaging(true);
    loadedLimit.current += 100;
    await refresh(true);
    if (alive.current) setPaging(false);
  }

  async function reviewLatest() {
    setLoading(true);
    const [reports, current] = await Promise.allSettled([
      refresh(true),
      api<{ content: DocumentContent; revision: number }>(contentPath),
    ]);
    if (alive.current) {
      if (current.status === 'fulfilled' && reports.status === 'fulfilled' && reports.value) {
        // Read the displayed review copy from the same server response that
        // supplied its revision, rather than pairing a possibly lagging editor
        // replica with an unrelated HTTP revision.
        setReviewRevision(current.value.revision);
        setReviewText(contentToText(current.value.content));
        setData(previous => ({ ...previous, currentRevision: Math.max(previous.currentRevision, current.value.revision) }));
      } else {
        setReviewRevision(null);
        if (current.status === 'rejected') setError(errorMessage(current.reason));
        else if (reports.status === 'rejected') setError(errorMessage(reports.reason));
      }
      setLoading(false);
    }
  }

  function begin() {
    openRef.current = true;
    setOpen(true);
    setNotice('');
    setError('');
    setReviewRevision(null);
    void reviewLatest();
  }

  useEffect(() => {
    if (!data.openCount || openRef.current) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('review') !== '1' || url.searchParams.get('branch') !== branchId) return;
    url.searchParams.delete('review');
    window.history.replaceState(window.history.state, '', url);
    begin();
  }, [data.openCount, branchId]);

  async function resolve(recovery: Recovery) {
    if (!canEdit || !saved || loading || busy || reviewRevision == null) return;
    setBusy(recovery.id); setError(''); setNotice('');
    try {
      const latest = await refresh(true);
      if (!latest) return;
      if (latest.currentRevision !== reviewRevision) {
        setError('Tài liệu vừa thay đổi. Hãy xem lại nội dung hiện tại trước khi đánh dấu đã rà soát.');
        return;
      }
      await api(`${root}/${recovery.id}/resolve`, { method: 'POST', body: JSON.stringify({ expectedRevision: reviewRevision }) });
      if (!alive.current) return;
      setNotice('Đã ghi nhận rà soát. Thao tác này không thay đổi nội dung tài liệu.');
      loadedLimit.current = 100;
      await refresh(true);
    } catch (failure) {
      if (alive.current) setError(errorMessage(failure));
      // A failed revision check needs another explicit review. Never retry
      // with a newer revision on the user's behalf.
      if (alive.current) setReviewRevision(null);
    } finally { if (alive.current) setBusy(''); }
  }

  function goTo(item: RecoveryItem) {
    const range = locateUnchangedText(editor, item);
    if (!range || !editor) return;
    close();
    requestAnimationFrame(() => { if (!editor.isDestroyed) editor.chain().focus().setTextSelection(range).scrollIntoView().run(); });
  }

  const pending = data.recoveries.filter(recovery => !recovery.resolved);
  const changedSinceReview = reviewRevision != null && data.currentRevision !== reviewRevision;
  return <>
    <RecoveryNotifications documentId={session.documentId} branchId={branchId} />
    {data.openCount > 0 && <div className="recovery-warning" role="status">
      <AlertTriangle size={17} aria-hidden="true" />
      <span><strong>{data.openCount} lần đồng bộ cần rà soát</strong><span>Có thay đổi chồng nhau. Hãy kiểm tra trước khi sửa.</span></span>
      <button className="button small" onClick={begin}><FileSearch size={15} />Rà soát thay đổi</button>
    </div>}
    {open && <Modal title="Rà soát thay đổi sau đồng bộ" subtitle="Kiểm tra các nội dung được sửa ở cả thiết bị và máy chủ." onClose={close} wide>
      <div className="recovery-review">
        <p className="recovery-explanation">Tài liệu đã được đồng bộ. Nội dung hợp nhất có thể chưa đúng ý người viết. Đối chiếu các bản bên dưới, trở về tài liệu để chỉnh lại nếu cần, rồi đánh dấu đã rà soát.</p>
        <div className="recovery-review-actions"><button className="button secondary small" onClick={close}>Về tài liệu để chỉnh sửa</button><button className="button ghost small" disabled={loading || !!busy} onClick={() => void reviewLatest()}><RefreshCw size={14} className={loading ? 'spin' : ''} />Xem lại bản hiện tại</button></div>
        {error && <Notice>{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
        {!saved && <Notice tone="info">Chờ kết nối và lưu xong trên máy chủ trước khi đánh dấu đã rà soát.</Notice>}
        {changedSinceReview && <Notice tone="info">Tài liệu đã có chỉnh sửa mới. Nhấn “Xem lại bản hiện tại” trước khi xác nhận.</Notice>}
        {reviewRevision != null && <details className="recovery-current" open={changedSinceReview || undefined}><summary>Nội dung hiện tại · phiên bản {reviewRevision}</summary><pre>{reviewText || '(Tài liệu trống)'}</pre></details>}
        <div className="recovery-report-list">
          {data.openCount > 0 && <p className="recovery-page-count">Đang hiển thị {pending.length}/{data.openCount} lần đồng bộ cần rà soát.</p>}
          {pending.map(recovery => <article className="recovery-report" key={recovery.id} aria-label={`Lần đồng bộ của ${recovery.author.name}`}>
            <header><div><h3>{recovery.author.name}</h3><p>Đồng bộ {formatDate(recovery.createdAt)} · phiên bản {recovery.revision}</p></div><span className="recovery-pending-badge">Cần rà soát</span></header>
            {recovery.items.map((item, index) => <section className="recovery-item" key={index}>
              <div className="recovery-item-heading"><h4>{item.kind==='layout'?'Xung đột thiết lập trang':item.blockIndex == null ? 'Thay đổi cấu trúc tài liệu' : `Đoạn ${item.blockIndex + 1}`}</h4>{locateUnchangedText(editor, item) && <button className="text-button" onClick={() => goTo(item)}>Đi đến đoạn</button>}</div>
              {item.hasRichEvidence && <p className="recovery-format-note">Có bản đối chiếu cấu trúc và định dạng của tài liệu. <a className="text-button" href={'/api'+root+'/'+encodeURIComponent(recovery.id)+'/evidence/'+index} download="recovery-rich-evidence.json">Tải bản đối chiếu rich-text (.json)</a>. Bản trên thiết bị là bằng chứng do thiết bị cung cấp, không phải phiên bản máy chủ; cần rà soát trước khi phục hồi.</p>}
              {process.env.NEXT_PUBLIC_TEST_TABLE_ORDER==='1' && canEdit && item.hasRichEvidence && <RecoveryCellCopy path={root+'/'+encodeURIComponent(recovery.id)+'/evidence/'+index+'/cell-copy'} saved={saved&&!loading&&!busy} revision={data.currentRevision} onApplied={()=>{setReviewRevision(null);void reviewLatest();}}/>}
              {item.kind === 'format' && <p className="recovery-format-note">Định dạng của đoạn này cũng thay đổi. Kiểm tra thêm trực tiếp trong tài liệu.</p>}
              {item.duplicatePrevented && <p className="recovery-format-note">Hai người nhập cùng nội dung ở cùng vị trí. Hệ thống giữ bản đã lưu và chặn lần chèn trùng. Hãy kiểm tra trước khi quyết định giữ hay sửa.</p>}
              {item.kind === 'text' && item.local === item.server && item.local !== item.merged &&
                <p className="recovery-format-note">Hai bản sửa giống nhau nhưng kết quả đồng bộ khác. Hãy đối chiếu trước khi quyết định giữ hay sửa nội dung.</p>}
              <div className="recovery-comparison">
                {[['Bản gốc', item.base], ['Bản trên thiết bị', item.local], ['Bản máy chủ', item.server], ['Sau đồng bộ', item.merged]].map(([label, text]) => <section className="recovery-comparison-section" key={label}><h5>{label}</h5><pre>{text || '(Đã xóa hoặc để trống)'}</pre></section>)}
              </div>
            </section>)}
            <footer>{canEdit ? <button className="button secondary small" disabled={!saved || loading || !!busy || reviewRevision == null || changedSinceReview} onClick={() => void resolve(recovery)}><CheckCheck size={15} />{busy === recovery.id ? 'Đang ghi nhận…' : 'Đã rà soát'}</button> : <span>Bạn có quyền xem. Người có quyền sửa sẽ xác nhận sau khi kiểm tra.</span>}</footer>
          </article>)}
          {data.nextOffset != null && pending.length < data.openCount && <button className="button secondary small" disabled={loading || paging || !!busy} onClick={() => void loadMore()}>{paging ? 'Đang tải…' : 'Tải thêm'}</button>}
          {!loading && data.openCount === 0 && <div className="recovery-empty"><CheckCheck size={25} /><p>Không còn thay đổi chờ rà soát.</p></div>}
        </div>
      </div>
    </Modal>}
  </>;
}
