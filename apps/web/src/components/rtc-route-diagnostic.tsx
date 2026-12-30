'use client';
import {useState} from 'react';
import type {CollaborationSession} from '@converge/collaboration';

export function RtcRouteDiagnostic({session}:{session:CollaborationSession}){
 const [result,setResult]=useState<{at:string;routes:Awaited<ReturnType<CollaborationSession['getPeerRouteEvidence']>>}|null>(null);
 const [busy,setBusy]=useState(false);
 const [failed,setFailed]=useState(false);
 async function measure(){
  setBusy(true);setFailed(false);setResult(null);
  try{setResult({at:new Date().toISOString(),routes:await session.getPeerRouteEvidence()});}
  catch{setFailed(true);}
  finally{setBusy(false);}
 }
 return <section className="inspector-section"><h4>Kiểm tra tuyến P2P</h4><button type="button" className="text-button" onClick={()=>void measure()} disabled={busy}>{busy?'Đang kiểm tra…':'Đo tuyến kết nối hiện tại'}</button>
 {failed&&<p role="alert">Không đọc được thống kê kết nối.</p>}
 {result&&<div role="status" aria-label="Kết quả đo tuyến P2P"><small>Ảnh chụp tại {new Date(result.at).toLocaleTimeString('vi-VN')}</small><p>{result.routes.length===0?'Chưa có kênh ngang hàng đang mở.':`TURN relay: ${result.routes.filter(r=>r.route==='relay').length} · Trực tiếp: ${result.routes.filter(r=>r.route==='direct').length} · Chưa xác định: ${result.routes.filter(r=>r.route==='unknown').length}`}</p><p className="inspector-description">Chỉ xác nhận cặp ICE đang được chọn khi đo; không chứng minh hai thiết bị thuộc hai mạng độc lập. Không ghi địa chỉ IP hoặc thông tin xác thực.</p></div>}</section>;
}
