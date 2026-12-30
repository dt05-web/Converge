'use client';
import {useState} from 'react';
import {Modal} from './ui';
import {defaultPreferences,shortcutActions,type Preferences} from '@/lib/writing-preferences';
export function WritingPreferences({value,onSave,onClose}:{value:Preferences;onSave:(v:Preferences)=>void;onClose:()=>void}){
 const [draft,setDraft]=useState(value),[from,setFrom]=useState(''),[to,setTo]=useState(''),[error,setError]=useState('');
 function add(){if(!from.trim()||/\s/.test(from)||!to.trim()||/[\r\n]/.test(to)||from.length>80||to.length>160){setError('Nhập từ khóa không có khoảng trắng và nội dung thay thế hợp lệ.');return;}if(draft.replacements.length>=100&&!draft.replacements.some(r=>r.from===from)){setError('Tối đa 100 quy tắc.');return;}setDraft(d=>({...d,replacements:[...d.replacements.filter(r=>r.from!==from),{from,to}]}));setFrom('');setTo('');setError('');}
 return <Modal title="Tùy chọn soạn thảo" subtitle="Lưu riêng trên thiết bị theo tài khoản" onClose={onClose}>
  <div className="language-controls"><label><input type="checkbox" checked={draft.replace} onChange={e=>setDraft(d=>({...d,replace:e.target.checked}))}/> Tự động thay thế</label><label><input type="checkbox" checked={draft.autocorrect} onChange={e=>setDraft(d=>({...d,autocorrect:e.target.checked}))}/> Tự sửa lỗi gõ tiếng Anh</label></div>
  <p>Thay thế khi gõ dấu cách hoặc dấu câu; không áp dụng trong code, liên kết hoặc lúc IME đang ghép chữ. Tự sửa chỉ dùng danh sách lỗi gõ tiếng Anh đã định nghĩa.</p>
  <div className="language-controls"><input aria-label="Từ khóa thay thế" value={from} onChange={e=>setFrom(e.target.value)} maxLength={80}/><input aria-label="Nội dung thay thế" value={to} onChange={e=>setTo(e.target.value)} maxLength={160}/><button className="button secondary small" onClick={add}>Thêm quy tắc</button></div>
  {draft.replacements.map(r=><div key={r.from} className="language-controls"><span>{r.from} → {r.to}</span><button className="text-button" aria-label={'Xóa quy tắc '+r.from} onClick={()=>setDraft(d=>({...d,replacements:d.replacements.filter(x=>x.from!==r.from)}))}>Xóa</button></div>)}
  <h3>Phím tắt bổ sung</h3><p>Alt+Shift+1–9, không thay đổi các phím tắt mặc định. Mỗi tổ hợp chỉ dùng cho một lệnh.</p>
  {shortcutActions.map(([action,label])=><label className="language-controls" key={action}>{label}<select aria-label={'Phím tắt '+label} value={draft.shortcuts[action]??''} onChange={e=>{const digit=e.target.value;if(digit&&Object.entries(draft.shortcuts).some(([a,k])=>a!==action&&k===digit)){setError('Tổ hợp này đã được sử dụng.');return;}setError('');setDraft(d=>({...d,shortcuts:{...d.shortcuts,[action]:digit||undefined}}));}}><option value="">Không gán</option>{Array.from({length:9},(_,i)=><option key={i+1} value={i+1}>Alt+Shift+{i+1}</option>)}</select></label>)}
  {error&&<p role="alert">{error}</p>}<div className="language-controls"><button className="button secondary small" onClick={()=>{setDraft(defaultPreferences);setError('');}}>Khôi phục mặc định</button><button className="button primary small" onClick={()=>{onSave(draft);onClose();}}>Lưu tùy chọn</button></div>
 </Modal>;
}
