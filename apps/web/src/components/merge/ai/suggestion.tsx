import { useState } from 'react';
import { api, ApiError, errorMessage, type MergeDetail } from '@/lib/api';

type Suggestion = {
  suggestion: string | null;
  reason: string;
  evidence?: string[];
  verification?: 'FAIL'|'UNKNOWN'|'PASS';
  warnings?: string[];
  model?: string;
  orderPreviews?: { sourceFirst: string; targetFirst: string };
  literalDraft?: {text:string;origin:'symbolic-literal-composition';verification:'UNKNOWN';requiresConfirmation:true;autoApply:false;preserved:{side:'base'|'source'|'target'|'both';text:string}[]};
};

export function MergeSuggestion({ detail, documentId, changeId, disabled, onUse, onStale }: {
  detail: MergeDetail;
  documentId: string;
  changeId?: string;
  disabled: boolean;
  onUse?: (text: string) => void;
  onStale: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Suggestion>();
  const wholeDocument = changeId === undefined;
  const localLLM=!wholeDocument&&detail.localTextAIAvailable===true;
  const local = localLLM||detail.aiProvider === 'moc1';

  async function generate() {
    if (!confirm || disabled || busy) return;
    setConfirm(false);
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      setResult(await api<Suggestion>(`/documents/${documentId}/merge-requests/${detail.mergeRequest.id}/ai-suggestion`, {
        method: 'POST',
        body: JSON.stringify({
          expectedSourceRevision: detail.sourceRevision, expectedTargetRevision: detail.targetRevision,
          scope: wholeDocument ? 'document' : 'paragraph', changeId, provider: localLLM?'local':detail.aiProvider, consent: true,
        }),
      }));
    } catch (failure) {
      setError(errorMessage(failure));
      if (failure instanceof ApiError && failure.status === 409) onStale();
    } finally { setBusy(false); }
  }

  return <div className="merge-ai">
    {!confirm && <button type="button" className="text-button" disabled={disabled || busy} onClick={() => setConfirm(true)}>
      {busy ? 'Đang lấy gợi ý…' : wholeDocument ? 'Đối chiếu toàn văn với Mốc 1' : localLLM?'Nhờ AI hợp nhất đoạn':'Gợi ý với AI'}
    </button>}
    {confirm && <div className="merge-ai-confirm">
      <p>{localLLM?'LLM cục bộ sẽ đối chiếu ba bản của đoạn này, đề xuất kết hợp ý và kiểm tra rủi ro. Không gửi nội dung ra ngoài máy chủ.':local
        ? `Máy chủ Converge sẽ dùng Mốc 1 để đối chiếu ba bản ${wholeDocument ? 'toàn văn' : 'của đoạn này'}.`
        : 'OpenAI sẽ nhận ba bản của đoạn này để đưa ra gợi ý.'}</p>
      <div className="merge-choice-actions">
        <button type="button" className="button secondary small" onClick={() => setConfirm(false)}>Hủy</button>
        <button type="button" className="button primary small" disabled={disabled} onClick={() => void generate()}>
          {local ? 'Chạy trên máy chủ Converge' : 'Gửi đoạn cho OpenAI'}
        </button>
      </div>
    </div>}
    {busy && <p className="muted" role="status">Đang phân tích các phiên bản…</p>}
    {error && <p className="merge-ai-error" role="alert">{error}</p>}
    {result && <div className="merge-edit-preview">
      <h5>{wholeDocument ? 'Đối chiếu toàn văn từ Mốc 1' : localLLM?'Đề xuất từ LLM cục bộ':local ? 'Đề xuất từ Mốc 1' : 'Đề xuất từ AI'}</h5>
      <p className="muted">{result.reason}</p>
      {result.model&&<p className="muted">Model: {result.model} · {result.verification==='FAIL'?'Đề xuất bị chặn':'Chưa xác nhận đầy đủ ý nghĩa'}</p>}
      {!!result.warnings?.length&&<details><summary>Cảnh báo cần rà soát ({result.warnings.length})</summary><ul>{result.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul></details>}
      {!result.suggestion && <p className="merge-ai-note">LLM chưa có đề xuất được chấp nhận. Hãy đối chiếu các bản và tự quyết định.</p>}
      {result.suggestion && <p className="merge-ai-note">Đây là gợi ý để tham khảo, không phải nội dung đã được chấp nhận.</p>}
      {!!result.evidence?.length && <ul aria-label="Trích đoạn để đối chiếu">{result.evidence.map(excerpt =>
        <li key={excerpt}>{excerpt}</li>
      )}</ul>}
      {result.suggestion && (wholeDocument
        ? <details><summary>Xem bản văn bản đề xuất</summary><p className="merge-ai-document-text">{result.suggestion}</p></details>
        : <p>{result.suggestion}</p>)}
      {result.orderPreviews && <>
        <details><summary>Xem phương án đặt phần nguồn trước</summary><p className="merge-ai-document-text">{result.orderPreviews.sourceFirst}</p></details>
        <details><summary>Xem phương án đặt phần đích trước</summary><p className="merge-ai-document-text">{result.orderPreviews.targetFirst}</p></details>
      </>}
      {result.suggestion && result.verification!=='FAIL' && onUse && <button type="button" className="button secondary small" disabled={disabled}
        onClick={() => onUse(result.suggestion!)}>Mở trong ô chỉnh tay</button>}
      {result.literalDraft&&result.literalDraft.text!==result.suggestion&&<section aria-label="Bản nháp ghép nguyên văn">
        <h5>Bản nháp ghép nguyên văn — cần người duyệt</h5>
        <p>Bộ ghép theo thao tác giữ đủ các câu bên dưới. Đây là bản nháp theo quy tắc, chưa xác nhận tương thích ngữ nghĩa hoặc ý định tác giả.</p>
        <p>{result.literalDraft.text}</p>
        <details><summary>Xem các câu đã giữ</summary><ul aria-label="Thông tin nguyên văn được giữ">{result.literalDraft.preserved.map((item,i)=><li key={i}><strong>{item.side==='base'?'Gốc chung':item.side==='source'?'Nguồn':item.side==='target'?'Đích':'Cả hai nhánh'}: </strong>{item.text}</li>)}</ul></details>
        {onUse&&<button type="button" className="button secondary small" disabled={disabled} onClick={()=>onUse(result.literalDraft!.text)}>Mở bản nháp nguyên văn trong ô chỉnh tay</button>}
      </section>}
    </div>}
  </div>;
}
