"use client";
import {useState} from 'react';
import Link from 'next/link';
type Verdict={label?:'SUPPORTED'|'CONTRADICTED'|'INSUFFICIENT';reason?:string;sourceUrl?:string;autoApply?:false;evidence?:{id:string;runtime:string;value:number;observedAt:string;artifactHash:string}};
const labels={SUPPORTED:'Có bằng chứng hỗ trợ',CONTRADICTED:'Bằng chứng bác bỏ',INSUFFICIENT:'Chưa đủ bằng chứng'};
export default function EvidencePreview(){
 const [claim,setClaim]=useState('Python 3.12 tính lại biểu thức mặc định sau mỗi lần gọi hàm.'),[runtime,setRuntime]=useState('Python 3.13.14'),[value,setValue]=useState('1'),[answer,setAnswer]=useState<Verdict|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function check(kind:'documentation'|'measurement'){
  setBusy(true);setAnswer(null);setError('');
  try{
   const res=await fetch('/api/research-evidence',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(kind==='documentation'?{kind,claim}:{kind,runtime,value:Number(value)})});
   const body=await res.json();if(!res.ok||!body.label)throw Error('Không thể kiểm chứng yêu cầu này.');
   setAnswer(body);
  }catch{setError('Không thể kiểm chứng yêu cầu này. Không có kết luận được áp dụng.');}
  finally{setBusy(false);}
 }
 return <main style={{maxWidth:760,margin:'32px auto',padding:'0 16px',display:'grid',gap:20}}>
  <Link href="/assistant">Quay lại Converge AI</Link>
  <header><h1>Kiểm chứng bằng chứng — thử nghiệm</h1><p>Chỉ sử dụng tài liệu Python và một bản ghi thí nghiệm cục bộ đã lưu. Không sửa tài liệu, không phải kiểm chứng tổng quát.</p></header>
  <section style={{display:'grid',gap:10,border:'1px solid #a0a0a0',borderRadius:10,padding:16}}>
   <h2>Đối chiếu tài liệu</h2>
   <label htmlFor="claim">Nhận định Python 3.12</label><textarea id="claim" value={claim} onChange={e=>{setClaim(e.target.value);setAnswer(null)}} maxLength={500} rows={3} disabled={busy}/>
   <button type="button" disabled={busy||!claim.trim()} onClick={()=>void check('documentation')}>Kiểm chứng nhận định</button>
  </section>
  <section style={{display:'grid',gap:10,border:'1px solid #a0a0a0',borderRadius:10,padding:16}}>
   <h2>Đối chiếu số liệu thực nghiệm</h2><p>Thí nghiệm: định nghĩa hàm một lần, gọi hàm ba lần.</p>
   <label htmlFor="runtime">Phiên bản Python</label><select id="runtime" value={runtime} onChange={e=>{setRuntime(e.target.value);setAnswer(null)}} disabled={busy}><option>Python 3.13.14</option><option>Python 3.12</option></select>
   <label htmlFor="count">Số lần biểu thức mặc định được đánh giá</label><input id="count" type="number" min={0} max={1000000} step={1} value={value} onChange={e=>{setValue(e.target.value);setAnswer(null)}} disabled={busy}/>
   <button type="button" disabled={busy||value.trim()===''||!Number.isSafeInteger(Number(value))||Number(value)<0||Number(value)>1000000} onClick={()=>void check('measurement')}>Tra cứu bản ghi</button>
  </section>
  {busy&&<p role="status">Đang đối chiếu bằng chứng…</p>}
  {error&&<p role="alert">{error}</p>}
  {answer?.label&&<section aria-label="Kết quả kiểm chứng" role="status" style={{border:'1px solid #a0a0a0',borderRadius:10,padding:16,overflowWrap:'anywhere'}}>
   <h2>{labels[answer.label]}</h2>
   {answer.sourceUrl&&<p><a href={answer.sourceUrl} target="_blank" rel="noreferrer">Tài liệu Python 3.12</a> — quy tắc giới hạn về thời điểm đánh giá.</p>}
   {answer.evidence&&<><p>Bản ghi: {answer.evidence.id}</p><p>Phiên bản: {answer.evidence.runtime}</p><p>Quan sát: {answer.evidence.value} lần</p><p>Thời điểm đo: {answer.evidence.observedAt}</p><p>Mã SHA-256: {answer.evidence.artifactHash}</p></>}
   {answer.label==='INSUFFICIENT'&&<p>Không kết luận đúng hoặc sai nếu chưa có bằng chứng đúng phạm vi.</p>}
   <p>Chỉ phục vụ nghiên cứu; không tự động áp dụng chỉnh sửa.</p>
  </section>}
 </main>;
}
