import { useState } from 'react';
import type { MergeChoice } from '@converge/shared';
import { api, ApiError, errorMessage, type MergeDetail, type RichContent } from '@/lib/api';
import { Notice } from '../ui';
import { RichPreview } from '../rich-preview';

type Evidence = { regionId: string; excerpt: string };
type TextReview = {changeId:string;section:string;text:string;content:RichContent;sourceEdit:{removed:string;inserted:string};targetEdit:{removed:string;inserted:string}};
type Analysis = { textReviews?: TextReview[]; version: string; relation: { relation: string; findings: { reason: string; evidence: Evidence[] }[] }; dependencyGraph: { findings: { reason: string; evidence: Evidence[] }[] }; sourceIntent: { labels: string[] }; targetIntent: { labels: string[] }; candidate?: { content: RichContent } | null };
const labels: Record<string, string> = { EQUIVALENT: 'Có thể tương đương', COMPLEMENTARY: 'Có thể bổ sung cho nhau', INDEPENDENT: 'Khác phạm vi hoặc thao tác', REDUNDANT: 'Có thể trùng ý', CONTRADICTORY: 'Có dấu hiệu mâu thuẫn', PARTIALLY_COMPATIBLE: 'Chỉ tương thích một phần', AMBIGUOUS: 'Cần làm rõ', UNKNOWN: 'Chưa đủ căn cứ', ADD_INFORMATION: 'Bổ sung thông tin', REMOVE_INFORMATION: 'Xóa thông tin', UPDATE_VALUE: 'Cập nhật giá trị', EXPAND: 'Mở rộng nội dung', SUMMARIZE: 'Rút gọn nội dung', CHANGE_CONSTRAINT: 'Đổi ràng buộc' };
export function SemanticReview({ detail, documentId, onStale, editable, onChoice }: { detail: MergeDetail; documentId: string; onStale: () => void; editable:boolean; onChoice:(choice:MergeChoice)=>void }) {
  const [result, setResult] = useState<Analysis | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function analyze() {
    setBusy(true); setError('');
    try { setResult(await api<Analysis>(`/documents/${documentId}/merge-requests/${detail.mergeRequest.id}/semantic-analysis`, { method: 'POST', body: JSON.stringify({ expectedSourceRevision: detail.sourceRevision, expectedTargetRevision: detail.targetRevision }) })); }
    catch (failure) { setError(errorMessage(failure)); if (failure instanceof ApiError && failure.status === 409) onStale(); }
    finally { setBusy(false); }
  }
  return <section aria-label="Phân tích ngữ nghĩa thử nghiệm">
    <button type="button" className="button secondary small" disabled={busy} onClick={() => void analyze()}>{busy ? 'Đang phân tích…' : 'Phân tích ngữ nghĩa thử nghiệm'}</button>
    {error && <Notice>{error}</Notice>}
    {result && <><Notice tone="info">Đây là giả thuyết từ bộ quy tắc cục bộ. Không đủ căn cứ để tự động hợp nhất; vui lòng rà soát.</Notice>
      <p>Quan hệ dự kiến: {labels[result.relation.relation] ?? 'Chưa đủ căn cứ'}</p><p>Giả thuyết ý định nguồn: {result.sourceIntent.labels.map(label => labels[label] ?? 'Cần rà soát').join(', ')} · Đích: {result.targetIntent.labels.map(label => labels[label] ?? 'Cần rà soát').join(', ')}</p>
      {[...result.relation.findings, ...result.dependencyGraph.findings].map((finding, index) => <details key={index}><summary>{finding.reason}</summary><ul>{finding.evidence.map((item, i) => <li key={i}>{item.excerpt}</li>)}</ul></details>)}
      {!!result.textReviews?.length && <section aria-label="Gợi ý ghép chữ theo đoạn"><h4>Gợi ý ghép chữ theo đoạn</h4><p className="muted">Hai vùng ký tự không chồng lấn. Chưa kiểm chứng đầy đủ ý nghĩa; cần người duyệt xác nhận.</p>
        {result.textReviews.map(item=><details key={item.changeId} className="merge-preview-finding" open><summary>{item.section} · Đề xuất kết hợp hai sửa đổi</summary><p>Nguồn: <del>{item.sourceEdit.removed||'∅'}</del> → <ins>{item.sourceEdit.inserted||'∅'}</ins></p><p>Đích: <del>{item.targetEdit.removed||'∅'}</del> → <ins>{item.targetEdit.inserted||'∅'}</ins></p><RichPreview content={{type:'doc',content:[item.content]}}/><button type="button" className="button secondary small" disabled={!editable||busy} onClick={()=>onChoice({id:item.changeId,action:'edit',content:item.content})}>Chọn cho bản xem trước</button></details>)}
      </section>}
      {result.candidate && <details><summary>Bản đối chiếu giữ cả hai phát biểu</summary><Notice tone="info">Đây là nội dung để đối chiếu. Hãy kiểm tra diễn đạt, dữ kiện và phần trùng lặp; chưa được áp dụng vào tài liệu.</Notice><RichPreview content={result.candidate.content} /></details>}
    </>}
  </section>;
}


type PreviewFinding = { status: 'FAIL' | 'UNKNOWN' | 'PASS'; reason: string; evidence: Evidence[] };
type PreviewAnalysis = { introduced: PreviewFinding[]; preexisting: PreviewFinding[]; examinedRegions: number; comparisons: number };
export function MergePreviewAnalysis({detail,documentId,content,disabled,onStale}:{detail:MergeDetail;documentId:string;content:RichContent;disabled:boolean;onStale:()=>void}){
 const signature=JSON.stringify(content);
 const [checked,setChecked]=useState<{signature:string;result:PreviewAnalysis}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const result=checked?.signature===signature?checked.result:null;
 async function analyze(){
  if(busy||disabled)return;
  setBusy(true);setError('');setChecked(null);
  try{const result=await api<PreviewAnalysis>(`/documents/${documentId}/merge-requests/${detail.mergeRequest.id}/preview-analysis`,{method:'POST',body:JSON.stringify({expectedSourceRevision:detail.sourceRevision,expectedTargetRevision:detail.targetRevision,content})});setChecked({signature,result});}
  catch(failure){setError(errorMessage(failure));if(failure instanceof ApiError&&failure.status===409)onStale();}
  finally{setBusy(false);}
 }
 return <section className="merge-preview-analysis" aria-label="Kiểm tra bản xem trước">
  <h4>Kiểm tra mâu thuẫn nội dung</h4>
  <p className="muted">Kiểm tra dữ kiện, số liệu và ràng buộc đang cùng xuất hiện trong bản kết quả. Không tự sửa nội dung.</p>
  <button type="button" className="button secondary small" disabled={disabled||busy} onClick={()=>void analyze()}>{busy?'Đang kiểm tra…':'Kiểm tra bản xem trước'}</button>
  {error&&<Notice>{error}</Notice>}
  {checked&&!result&&<Notice tone="info">Bản nháp đã thay đổi. Hãy kiểm tra lại.</Notice>}
  {result&&<div role="status">
   <p>{result.examinedRegions} vùng được kiểm tra · {result.introduced.length} dấu hiệu mới · {result.preexisting.length} dấu hiệu đã có trong bản gốc.</p>
   {!result.introduced.length&&!result.preexisting.length&&<Notice tone="info">Chưa phát hiện mâu thuẫn bằng bộ quy tắc hiện có. Điều này không chứng minh nội dung đúng hoàn toàn.</Notice>}
   {result.introduced.map((finding,i)=><details key={'new'+i} className="merge-preview-finding" open><summary>{finding.status==='FAIL'?'Cần rà soát: ':'Chưa đủ căn cứ: '}{finding.reason}</summary><ul>{finding.evidence.map((item,j)=><li key={j}>{item.excerpt}</li>)}</ul></details>)}
   {result.preexisting.length>0&&<details><summary>Dấu hiệu đã có trong bản gốc ({result.preexisting.length})</summary>{result.preexisting.map((finding,i)=><div key={i}><p>{finding.reason}</p><ul>{finding.evidence.map((item,j)=><li key={j}>{item.excerpt}</li>)}</ul></div>)}</details>}
   <p className="muted">Kết quả chỉ hỗ trợ người duyệt; không phải phán quyết của AI.</p>
  </div>}
 </section>;
}
