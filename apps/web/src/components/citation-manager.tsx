"use client";
import {useEffect,useState} from 'react';
import type {Transaction} from '@tiptap/pm/state';
import type {Node as PMNode} from '@tiptap/pm/model';
import type {Editor} from '@tiptap/react';
import {citationKinds,citationStyles,citationFields,citationExtraFields,citationOrder,citationLabel,bibliographyLabel,readCitationSource,readCitationEntry,readCitationAnchor,readCitationBibliography,duplicateCitation,type CitationSource,type CitationKind,type CitationStyle} from '@converge/shared';
import {importCitationData,exportCitationData,mergeCitationImports,type CitationFormat} from '@converge/shared';
import {api} from '@/lib/api';
import {Modal,Notice} from './ui';
const kinds:Record<CitationKind,string>={book:'Sách',journal:'Bài báo khoa học',website:'Website',thesis:'Luận văn',report:'Báo cáo',conference:'Conference paper'};
const labels:Record<typeof citationFields[number],string>={authors:'Tác giả (Họ, Tên; phân cách bằng dấu chấm phẩy)',title:'Nhan đề',year:'Năm',container:'Tạp chí / hội nghị / website',publisher:'Nhà xuất bản / trường / cơ quan',volume:'Tập',issue:'Số',pages:'Trang',url:'URL',doi:'DOI'};
const extraLabels:Record<typeof citationExtraFields[number],string>={edition:'Ấn bản (ví dụ 2nd)',published:'Ngày xuất bản',accessed:'Ngày truy cập',thesisType:'Loại luận văn (ví dụ PhD diss.)',reportNumber:'Số hiệu báo cáo',place:'Địa điểm xuất bản (IEEE)'};
const blank=():CitationSource=>({id:crypto.randomUUID(),kind:'book',authors:'',title:'',year:'',container:'',publisher:'',volume:'',issue:'',pages:'',url:'',doi:''});
function inventory(editor:Editor,doc:PMNode=editor.state.doc){
 const bibliographies:{pos:number;attrs:NonNullable<ReturnType<typeof readCitationBibliography>>}[]=[];
 const entries:{pos:number;attrs:NonNullable<ReturnType<typeof readCitationEntry>>&{hidden:boolean}}[]=[],anchors:{pos:number;attrs:NonNullable<ReturnType<typeof readCitationAnchor>>}[]=[];
 doc.descendants((n,pos)=>{if(n.type.name==='citationBibliography'){const attrs=readCitationBibliography(n.attrs);if(attrs)bibliographies.push({pos,attrs});}if(n.type.name==='citationEntry'){const attrs=readCitationEntry(n.attrs);if(attrs)entries.push({pos,attrs:{...attrs,hidden:n.attrs.hidden===true}});}if(n.type.name==='citationInline'){const attrs=readCitationAnchor(n.attrs);if(attrs)anchors.push({pos,attrs});}});
 return {entries,anchors,bibliographies};
}
export function CitationManager({editor,writable,canExport,onClose}:{editor:Editor;writable:boolean;canExport:boolean;onClose:()=>void}){
 const [ioFormat,setIoFormat]=useState<CitationFormat>('bibtex'),[importText,setImportText]=useState(''),[info,setInfo]=useState(''),[looking,setLooking]=useState(false);
 const [tick,setTick]=useState(0),[draft,setDraft]=useState<CitationSource>(blank),[original,setOriginal]=useState<string|null>(null),[error,setError]=useState(''),[locator,setLocator]=useState('');
 useEffect(()=>{const handler=()=>setTick(n=>n+1);editor.on('transaction',handler);return()=>{editor.off('transaction',handler);};},[editor]);
 const {entries,anchors,bibliographies}=inventory(editor);
 const style=bibliographies[0]?.attrs.style??entries[0]?.attrs.style??anchors[0]?.attrs.style??'APA';
 const sources=entries.map(e=>e.attrs.source);
 function guard(){if(!writable||editor.isDestroyed||!editor.isEditable)throw Error('Bạn không có quyền sửa trích dẫn.');}
 function apply(fn:()=>void){setError('');try{guard();fn();}catch(e){setError(e instanceof Error?e.message:'Không thể sửa nguồn.');}}
 function project(tr:Transaction,next?:CitationStyle){
  const current=inventory(editor,tr.doc);
  if(!current.bibliographies.length)return;
  if(current.bibliographies.length!==1||new Set(current.entries.map(e=>e.attrs.source.id)).size!==current.entries.length)throw Error('Danh mục hoặc nguồn bị trùng. Cần kiểm tra trước khi cập nhật.');
  const style=next??current.bibliographies[0]!.attrs.style;
  const byId=new Map(current.entries.map(e=>[e.attrs.source.id,e.attrs.source]));
  if(current.anchors.some(a=>!byId.has(a.attrs.source.id)))throw Error('Có trích dẫn thiếu nguồn. Không ghi đè dữ liệu.');
  const ordered=citationOrder([...byId.values()],style,[...new Set(current.anchors.map(a=>a.attrs.source.id))]);
  const rank=new Map(ordered.map((s,i)=>[s.id,i+1]));
  for(const e of current.entries)tr.setNodeMarkup(e.pos,undefined,{...e.attrs,hidden:true,style,number:rank.get(e.attrs.source.id)});
  for(const a of current.anchors)tr.setNodeMarkup(a.pos,undefined,{...a.attrs,source:byId.get(a.attrs.source.id),style,number:rank.get(a.attrs.source.id)});
  const bibliography=current.bibliographies[0]!,used=new Set(current.anchors.map(a=>a.attrs.source.id));tr.setNodeMarkup(bibliography.pos,undefined,{...bibliography.attrs,style,sources:style==='IEEE'?ordered.filter(s=>used.has(s.id)):ordered});
 }
 function createBibliography(){
  const current=inventory(editor);if(!current.entries.length)throw Error('Thêm nguồn trước khi tạo danh mục.');
  if(current.bibliographies.length)throw Error('Tài liệu đã có danh mục. Dùng cập nhật danh mục.');
  const tr=editor.state.tr,at=tr.doc.resolve(editor.state.selection.to);
  const pos=at.depth?at.after(1):at.pos;
  tr.insert(pos,editor.schema.nodes.citationBibliography!.create({style,title:'Tài liệu tham khảo',sources:current.entries.map(e=>e.attrs.source)}));
  project(tr,style);editor.view.dispatch(tr);setInfo('Đã tạo danh mục tại vị trí sau đoạn đang chọn.');
 }
 function importSources(){
  const current=inventory(editor),{added,skipped}=mergeCitationImports(current.entries.map(e=>e.attrs.source),importCitationData(importText,ioFormat));
  const tr=editor.state.tr;
  for(const [i,source] of added.entries())tr.insert(tr.doc.content.size,editor.schema.nodes.citationEntry!.create({source,style,number:current.entries.length+i+1,hidden:!!current.bibliographies.length}));
  if(added.length){project(tr);editor.view.dispatch(tr);}
  setInfo('Đã nhập '+added.length+' nguồn; bỏ qua '+skipped+' nguồn trùng.');setImportText('');
 }
 function downloadSources(){
  if(!canExport)return;
  const blob=new Blob([exportCitationData(inventory(editor).entries.map(e=>e.attrs.source),ioFormat)],{type:'text/plain;charset=utf-8'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=ioFormat==='bibtex'?'references.bib':'references.ris';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function lookup(){
  if(looking||!writable)return;
  setLooking(true);setError('');setInfo('');
  const requested=draft.doi;
  try{const result=await api<{source:CitationSource;provider:string}>('/citations/doi',{method:'POST',body:JSON.stringify({doi:requested})});const source=readCitationSource(result.source);if(!source)throw Error('Metadata không hợp lệ.');
  setDraft(old=>old.doi===requested?{...source,id:old.id}:old);setInfo('Đã nhận metadata Crossref. Kiểm tra thông tin trước khi lưu.');
  }catch(e){setError(e instanceof Error?e.message:'Không tra cứu được DOI.');}finally{setLooking(false);}
 }
 function save(){
  const source=readCitationSource(draft);if(!source)throw Error('Cần tác giả, nhan đề; năm, DOI và URL phải hợp lệ.');
  const current=inventory(editor),existing=current.entries.filter(e=>e.attrs.source.id===source.id);
  if(original!==null&&(existing.length!==1||JSON.stringify(existing[0]!.attrs.source)!==original))throw Error('Nguồn vừa thay đổi. Hãy mở lại nguồn trước khi sửa.');
  if(current.entries.some(e=>duplicateCitation(e.attrs.source,source)))throw Error('Nguồn bị trùng DOI hoặc tác giả, nhan đề và năm.');
  if(original===null&&(existing.length||current.entries.length>=200))throw Error('Nguồn đã tồn tại hoặc thư viện đầy.');
  const tr=editor.state.tr;
  if(existing.length)tr.setNodeMarkup(existing[0]!.pos,undefined,{...existing[0]!.attrs,source});
  else tr.insert(tr.doc.content.size,editor.schema.nodes.citationEntry!.create({source,style,number:current.entries.length+1,hidden:!!current.bibliographies.length}));
  for(const a of current.anchors)if(a.attrs.source.id===source.id)tr.setNodeMarkup(a.pos,undefined,{...a.attrs,source});
  project(tr);editor.view.dispatch(tr);setOriginal(null);setDraft(blank());
 }
 function refresh(next:CitationStyle){
  const current=inventory(editor);
  if(current.bibliographies.length){const tr=editor.state.tr;project(tr,next);editor.view.dispatch(tr);return;}
  if(new Set(current.entries.map(e=>e.attrs.source.id)).size!==current.entries.length)throw Error('Có ID nguồn trùng; cần xử lý trước khi cập nhật.');
  const byId=new Map(current.entries.map(e=>[e.attrs.source.id,e.attrs.source]));
  if(current.anchors.some(a=>!byId.has(a.attrs.source.id)))throw Error('Có trích dẫn thiếu nguồn; cần bổ sung nguồn trước khi cập nhật.');
  const ordered=citationOrder([...byId.values()],next,[...new Set(current.anchors.map(a=>a.attrs.source.id))]);
  const rank=new Map(ordered.map((s,i)=>[s.id,i+1])),tr=editor.state.tr;
  current.entries.forEach((e,i)=>tr.setNodeMarkup(e.pos,undefined,{source:ordered[i],style:next,number:i+1}));
  current.anchors.forEach(a=>tr.setNodeMarkup(a.pos,undefined,{...a.attrs,source:byId.get(a.attrs.source.id),style:next,number:rank.get(a.attrs.source.id)}));
  editor.view.dispatch(tr);
 }
 function insert(source:CitationSource){
  const current=inventory(editor),entry=current.entries.find(e=>e.attrs.source.id===source.id);
  if(!entry)throw Error('Nguồn không còn tồn tại.');
  const pos=editor.state.selection.from,at=editor.state.doc.resolve(pos);
  if(!at.parent.inlineContent)throw Error('Đặt con trỏ vào đoạn văn trước khi chèn.');
  const node=editor.schema.nodes.citationInline!.create({...entry.attrs,locator:locator.trim()});
  if(!readCitationAnchor(node.attrs))throw Error('Số trang trích dẫn không hợp lệ.');
  const tr=editor.state.tr.insert(pos,node);project(tr);editor.view.dispatch(tr);onClose();editor.commands.focus();
 }
 function remove(source:CitationSource){
  const current=inventory(editor);
  if(current.anchors.some(a=>a.attrs.source.id===source.id))throw Error('Nguồn đang được trích dẫn. Xóa trích dẫn trong văn bản trước.');
  const matches=current.entries.filter(e=>e.attrs.source.id===source.id);if(matches.length!==1)throw Error('Nguồn vừa thay đổi.');
  const tr=editor.state.tr.delete(matches[0]!.pos,matches[0]!.pos+1);project(tr);editor.view.dispatch(tr);
 }
 const stale=bibliographies.length>1||bibliographies.some(b=>JSON.stringify(b.attrs.sources)!==JSON.stringify(citationOrder(sources,b.attrs.style,[...new Set(anchors.map(a=>a.attrs.source.id))]).filter(s=>b.attrs.style!=='IEEE'||anchors.some(a=>a.attrs.source.id===s.id))))||anchors.some(a=>!sources.some(s=>s.id===a.attrs.source.id&&JSON.stringify(s)===JSON.stringify(a.attrs.source)));
 const duplicate=sources.some((s,i)=>sources.slice(i+1).some(t=>t.id===s.id||duplicateCitation(s,t)));
 return <Modal wide title="Trích dẫn và tài liệu tham khảo" onClose={onClose}>
  <p>Thư viện nguồn được lưu trong các mục tài liệu tham khảo của tài liệu hiện tại. Hỗ trợ APA 7, MLA 9, Chicago 18 author-date và IEEE cho sáu loại nguồn. Nhập họ, tên theo dạng Họ, Tên; dùng {'{Tên tổ chức}'} cho tác giả tổ chức. Giữ đúng cách viết hoa nhan đề. Có trường tùy chọn cho ấn bản, ngày xuất bản/truy cập, loại luận văn, số báo cáo và địa điểm. Quy định riêng của tạp chí cần đối chiếu thủ công.</p>
  {error&&<Notice>{error}</Notice>}{info&&<p role="status">{info}</p>}{duplicate&&<Notice>Nguồn trùng lặp: cần kiểm tra thủ công.</Notice>}{stale&&<Notice>Danh mục hoặc trích dẫn khác dữ liệu nguồn hiện tại. Kiểm tra nguồn và dùng cập nhật danh mục trước khi xuất.</Notice>}
  <label className="field">Kiểu trích dẫn<select aria-label="Kiểu trích dẫn" value={style} disabled={!writable} onChange={e=>apply(()=>refresh(e.target.value as CitationStyle))}>{citationStyles.map(v=><option key={v}>{v}</option>)}</select></label>
  <button className="button secondary" disabled={!writable||!entries.length||!!bibliographies.length} onClick={()=>apply(createBibliography)}>Tạo danh mục tại con trỏ</button> <button className="button secondary" disabled={!writable||!entries.length} onClick={()=>apply(()=>refresh(style))}>Sắp xếp và cập nhật danh mục</button>
  <label className="field">Số trang trích dẫn (tùy chọn)<input aria-label="Số trang trích dẫn" maxLength={80} value={locator} onChange={e=>setLocator(e.target.value)}/></label>
  <section aria-label="Danh sách nguồn">{entries.map((e,i)=><article key={e.attrs.source.id+':'+i} className="citation-manager-row"><strong>{e.attrs.source.title}</strong><p>{style==='IEEE'&&!anchors.some(a=>a.attrs.source.id===e.attrs.source.id)?'Chưa trích dẫn — nguồn vẫn được giữ trong thư viện.':bibliographyLabel(e.attrs.source,e.attrs.style,e.attrs.number,e.attrs.yearSuffix)}</p><div><button className="button secondary small" disabled={!writable} onClick={()=>apply(()=>insert(e.attrs.source))}>Chèn trích dẫn {e.attrs.source.title}</button><button className="button secondary small" disabled={!writable} onClick={()=>{setDraft({...e.attrs.source});setOriginal(JSON.stringify(e.attrs.source));setError('');}}>Sửa nguồn {e.attrs.source.title}</button><button className="button secondary small" disabled={!writable} onClick={()=>apply(()=>remove(e.attrs.source))}>Xóa nguồn {e.attrs.source.title}</button></div></article>)}</section>
  <section aria-label="Nhập xuất nguồn"><h3>Nhập / xuất dữ liệu nguồn</h3><label className="field">Định dạng dữ liệu<select aria-label="Định dạng dữ liệu" value={ioFormat} onChange={e=>setIoFormat(e.target.value as CitationFormat)}><option value="bibtex">BibTeX (.bib)</option><option value="ris">RIS (.ris)</option></select></label><label className="field">Tệp nguồn<input type="file" aria-label="Tệp nguồn" accept=".bib,.ris" disabled={!writable} onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{if(f.size>500000)throw Error('Tệp tối đa 500 KB.');setIoFormat(f.name.toLowerCase().endsWith('.ris')?'ris':'bibtex');setImportText(await f.text());setError('');}catch(e){setError(e instanceof Error?e.message:'Không đọc được tệp.');}}}/></label><label className="field">Nội dung nguồn<textarea aria-label="Nội dung nguồn" value={importText} disabled={!writable} maxLength={500000} rows={4} onChange={e=>setImportText(e.target.value)}/></label><button className="button secondary" disabled={!writable||!importText.trim()} onClick={()=>apply(importSources)}>Nhập nguồn</button> <button className="button secondary" disabled={!canExport||!entries.length} onClick={downloadSources}>Xuất nguồn</button></section>
  <form onSubmit={e=>{e.preventDefault();apply(save);}}><h3>{original?'Sửa nguồn':'Thêm nguồn thủ công'}</h3>
  <fieldset disabled={!writable}><label className="field">Loại nguồn<select aria-label="Loại nguồn" value={draft.kind} onChange={e=>setDraft(d=>({...d,kind:e.target.value as CitationKind}))}>{citationKinds.map(k=><option key={k} value={k}>{kinds[k]}</option>)}</select></label>
  <div className="citation-fields">{citationFields.map(k=><label className="field" key={k}>{labels[k]}<input aria-label={labels[k]} value={draft[k]} required={k==='title'||k==='authors'} maxLength={k==='url'?2048:500} onChange={e=>setDraft(d=>({...d,[k]:e.target.value}))}/></label>)}</div>
  <details><summary>Thông tin nguồn nâng cao (tùy chọn)</summary><div className="citation-fields">{citationExtraFields.map(k=><label className="field" key={k}>{extraLabels[k]}<input aria-label={extraLabels[k]} type={k==='published'||k==='accessed'?'date':'text'} value={draft[k]??''} maxLength={180} onChange={e=>setDraft(d=>({...d,[k]:e.target.value}))}/></label>)}</div></details>
  <p>Tra cứu DOI chỉ gửi mã DOI đến Crossref. Không gửi nội dung tài liệu.</p><button type="button" className="button secondary" disabled={!draft.doi.trim()||looking||!writable} onClick={()=>void lookup()}>{looking?'Đang tra cứu…':'Tra cứu DOI'}</button>
  <div className="modal-actions"><button type="button" className="button secondary" onClick={()=>{setDraft(blank());setOriginal(null);setError('');}}>Làm mới</button><button className="button primary">{original?'Lưu nguồn':'Thêm nguồn'}</button></div></fieldset></form>
 </Modal>;
}
