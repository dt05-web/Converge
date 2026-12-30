"use client";
import {useState} from 'react';
import {api,errorMessage,type RichContent} from '@/lib/api';
import {RichPreview} from './rich-preview';

type Path=[number,number,number];
type Options={revision:number;sources:{path:Path;label:string;possiblyMissing:boolean}[];targets:{path:Path;label:string;id:string}[]};
type Preview={revision:number;before:RichContent;append:RichContent;after:RichContent;digest:string};
const key=(p:Path)=>p.join('/');
export function RecoveryCellCopy({path,saved,revision,onApplied}:{path:string;saved:boolean;revision:number;onApplied:()=>void}){
 const [options,setOptions]=useState<Options|null>(null),[source,setSource]=useState(''),[target,setTarget]=useState(''),[preview,setPreview]=useState<Preview|null>(null);
 const [busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const stale=!!options&&options.revision!==revision;
 const src=options?.sources.find(c=>key(c.path)===source),dst=options?.targets.find(c=>key(c.path)===target);
 const request=()=>options&&src&&dst?{expectedRevision:options.revision,sourcePath:src.path,targetPath:dst.path,targetId:dst.id}:null;
 const clearPreview=()=>{setPreview(null);setConfirmed(false);};
 async function load(){
  setBusy(true);setError('');setNotice('');clearPreview();
  try{
   const result=await api<Options>(path);
   setOptions(result);setSource('');setTarget('');
  }catch(e){setOptions(null);setError(errorMessage(e));}finally{setBusy(false);}
 }
 async function prepare(){
  const payload=request();if(!payload||stale||!saved||busy)return;
  setBusy(true);setError('');clearPreview();
  try{setPreview(await api<Preview>(path+'/preview',{method:'POST',body:JSON.stringify(payload)}));}
  catch(e){setError(errorMessage(e));}finally{setBusy(false);}
 }
 async function apply(){
  const payload=request();if(!payload||!preview||!confirmed||stale||!saved||busy)return;
  setBusy(true);setError('');
  try{
   await api(path,{method:'POST',body:JSON.stringify({...payload,digest:preview.digest,confirm:true})});
   setNotice('Đã chèn nội dung vào ô đích, không thay thế nội dung cũ. Tiếp tục rà soát trước khi kết thúc.');
   setOptions(null);clearPreview();onApplied();
  }catch(e){setError(errorMessage(e));clearPreview();}finally{setBusy(false);}
 }
 return <section className="recovery-cell-copy" aria-label="Khôi phục nội dung ô">
  <button className="button secondary small" disabled={!saved||busy} onClick={()=>void load()}>{options?'Tải lại lựa chọn phục hồi':'Chọn vùng phục hồi'}</button>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {options&&<>
   <p>Chọn ô từ bản ngoại tuyến và một ô đích hiện có. Nội dung được nối thêm dưới dạng các khối rich-text; không phục hồi hàng/cột hoặc định danh đã xóa. Các ô có nội dung không trùng nguyên vẹn chỉ là ứng viên cần kiểm tra.</p>
   {stale&&<p role="alert">Phiên bản đã thay đổi. Hãy tải lại lựa chọn phục hồi.</p>}
   <label>Ô nguồn ngoại tuyến<select aria-label="Ô nguồn ngoại tuyến" value={source} disabled={busy||stale} onChange={e=>{setSource(e.target.value);clearPreview();}}>
    <option value="">Chọn ô nguồn</option>{options.sources.map(c=><option key={key(c.path)} value={key(c.path)}>{c.possiblyMissing?'Cần đối chiếu · ':''}{c.label}</option>)}
   </select></label>
   <label>Ô đích hiện tại<select aria-label="Ô đích hiện tại" value={target} disabled={busy||stale} onChange={e=>{setTarget(e.target.value);clearPreview();}}>
    <option value="">Chọn ô đích</option>{options.targets.map(c=><option key={key(c.path)} value={key(c.path)}>{c.label}</option>)}
   </select></label>
   <button className="button secondary small" disabled={!src||!dst||!saved||stale||busy} onClick={()=>void prepare()}>Xem trước phục hồi ô</button>
   {preview&&<div aria-label="Bản xem trước phục hồi ô" role="region">
    <h5>Ô đích trước khi phục hồi</h5><RichPreview content={preview.before}/>
    <h5>Nội dung sẽ chèn</h5><RichPreview content={preview.append}/>
    <h5>Ô đích sau khi phục hồi</h5><RichPreview content={preview.after}/>
    <label><input type="checkbox" checked={confirmed} disabled={busy||stale} onChange={e=>setConfirmed(e.target.checked)}/>Tôi xác nhận chèn thêm nội dung đã chọn, kể cả khi có nội dung trùng.</label>
    <button className="button primary small" disabled={!confirmed||stale||!saved||busy} onClick={()=>void apply()}>Xác nhận phục hồi ô</button>
   </div>}
  </>}
 </section>;
}
