'use client';
import {useState,useRef} from 'react';
import type {Editor} from '@tiptap/react';
import {importMarkdown} from '@/lib/interchange-files';
import {Modal} from './ui';
export function MarkdownInsert({editor,editable,onClose}:{editor:Editor|null;editable:boolean;onClose:()=>void}){
 const [source,setSource]=useState(''),[error,setError]=useState('');
 const initial=useRef(editor?{doc:editor.state.doc,from:editor.state.selection.from,to:editor.state.selection.to}:null);
 function insert(){
  if(!editable||!editor?.isEditable||!initial.current)return;
  if(editor.state.doc!==initial.current.doc){setError('Tài liệu vừa thay đổi. Đóng cửa sổ và chọn lại vị trí.');return;}
  try{
   const content=importMarkdown(source);
   if(!editor.chain().focus().insertContentAt({from:initial.current.from,to:initial.current.to},content.content??[]).run())throw Error('Không thể chèn Markdown.');
   onClose();
  }catch(e){setError(e instanceof Error?e.message:'Markdown không hợp lệ.');}
 }
 return <Modal title="Chèn Markdown" subtitle="Chuyển Markdown thành văn bản có định dạng tại vùng đã chọn" onClose={onClose}><p>Hỗ trợ tiêu đề, danh sách, trích dẫn, chữ đậm/nghiêng, mã và liên kết an toàn. HTML thô không được thực thi.</p><textarea aria-label="Nội dung Markdown" rows={8} value={source} maxLength={50000} onChange={e=>setSource(e.target.value)}/>{error&&<p role="alert">{error}</p>}<button className="button primary small" disabled={!editable||!source.trim()} onClick={insert}>Chèn nội dung</button></Modal>;
}
