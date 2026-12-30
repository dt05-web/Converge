import { useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { validateContent, resolveMergePlan, inspectMergePreservation, inspectMergeTargetPreservation, manualMergeConflicts, newBrokenReferences, type MergeChoice } from '@converge/shared';
import { api, ApiError, errorMessage, formatDate, type MergeDetail, type RichContent } from '@/lib/api';
import { RichPreview } from '../rich-preview';
import { Notice } from '../ui';
import { SectionChanges } from './changes';
import { MergeSuggestion } from './ai/suggestion';
import { MergeResultEditor } from './result-editor';
import { SemanticReview, MergePreviewAnalysis } from './semantic-review';
import { RuntimeSemantic } from './runtime-semantic';
import { OperationCandidates } from './operation-candidates';
import { FieldError } from '../field-validation';
import './review.css';

const decision = { source: 'Đã lấy đoạn nguồn', target: 'Đã giữ đoạn đích', edit: 'Đã chỉnh tay' };
function AcceptedReview({ detail }: { detail: MergeDetail }) {
  const receipt = detail.receipt;
  if (!receipt) return <Notice tone="info">Yêu cầu này đã được xử lý.</Notice>;
  return <section className="merge-receipt" aria-label="Lịch sử lần hợp">
    <h4>Lịch sử lần hợp</h4>
    <p>{receipt.reviewer} · {formatDate(receipt.reviewedAt)}</p>
    <p className="muted">Nguồn bản {receipt.sourceRevision} · Đích bản {receipt.targetRevision} → bản {receipt.revision}</p>
    {receipt.mode === 'manual' && <p>Đã duyệt bản chỉnh tay toàn văn.</p>}
    {Boolean(receipt.acknowledgedChanges?.length) && <p>Đã xác nhận cách xử lý {receipt.acknowledgedChanges!.length} vùng có xung đột hoặc có thay đổi chưa được giữ nguyên.</p>}
    {receipt.decisions && (receipt.decisions.length ? <ul>{receipt.decisions.map(entry =>
      <li key={entry.index}>{entry.section} · Đoạn {entry.index + 1} · {decision[entry.action]}</li>
    )}</ul> : <p>Đích giữ nguyên nội dung đã lưu.</p>)}
    {receipt.beforeMergeVersionId && <Notice tone="info">Đã lưu bản nhánh đích trước hợp nhất. Để xem hoặc khôi phục, mở Lịch sử phiên bản trên nhánh đích và chọn “Trước hợp nhất: {detail.mergeRequest.title}”.</Notice>}
    {receipt.content && <details><summary>Xem nội dung tại lần hợp</summary><RichPreview content={receipt.content} /></details>}
  </section>;
}

function FullComparison({ detail }: { detail: MergeDetail }) {
  return <details className="merge-full-comparison">
    <summary>Xem toàn văn ba bản</summary>
    <div className="merge-change-sides">
      <div><h5>Bản gốc chung</h5><RichPreview content={detail.base} /></div>
      <div><h5>Nhánh nguồn</h5><RichPreview content={detail.source} /></div>
      <div><h5>Nhánh đích hiện tại</h5><RichPreview content={detail.target} /></div>
    </div>
  </details>;
}

export function MergeReview({ detail, sourceName, targetName, canApprove, documentId, onAccepted, onBack, onReload, saved }: {
  detail: MergeDetail;
  sourceName: string;
  targetName: string;
  canApprove: boolean;
  documentId: string;
  saved: boolean;
  onAccepted: () => void;
  onBack: () => void;
  onReload: () => Promise<void>;
}) {
  const [choices, setChoices] = useState(() => new Map<string, MergeChoice>((detail.plan?.changes ?? [])
    .filter(change => ['source', 'added', 'removed'].includes(change.kind)).map(change => [change.id, { id: change.id, action: 'source' }])));
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [draftError, setDraftError] = useState('');
  const scoped = detail.plan?.mode === 'sections';
  const [manual, setManual] = useState(!scoped);
  const [draft, setDraft] = useState(detail.target);
  const [draftVersion, setDraftVersion] = useState(0);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const omissions = manual && detail.plan ? [...inspectMergePreservation(detail.plan, detail.base, detail.source, draft).map(item=>({...item,side:'nguồn'})),...inspectMergeTargetPreservation(detail.plan, detail.base, detail.target, draft).map(item=>({...item,side:'đích'}))] : [];
  const manualConflicts = manual && detail.plan ? manualMergeConflicts(detail.plan) : [];
  const pendingManualReview = [...manualConflicts, ...omissions];
  const open = detail.mergeRequest.status === 'open';
  const changes = detail.plan?.changes ?? [];
  const allConflicts = changes.filter(change => change.kind === 'conflict').length;
  const conflicts = changes.filter(change => change.kind === 'conflict' && !choices.has(change.id)).length;
  const preview = scoped && detail.plan?.order
    ? { type: 'doc', content: resolveMergePlan(detail.plan, detail.source, detail.target, [...choices.values()]).map(entry => entry.node) } as RichContent
    : detail.target;
  const brokenReferences = newBrokenReferences(detail.source,detail.target,manual?draft:preview);
  const canSubmit = open && canApprove && saved && !busy && !stale && !editing && !brokenReferences.length && (manual ? pendingManualReview.every(item => acknowledged.includes(item.id)) : conflicts === 0);

  function markReviewed(id: string, checked: boolean) {
    setAcknowledged(previous => checked ? [...previous, id] : previous.filter(item => item !== id));
  }

  function openManualDraft(content: RichContent) {
    setManual(true);
    setDraft(content);
    setDraftVersion(version => version + 1);
    setEditing(false);
    setAcknowledged([]);
    setDraftError('');
  }

  async function reload() {
    setBusy(true);
    setError('');
    try { await onReload(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  async function accept() {
    if (!canSubmit) return;
    if (manual) {
      try { validateContent(draft); }
      catch {
        setDraftError('Nội dung hợp nhất không đúng cấu trúc, có định dạng không hỗ trợ hoặc vượt giới hạn kích thước.');
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      await api(`/documents/${documentId}/merge-requests/${detail.mergeRequest.id}/accept`, {
        method: 'POST',
        body: JSON.stringify({
          expectedSourceRevision: detail.sourceRevision, expectedTargetRevision: detail.targetRevision,
          ...(manual ? { content: draft, acknowledgedChanges: acknowledged } : { choices: [...choices.values()] }),
        }),
      });
      onAccepted();
    } catch (failure) {
      setError(errorMessage(failure));
      if (manual && failure instanceof ApiError && failure.fieldErrors.content) setDraftError(failure.fieldErrors.content);
      if (failure instanceof ApiError && failure.status === 409) setStale(true);
    } finally { setBusy(false); }
  }

  return <div className="merge-review merge-review-upgrade">
    <button type="button" className="text-button" disabled={busy} onClick={onBack}>← Danh sách yêu cầu</button>
    <h3>{detail.mergeRequest.title}</h3>
    <div className="merge-direction" aria-label="Chiều hợp nhất"><div><small>Nhánh nguồn</small><strong>{sourceName}</strong><span>Phiên bản {detail.sourceRevision}</span></div><span aria-hidden="true">→</span><div><small>Nhánh đích</small><strong>{targetName}</strong><span>Phiên bản {detail.targetRevision}</span></div></div>
    {!open ? <AcceptedReview detail={detail} /> : <>
      {detail.plan && <div className="merge-review-summary" aria-label="Tổng quan thay đổi"><div><strong>{changes.length}</strong><span>Vùng thay đổi</span></div><div><strong>{allConflicts}</strong><span>Vùng xung đột</span></div>{scoped && !manual && <><div><strong>{allConflicts - conflicts}</strong><span>Đã chọn cách xử lý</span></div><div><strong>{conflicts}</strong><span>Chờ quyết định</span></div></>}</div>}
      {detail.plan?.referenceWarnings?.map(warning=><Notice key={warning.id} tone="info">Dấu trang “{warning.label}”: {warning.reason}</Notice>)}
      {brokenReferences.length>0 && <Notice>Kết quả đang tạo {brokenReferences.length} liên kết mất đích mới. Hãy giữ dấu trang hoặc sửa tham chiếu trước khi duyệt.</Notice>}
      {!saved && <Notice tone="info">Chờ bản sửa hiện tại được lưu trên máy chủ trước khi duyệt hợp nhất.</Notice>}
      <SectionChanges detail={detail} documentId={documentId} choices={choices} editable={canApprove && scoped && !manual} busy={busy || stale}
        onEditing={setEditing} onStale={() => setStale(true)}
        onChoice={choice => setChoices(previous => new Map(previous).set(choice.id, choice))} />
      <FullComparison detail={detail} />
      {canApprove && detail.semanticAvailable && <SemanticReview key={`${detail.mergeRequest.id}:${detail.sourceRevision}:${detail.targetRevision}`} detail={detail} documentId={documentId} editable={scoped&&!manual&&!busy&&!stale&&!editing&&saved} onChoice={choice=>setChoices(previous=>new Map(previous).set(choice.id,choice))} onStale={()=>setStale(true)} />}
      {canApprove && scoped && detail.semanticV3Available && <RuntimeSemantic detail={detail} documentId={documentId} editable={!manual&&!busy&&!stale&&saved} onChoice={choice=>setChoices(previous=>new Map(previous).set(choice.id,choice))} onStale={()=>setStale(true)} />}
      {canApprove && detail.semanticV3Available && <OperationCandidates detail={detail} documentId={documentId} editable={!busy&&!stale&&!editing&&saved} onStale={()=>setStale(true)} onDraft={openManualDraft}/>}
      {canApprove && !detail.aiAvailable && !detail.aiDocumentAvailable && !detail.localTextAIAvailable && <Notice tone="info">AI chưa khả dụng cho yêu cầu này. Bạn vẫn có thể rà soát và chọn cách xử lý thủ công.</Notice>}
      {canApprove && detail.aiDocumentAvailable &&
        <MergeSuggestion detail={detail} documentId={documentId} disabled={busy || stale} onStale={() => setStale(true)} />}
      {!scoped && <Notice tone="info">Có thay đổi về cấu trúc hoặc định dạng khối cần đối chiếu toàn văn.</Notice>}
      {canApprove && <>
        {scoped && <button type="button" className="text-button merge-mode" disabled={busy || stale || editing} onClick={() => {
          if (manual) setManual(false);
          else openManualDraft(preview);
        }}>{manual ? 'Về duyệt theo đoạn' : 'Chỉnh tay toàn văn'}</button>}
        {manual ? <>
          <Notice tone="info">Đối chiếu cả ba bản và giữ các thay đổi cần bảo toàn trước khi duyệt.</Notice>
          <h4>Nội dung sau hợp nhất</h4>
          <MergeResultEditor key={draftVersion} initial={draft} label="Nội dung hợp nhất thủ công" disabled={busy || stale} invalid={Boolean(draftError)} errorId="merge-manual-error" onChange={content => {
            setDraft(content);
            setAcknowledged([]);
            setDraftError('');
          }} />
          <FieldError id="merge-manual-error" message={draftError} />
          {manualConflicts.length > 0 && <fieldset className="merge-manual-conflicts">
            <legend>Xung đột cần quyết định</legend>
            <p>Đối chiếu hai nhánh ở từng vùng. Nếu còn ý chưa thống nhất, hãy để yêu cầu ở trạng thái chờ duyệt.</p>
            {manualConflicts.map((item, index) => <label key={item.id} className="field"><span>
              <input type="checkbox" checked={acknowledged.includes(item.id)} disabled={busy || stale}
                onChange={event => markReviewed(item.id, event.target.checked)} /> Tôi đã đối chiếu hai nhánh và xác nhận cách xử lý vùng {index + 1} tại “{item.section}”.
            </span></label>)}
          </fieldset>}
          {omissions.length > 0 && <Notice tone="info">Bản chỉnh tay chưa giữ nguyên {omissions.length} thay đổi từ nhánh nguồn hoặc nhánh đích. Đối chiếu từng vùng; chỉ xác nhận nếu bạn chủ động thay đổi hoặc bỏ phần đó.</Notice>}
          {omissions.map((item, index) => <label key={item.id} className="field"><span><input type="checkbox" checked={acknowledged.includes(item.id)} disabled={busy || stale}
            onChange={event => markReviewed(item.id, event.target.checked)} /> Tôi đã rà soát thay đổi {index + 1} của nhánh {item.side} tại “{item.section}” và xác nhận cách xử lý trong bản chỉnh tay.</span></label>)}
        </> : <details className="merge-final-preview">
          <summary>Xem trước nội dung sau hợp nhất</summary>
          {conflicts > 0 && <p className="muted">Các đoạn chưa quyết định vẫn hiển thị nội dung nhánh đích.</p>}
          <RichPreview content={preview} />
        </details>}
      </>}
      {canApprove && detail.semanticAvailable && <MergePreviewAnalysis detail={detail} documentId={documentId} content={manual?draft:preview} disabled={busy||stale||editing||!saved||(!manual&&conflicts>0)} onStale={()=>setStale(true)}/>}
      {!canApprove && <Notice tone="info">Chủ sở hữu tài liệu có thể duyệt và hợp nhất yêu cầu này.</Notice>}
      {error && <Notice>{error}</Notice>}
      {stale && <Notice tone="info">Bản rà soát đã cũ. Tải lại so sánh để kiểm tra các thay đổi mới trước khi hợp nhất.</Notice>}
      {stale && <button type="button" className="button secondary small" disabled={busy} onClick={() => void reload()}><RefreshCw size={14} />Tải lại so sánh</button>}
      {canApprove && <div className="modal-actions merge-submit">
        {!manual && conflicts > 0 && <p className="muted">{conflicts} đoạn đang chờ quyết định</p>}
        <button type="button" className="button primary" disabled={!canSubmit} onClick={() => void accept()}>
          <Check size={16} />{busy ? 'Đang xử lý…' : 'Duyệt & hợp nhất'}
        </button>
      </div>}
    </>}
  </div>;
}
