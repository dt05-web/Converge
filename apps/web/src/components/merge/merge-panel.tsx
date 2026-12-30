"use client";
import { useEffect, useId, useState } from "react";
import { ArrowRight, GitMerge, Plus } from "lucide-react";
import { api, ApiError, errorMessage, formatDate, type Branch, type MergeDetail, type MergeRequest } from "@/lib/api";
import { Loading, Notice } from "../ui";
import { MergeReview } from "./review";
import {RichPreview} from "../rich-preview";
import { FieldError, textFieldError } from "@/components/field-validation";

export function MergePanel({ documentId, branches, currentBranchId, canCreate, canApprove, onMerged, saved = true }: { documentId: string; branches: Branch[]; currentBranchId: string; canCreate: boolean; canApprove: boolean; onMerged: () => void; saved?: boolean }) {
  const [requests, setRequests] = useState<MergeRequest[]>([]);
  const integratedSources = new Set(requests.filter(request => request.status === 'merged').map(request => request.sourceBranchId));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<MergeDetail | null>(null);
  const [sourceSelection, setSourceSelection] = useState(currentBranchId);
  const eligibleSources = branches.filter(branch => branch.parentBranchId && !integratedSources.has(branch.id));
  const source = eligibleSources.find(branch => branch.id === sourceSelection) ?? eligibleSources[0];
  const sourceId = source?.id ?? "";
  const targetId = source?.parentBranchId ?? "";
  const [title, setTitle] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const fieldId = useId();
  async function refresh() {
    setLoading(true);
    try { const data = await api<{ mergeRequests?: MergeRequest[]; requests?: MergeRequest[] }>(`/documents/${documentId}/merge-requests`); setRequests(data.mergeRequests || data.requests || []); }
    catch (error) { setError(errorMessage(error)); } finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [documentId]);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || loading || !canCreate) return;
    setError("");
    const target = branches.find(branch => branch.id === targetId);
    const errors = {
      title: textFieldError(title, { label: "Tiêu đề yêu cầu", max: 180 }),
      sourceBranchId: source ? "" : "Chọn nhánh nguồn chưa được hợp nhất.",
      targetBranchId: target ? "" : "Không tìm thấy nhánh cha trực tiếp.",
    };
    setFieldErrors(errors);
    if (Object.values(errors).some(Boolean)) {
      const firstInvalid = Object.keys(errors).find(key => errors[key as keyof typeof errors]);
      if (firstInvalid) (event.currentTarget.elements.namedItem(firstInvalid) as HTMLElement | null)?.focus();
      return;
    }
    if (!saved) { setError("Chờ bản sửa hiện tại được lưu trên máy chủ trước khi gửi yêu cầu."); return; }
    setBusy(true);
    try {
      await api(`/documents/${documentId}/merge-requests`, {
        method: "POST",
        body: JSON.stringify({ sourceBranchId: sourceId, targetBranchId: targetId, title: title.trim() }),
      });
      setCreating(false);
      setTitle("");
      await refresh();
    } catch (failure) {
      if (failure instanceof ApiError) setFieldErrors(failure.fieldErrors);
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }
  async function open(request: MergeRequest) { setBusy(true); setError(""); try { setDetail(await api<MergeDetail>(`/documents/${documentId}/merge-requests/${request.id}`)); } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); } }
  const branchName = (id: string) => branches.find(branch => branch.id === id)?.name || "Nhánh đã lưu";
  function changeSource(value: string) {
    setSourceSelection(value);
    setFieldErrors(previous => ({ ...previous, sourceBranchId: "", targetBranchId: "" }));
  }
  if(detail?.experimentalOrderReview)return <ExperimentalOrderReview key={detail.mergeRequest.id+":"+detail.sourceRevision+":"+detail.targetRevision} detail={detail} documentId={documentId} canApprove={canApprove} saved={saved} onBack={()=>setDetail(null)} onReload={()=>open(detail.mergeRequest)} onAccepted={()=>{setDetail(null);onMerged();void refresh();}}/>;
  if (detail) return <MergeReview key={detail.mergeRequest.id + ":" + detail.mergeRequest.status + ":" + detail.sourceRevision + ":" + detail.targetRevision + ":" + detail.aiProvider} documentId={documentId} detail={detail} sourceName={branchName(detail.mergeRequest.sourceBranchId)} targetName={branchName(detail.mergeRequest.targetBranchId)} canApprove={canApprove} saved={saved} onBack={() => setDetail(null)} onReload={async () => { setDetail(await api<MergeDetail>(`/documents/${documentId}/merge-requests/${detail.mergeRequest.id}`)); }} onAccepted={() => { setDetail(null); onMerged(); void refresh(); }} />;
  return <div>{error && <Notice>{error}</Notice>}{canCreate && <><div className="merge-list-heading"><p className="muted">Chọn nhánh nguồn để đưa thay đổi vào nhánh cha trực tiếp.</p><button className="button secondary small" onClick={() => { setFieldErrors({}); setCreating(value => !value); }} disabled={loading || !eligibleSources.length}><Plus size={16} />Tạo yêu cầu</button></div>{!loading && !eligibleSources.length && <Notice tone="info">Tạo nhánh mới từ nhánh đích để gửi yêu cầu hợp nhất tiếp theo.</Notice>}</>}{creating && canCreate && <form onSubmit={create} noValidate className="merge-create-form">
    <label className="field">Tiêu đề yêu cầu
      <input aria-label="Tiêu đề yêu cầu" name="title" value={title} onChange={event => {
        setTitle(event.target.value);
        setFieldErrors(previous => ({ ...previous, title: "" }));
      }} placeholder="Mô tả những thay đổi cần hợp nhất" required
        aria-invalid={Boolean(fieldErrors.title)} aria-describedby={fieldErrors.title ? `${fieldId}-title` : undefined} />
      <FieldError id={`${fieldId}-title`} message={fieldErrors.title} />
    </label>
    <div className="branch-select-row">
      <label className="field">Nhánh nguồn
        <select aria-label="Nhánh nguồn" name="sourceBranchId" value={sourceId} onChange={event => changeSource(event.target.value)} required
          aria-invalid={Boolean(fieldErrors.sourceBranchId)} aria-describedby={fieldErrors.sourceBranchId ? `${fieldId}-source` : undefined}>
          <option value="" disabled>Chọn nhánh nguồn</option>
          {branches.filter(branch => branch.parentBranchId).map(branch => <option key={branch.id} value={branch.id} disabled={integratedSources.has(branch.id)}>{branch.name}{integratedSources.has(branch.id) ? ' · Đã hợp nhất, cần nhánh mới' : ''}</option>)}
        </select>
        <FieldError id={`${fieldId}-source`} message={fieldErrors.sourceBranchId} />
      </label>
      <ArrowRight size={18} aria-hidden="true" />
      <label className="field">Nhánh đích
        <select aria-label="Nhánh đích" name="targetBranchId" value={targetId} disabled aria-invalid={Boolean(fieldErrors.targetBranchId)}
          aria-describedby={fieldErrors.targetBranchId ? `${fieldId}-target` : undefined}>
          <option value="" disabled>Chọn nhánh đích</option>
          {branches.filter(branch => branch.id === targetId).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
        <FieldError id={`${fieldId}-target`} message={fieldErrors.targetBranchId} />
      </label>
    </div>
    <button className="button primary small" disabled={busy || loading || !saved || !source}>{busy ? "Đang tạo…" : "Gửi yêu cầu"}</button>
  </form>}{loading ? <Loading label="Đang tải yêu cầu…" /> : requests.length ? <div className="merge-list">{requests.map(request => <button className="merge-request-row" key={request.id} onClick={() => void open(request)} disabled={busy}><GitMerge size={20} /><div><strong>{request.title}</strong><small>{branchName(request.sourceBranchId)} → {branchName(request.targetBranchId)} · {formatDate(request.createdAt)}</small></div><span className={`badge ${request.status === "open" ? "badge-orange" : "badge-green"}`}>{request.status === "open" ? "Chờ duyệt" : "Đã xử lý"}</span><ArrowRight size={16} /></button>)}</div> : <div className="compact-empty"><GitMerge size={26} /><h3>Chưa có yêu cầu hợp nhất</h3><p>Tạo yêu cầu khi nhánh nguồn đã sẵn sàng để rà soát.</p></div>}</div>;
}


function ExperimentalOrderReview({detail,documentId,canApprove,saved,onBack,onReload,onAccepted}:{detail:MergeDetail;documentId:string;canApprove:boolean;saved:boolean;onBack:()=>void;onReload:()=>void;onAccepted:()=>void}){
 const review=detail.experimentalOrderReview!,all=[...review.items,...(review.contentItems??[])];
 const [choices,setChoices]=useState<Record<string,'source'|'target'>>({});
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const open=detail.mergeRequest.status==='open';
 async function accept(){
  if(busy||!saved||!canApprove||!open||review.blocked||all.some(i=>!choices[i.id]))return;
  setBusy(true);setError('');
  try{
   await api('/documents/'+documentId+'/merge-requests/'+detail.mergeRequest.id+'/accept-order',{method:'POST',body:JSON.stringify({expectedSourceRevision:detail.sourceRevision,expectedTargetRevision:detail.targetRevision,choices:all.map(i=>({id:i.id,action:choices[i.id]}))})});
   onAccepted();
  }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 return <section aria-label="Rà soát thứ tự bảng thử nghiệm">
  <button type="button" className="text-button" onClick={onBack}>Quay lại yêu cầu</button>
  <h3>{detail.mergeRequest.title}</h3>
  <p>Duyệt cấu trúc bảng, thứ tự và từng ô xung đột riêng. Phương án kết hợp giữ hàng/cột của nhánh đích; giao điểm mới chưa có dữ liệu được để trống. Khi thứ tự chung khác nhau, bản xem trước có thể ưu tiên thứ tự nguồn. Kiểm tra từng lựa chọn trước khi xác nhận; thao tác chưa chứng minh an toàn sẽ bị chặn.</p>
  {!open&&<p>Yêu cầu đã được xử lý. Các bản bên dưới là trạng thái nhánh hiện tại.</p>}
  {review.blocked&&<Notice>{review.blocked}</Notice>}
  {error&&<Notice>{error}</Notice>}
  <button className="button secondary small" disabled={busy} onClick={onReload}>Tải lại thứ tự</button>
  {(['base','source','target'] as const).map(key=><details key={key}><summary>{key==='base'?'Mốc chung':key==='source'?'Nhánh nguồn':'Nhánh đích'} — bản chiếu logic</summary>{review[key]?<RichPreview content={review[key]!}/>:<p>Không thể hiển thị: thứ tự chưa hợp lệ.</p>}</details>)}
  {open&&!review.blocked&&review.items.map((item,i)=><fieldset key={item.id}><legend>Vùng {i+1} — khối {item.tableNumber}, {item.axis==='row'?'hàng':'cột'}</legend>
   <p>Mốc chung: {item.original.join(' → ')}</p>
   <label><input type="radio" name={'order-'+item.id} checked={choices[item.id]==='source'} disabled={!canApprove||busy} onChange={()=>setChoices({...choices,[item.id]:'source'})}/> Chọn thứ tự nguồn: {item.proposed.join(' → ')}</label>
   <label><input type="radio" name={'order-'+item.id} checked={choices[item.id]==='target'} disabled={!canApprove||busy} onChange={()=>setChoices({...choices,[item.id]:'target'})}/> Giữ thứ tự đích: {item.current.join(' → ')}</label>
  </fieldset>)}
  {open&&!review.blocked&&(review.contentItems??[]).map(item=><fieldset key={item.id}><legend>Khối {item.tableNumber} — {item.label}</legend>
   {(['original','proposed','current'] as const).map(key=>{const n=item[key];return <details key={key}><summary>{key==='original'?'Mốc chung':key==='proposed'?'Nội dung nguồn':'Nội dung đích'}</summary><RichPreview content={{type:'doc',content:n.type==='tableCell'||n.type==='tableHeader'?n.content??[]:[n]}}/></details>;})}
   <label><input type="radio" name={'content-'+item.id} checked={choices[item.id]==='source'} disabled={!canApprove||busy} onChange={()=>setChoices({...choices,[item.id]:'source'})}/> Áp dụng nội dung nguồn</label>
   <label><input type="radio" name={'content-'+item.id} checked={choices[item.id]==='target'} disabled={!canApprove||busy} onChange={()=>setChoices({...choices,[item.id]:'target'})}/> Giữ nội dung đích</label>
  </fieldset>)}
  {open&&<button type="button" className="button primary" disabled={busy||!saved||!canApprove||!!review.blocked||!all.length||all.some(i=>!choices[i.id])} onClick={()=>void accept()}>Duyệt hợp nhất thứ tự</button>}
 </section>;
}
